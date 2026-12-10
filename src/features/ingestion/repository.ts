import type { SQLiteDB } from '../../db/port';
import {
  LEGACY_INGESTION_PROVIDER,
  LEGACY_INGESTION_STATUS,
  type IngestionListItem,
  type IngestionRecord,
  type NewIngestionRecord,
} from './types';

/** Persistence for ingestion records. Duplicate prevention is enforced by the content_hash UNIQUE index. */
export class IngestionRepository {
  constructor(private readonly db: SQLiteDB) {}

  /** Insert one record. Returns true if inserted, false if it was a duplicate (same content_hash). */
  async insert(r: NewIngestionRecord): Promise<boolean> {
    const res = await this.db.runAsync(
      `INSERT OR IGNORE INTO ingestion_records
         (id, image_id, source, original_path, content_hash, width, height, bytes,
          detection_provider, detection_status, note, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        r.id, r.image_id, r.source, r.original_path, r.content_hash,
        r.width ?? null, r.height ?? null, r.bytes ?? null,
        r.detection_provider ?? LEGACY_INGESTION_PROVIDER,
        r.detection_status ?? LEGACY_INGESTION_STATUS,
        r.note ?? null, r.created_at,
      ],
    );
    return res.changes > 0;
  }

  async existsByHash(hash: string): Promise<boolean> {
    const row = await this.db.getFirstAsync<{ n: number }>(
      'SELECT COUNT(*) AS n FROM ingestion_records WHERE content_hash = ?',
      [hash],
    );
    return (row?.n ?? 0) > 0;
  }

  async getById(id: string): Promise<IngestionRecord | null> {
    return this.db.getFirstAsync<IngestionRecord>(
      'SELECT * FROM ingestion_records WHERE id = ?',
      [id],
    );
  }

  /** Newest first, each with the number of garments made from it. A limit of -1 means all. */
  async list(limit = 200, offset = 0): Promise<IngestionListItem[]> {
    return this.db.getAllAsync<IngestionListItem>(
      `SELECT ir.*, (SELECT COUNT(*) FROM garments g WHERE g.ingestion_id = ir.id) AS garment_count
         FROM ingestion_records ir ORDER BY ir.created_at DESC, ir.id DESC LIMIT ? OFFSET ?`,
      [limit, offset],
    );
  }

  async count(): Promise<number> {
    const row = await this.db.getFirstAsync<{ n: number }>('SELECT COUNT(*) AS n FROM ingestion_records');
    return row?.n ?? 0;
  }

  /** Imported photos that have NOT yet been turned into a garment — the Home "unfinished work" count. */
  async countWithoutGarment(): Promise<number> {
    const row = await this.db.getFirstAsync<{ n: number }>(
      `SELECT COUNT(*) AS n FROM ingestion_records ir
        WHERE NOT EXISTS (SELECT 1 FROM garments g WHERE g.ingestion_id = ir.id)`,
    );
    return row?.n ?? 0;
  }

  /**
   * The finish-your-import queue: every imported photo no garment has been made from yet, oldest
   * first so a batch is worked through in the order it was photographed. `garment_count` is always 0
   * here; the column is kept so rows have the same shape as {@link list}.
   */
  async listWithoutGarment(): Promise<IngestionListItem[]> {
    return this.db.getAllAsync<IngestionListItem>(
      `SELECT ir.*, 0 AS garment_count
         FROM ingestion_records ir
        WHERE NOT EXISTS (SELECT 1 FROM garments g WHERE g.ingestion_id = ir.id)
        ORDER BY ir.created_at ASC, ir.id ASC`,
    );
  }

  /**
   * Total bytes of all imported originals on disk. Ingestion records are never deleted, so this sum
   * tracks the import-originals folder exactly, as an O(1) query instead of a per-file stat walk.
   */
  async totalOriginalBytes(): Promise<number> {
    const row = await this.db.getFirstAsync<{ n: number }>(
      'SELECT COALESCE(SUM(bytes), 0) AS n FROM ingestion_records',
    );
    return row?.n ?? 0;
  }

  /** Number of garments created from (and still referencing) this imported photo. */
  async linkedGarmentCount(id: string): Promise<number> {
    const row = await this.db.getFirstAsync<{ n: number }>(
      'SELECT COUNT(*) AS n FROM garments WHERE ingestion_id = ?',
      [id],
    );
    return row?.n ?? 0;
  }

  /**
   * Delete an imported photo (its ingestion record + image_metadata) and report the original file to
   * remove from disk. The repository stays filesystem-free, so the caller deletes the returned path.
   *
   * Integrity rule: if a garment still references this import (`garments.ingestion_id`), deletion is
   * REFUSED (`blockedByGarment: true`) and nothing is removed — the garment owns the on-screen image,
   * and the FK would reject the delete anyway. The caller surfaces a message to delete the garment
   * first. When not blocked, the record and its metadata are removed in ONE transaction and the
   * original file becomes an orphan to clean up (its bytes leave the storage sum automatically).
   */
  async deleteImport(id: string): Promise<{ orphanImagePath: string | null; blockedByGarment: boolean }> {
    const rec = await this.getById(id);
    if (!rec) return { orphanImagePath: null, blockedByGarment: false };
    if ((await this.linkedGarmentCount(id)) > 0) {
      return { orphanImagePath: null, blockedByGarment: true };
    }
    await this.db.withTransactionAsync(async () => {
      await this.db.runAsync(
        "DELETE FROM image_metadata WHERE owner_type = 'ingestion' AND owner_id = ?",
        [id],
      );
      await this.db.runAsync('DELETE FROM ingestion_records WHERE id = ?', [id]);
    });
    return { orphanImagePath: rec.original_path, blockedByGarment: false };
  }
}
