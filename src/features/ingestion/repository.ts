import type { SQLiteDB } from '../../db/port';
import type { IngestionRecord, NewIngestionRecord } from './types';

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
        r.detection_provider, r.detection_status, r.note ?? null, r.created_at,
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

  async list(limit = 200, offset = 0): Promise<IngestionRecord[]> {
    return this.db.getAllAsync<IngestionRecord>(
      'SELECT * FROM ingestion_records ORDER BY created_at DESC, id DESC LIMIT ? OFFSET ?',
      [limit, offset],
    );
  }

  async count(): Promise<number> {
    const row = await this.db.getFirstAsync<{ n: number }>('SELECT COUNT(*) AS n FROM ingestion_records');
    return row?.n ?? 0;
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

  async countByStatus(): Promise<Record<string, number>> {
    const rows = await this.db.getAllAsync<{ detection_status: string; n: number }>(
      'SELECT detection_status, COUNT(*) AS n FROM ingestion_records GROUP BY detection_status',
    );
    const out: Record<string, number> = {};
    for (const r of rows) out[r.detection_status] = r.n;
    return out;
  }

  async updateStatus(id: string, status: string, provider: string): Promise<void> {
    await this.db.runAsync(
      'UPDATE ingestion_records SET detection_status = ?, detection_provider = ? WHERE id = ?',
      [status, provider, id],
    );
  }
}
