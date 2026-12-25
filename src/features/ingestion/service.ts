import type { SQLiteDB } from '../../db/port';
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
  /** Width and height are given when the stored copy was scaled down from the picked photo. */
  saveOriginal(uri: string, id: string): Promise<{ path: string; bytes: number | null; width?: number; height?: number }>;
  deleteFile(path: string): Promise<void>;
  /** Removes the picked file if it is only the app's own temporary copy. Must not throw. */
  discardSource?(uri: string): Promise<void>;
}

/** Whether a file: address is below a folder. False for anything that could point elsewhere. */
export function isInside(uri: string, folder: string): boolean {
  return folder.startsWith('file:///') && uri.startsWith(folder) && !/\.\.|%2e|%2f|%5c|\\/i.test(uri.slice(folder.length));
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
 * Bulk photo import. Each photo is processed INDEPENDENTLY and committed on its own:
 *  hash -> duplicate check -> copy the original to local storage -> persist the import record.
 * The hash is of the PICKED file, not the stored copy (which may be scaled down), so picking the same
 * photo again is still recognised.
 * Because items are not wrapped in one big transaction, an interrupted batch leaves every
 * already-processed photo safely saved, and re-running skips duplicates via content_hash.
 *
 * There is no detection step and no model: importing only stores the photo. The user then adds the
 * garment by hand from that photo. Nothing is inferred or fabricated.
 */
export class IngestionService {
  private readonly repo: IngestionRepository;
  private readonly hashFile: IngestionDeps['hashFile'];
  private readonly images: ImageStore;
  constructor(
    private readonly db: SQLiteDB,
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
        const stored = await this.images.saveOriginal(item.uri, id);
        const { path, bytes } = stored;
        const width = stored.width ?? item.width ?? null;
        const height = stored.height ?? item.height ?? null;
        uncommittedPath = path;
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
            width,
            height,
            bytes,
            created_at: createdAt,
          });
          if (inserted) {
            await this.db.runAsync(
              `INSERT INTO image_metadata (id, owner_type, owner_id, path, kind, width, height, bytes, created_at)
               VALUES (?, 'ingestion', ?, ?, 'original', ?, ?, ?, ?)`,
              [newId(), id, path, width, height, bytes, createdAt],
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
    // Every photo here is saved now, except those that failed: they are read again on a retry.
    const failed = new Set(summary.results.filter((r) => r.outcome === 'failed').map((r) => r.uri));
    for (const { uri } of summary.results) if (!failed.has(uri)) await this.images.discardSource?.(uri);
    return summary;
  }
}
