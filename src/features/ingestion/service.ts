import type { SQLiteDB } from '../../db/port';
import type { DetectionProvider, DetectionResult } from '../../detection/types';
import { newId, nowIso } from '../../services/ids';
import { IngestionRepository } from './repository';
import type { IngestionSource } from './types';

export interface ImportItem {
  uri: string;
  source: IngestionSource;
  width?: number | null;
  height?: number | null;
}

export type ImportOutcome = 'imported' | 'duplicate' | 'failed';

/** Per-photo result, keyed by the source `uri`, so the UI can preserve only the failed selections. */
export interface ImportItemResult {
  uri: string;
  outcome: ImportOutcome;
  error?: string;
}

export interface ImportSummary {
  imported: number;
  duplicates: number;
  failed: number;
  errors: string[];
  /** One entry per input item, in order. Lets callers retry exactly the photos that failed. */
  results: ImportItemResult[];
}

/**
 * The slice of local image storage the ingestion pipeline depends on. Declaring it as an interface
 * (rather than importing the concrete `ImageService`) is the seam that makes the orchestration
 * unit-testable off-device: production injects the real {@link ImageService}; tests inject a fake
 * that records calls, so partial-failure recovery and orphan cleanup can be verified without a
 * filesystem. `ImageService` satisfies this structurally.
 */
export interface ImageStore {
  ensureDirs(): Promise<void>;
  saveOriginal(uri: string, id: string): Promise<{ path: string; bytes: number | null }>;
  deleteFile(path: string): Promise<void>;
}

/**
 * Injectable collaborators for {@link IngestionService}. Always supplied by the caller: production
 * (DatabaseProvider) passes the real device services; tests pass fakes. Keeping the native services
 * out of this module means the whole import orchestration can be loaded and exercised under Node.
 */
export interface IngestionDeps {
  hashFile(uri: string): Promise<string>;
  images: ImageStore;
}

/**
 * Bulk ingestion orchestration. Each photo is processed INDEPENDENTLY and committed on its own:
 *  hash -> dedupe check -> copy original to local storage -> run detection (placeholder) -> persist.
 * Because items are not wrapped in one big transaction, an interrupted batch leaves every
 * already-processed photo safely saved, and re-running skips duplicates via content_hash.
 * Detection never fabricates: the placeholder records MODEL_UNAVAILABLE ("NOT FOUND" in the UI).
 */
export class IngestionService {
  private readonly repo: IngestionRepository;
  private readonly hashFile: IngestionDeps['hashFile'];
  private readonly images: ImageStore;
  constructor(
    private readonly db: SQLiteDB,
    private readonly provider: DetectionProvider,
    deps: IngestionDeps,
  ) {
    this.repo = new IngestionRepository(db);
    this.hashFile = deps.hashFile;
    this.images = deps.images;
  }

  async importBatch(
    items: ImportItem[],
    onProgress?: (done: number, total: number) => void,
  ): Promise<ImportSummary> {
    await this.images.ensureDirs();
    const summary: ImportSummary = { imported: 0, duplicates: 0, failed: 0, errors: [], results: [] };

    for (const [i, item] of items.entries()) {
      // Tracks a copied original that is not yet safely committed. If anything after the copy fails,
      // this file is orphaned and must be removed so a failed import leaves no stray bytes on disk.
      let uncommittedPath: string | null = null;
      try {
        const hash = await this.hashFile(item.uri);
        if (await this.repo.existsByHash(hash)) {
          summary.duplicates++;
          summary.results.push({ uri: item.uri, outcome: 'duplicate' });
          onProgress?.(i + 1, items.length);
          continue;
        }

        const id = newId();
        const imageId = newId();
        const { path, bytes } = await this.images.saveOriginal(item.uri, id);
        uncommittedPath = path;
        const detection = await this.provider.detect({ imagePath: path });
        const createdAt = nowIso();

        // The ingestion record and its image_metadata row are written in ONE transaction, so a photo
        // is never half-recorded: if the metadata insert fails, the ingestion row rolls back with it.
        let inserted = false;
        await this.db.withTransactionAsync(async () => {
          inserted = await this.repo.insert({
            id,
            image_id: imageId,
            source: item.source,
            original_path: path,
            content_hash: hash,
            width: item.width ?? null,
            height: item.height ?? null,
            bytes,
            detection_provider: detection.provider,
            detection_status: detection.status,
            created_at: createdAt,
          });
          if (inserted) {
            await this.db.runAsync(
              `INSERT INTO image_metadata (id, owner_type, owner_id, path, kind, width, height, bytes, created_at)
               VALUES (?, 'ingestion', ?, ?, 'original', ?, ?, ?, ?)`,
              [newId(), id, path, item.width ?? null, item.height ?? null, bytes, createdAt],
            );
          }
        });

        if (inserted) {
          uncommittedPath = null; // committed — the stored original is now referenced, keep it
          summary.imported++;
          summary.results.push({ uri: item.uri, outcome: 'imported' });
        } else {
          // Lost a race on the UNIQUE content_hash: the row already exists, so the copy we just made
          // is a redundant orphan. Delete it and count the photo as a duplicate.
          await this.images.deleteFile(path);
          uncommittedPath = null;
          summary.duplicates++;
          summary.results.push({ uri: item.uri, outcome: 'duplicate' });
        }
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e);
        // Recover any orphaned original before reporting the failure. Already-committed photos from
        // earlier in the batch are untouched; this photo stays available for the caller to retry.
        if (uncommittedPath) await this.images.deleteFile(uncommittedPath);
        summary.failed++;
        summary.errors.push(msg);
        summary.results.push({ uri: item.uri, outcome: 'failed', error: msg });
      }
      onProgress?.(i + 1, items.length);
    }
    return summary;
  }

  /**
   * Re-run detection on an already-imported photo and persist the new status. This is the honest
   * retry hook for the imported-photos library: with the V1 placeholder it stays MODEL_UNAVAILABLE
   * ("NOT FOUND"), but the moment a real {@link DetectionProvider} is wired in, the same button
   * yields real results with no further UI change. Returns the resulting status, or null if the
   * record no longer exists.
   */
  async redetect(id: string): Promise<DetectionResult['status'] | null> {
    const rec = await this.repo.getById(id);
    if (!rec) return null;
    const detection = await this.provider.detect({ imagePath: rec.original_path });
    await this.repo.updateStatus(id, detection.status, detection.provider);
    return detection.status;
  }
}
