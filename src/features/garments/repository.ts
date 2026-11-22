import type { SQLiteDB } from '../../db/port';
import type { Garment, GarmentUpdate, MacroCount, NewGarment } from './types';

export class GarmentRepository {
  constructor(private readonly db: SQLiteDB) {}

  async create(g: NewGarment): Promise<void> {
    await this.db.runAsync(
      `INSERT INTO garments
         (id, class_id, name, color, notes, image_path, ingestion_id, bytes, available, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        g.id, g.class_id ?? null, g.name, g.color ?? null, g.notes ?? null,
        g.image_path ?? null, g.ingestion_id ?? null, g.bytes ?? null, g.available ?? 1, g.created_at, g.updated_at,
      ],
    );
  }

  async getById(id: string): Promise<Garment | null> {
    return this.db.getFirstAsync<Garment>('SELECT * FROM garments WHERE id = ?', [id]);
  }

  async list(limit = 500, offset = 0): Promise<Garment[]> {
    return this.db.getAllAsync<Garment>(
      'SELECT * FROM garments ORDER BY created_at DESC, id DESC LIMIT ? OFFSET ?',
      [limit, offset],
    );
  }

  async listByMacro(macroId: number): Promise<Garment[]> {
    return this.db.getAllAsync<Garment>(
      `SELECT g.* FROM garments g
         JOIN garment_classes c ON c.id = g.class_id
        WHERE c.macro_category_id = ?
        ORDER BY g.created_at DESC`,
      [macroId],
    );
  }

  async search(query: string): Promise<Garment[]> {
    const like = `%${query.trim()}%`;
    return this.db.getAllAsync<Garment>(
      `SELECT g.* FROM garments g
         LEFT JOIN garment_classes c ON c.id = g.class_id
        WHERE g.name LIKE ? OR g.color LIKE ? OR c.name LIKE ?
        ORDER BY g.created_at DESC`,
      [like, like, like],
    );
  }

  async update(id: string, patch: GarmentUpdate, updatedAt: string): Promise<void> {
    const sets: string[] = [];
    const params: (string | number | null)[] = [];
    const add = (col: string, val: string | number | null) => {
      sets.push(`${col} = ?`);
      params.push(val);
    };
    if (patch.class_id !== undefined) add('class_id', patch.class_id);
    if (patch.name !== undefined) add('name', patch.name);
    if (patch.color !== undefined) add('color', patch.color);
    if (patch.notes !== undefined) add('notes', patch.notes);
    if (patch.image_path !== undefined) add('image_path', patch.image_path);
    if (patch.available !== undefined) add('available', patch.available);
    if (sets.length === 0) return;
    add('updated_at', updatedAt);
    params.push(id);
    await this.db.runAsync(`UPDATE garments SET ${sets.join(', ')} WHERE id = ?`, params);
  }

  async setAvailable(id: string, available: boolean, updatedAt: string): Promise<void> {
    await this.db.runAsync('UPDATE garments SET available = ?, updated_at = ? WHERE id = ?', [
      available ? 1 : 0,
      updatedAt,
      id,
    ]);
  }

  async remove(id: string): Promise<void> {
    await this.db.runAsync('DELETE FROM garments WHERE id = ?', [id]);
  }

  /**
   * Delete a garment and report the local image file that is now orphaned, so the caller can remove
   * it from disk (the repository stays free of any filesystem dependency, keeping it unit-testable).
   *
   * Ownership rule: a manually-added garment owns its copied image and the file should be deleted
   * with it. A garment created from an import (`ingestion_id` set) only *references* the ingestion
   * record's original — that file is still owned by the ingestion record, so it is NOT returned.
   */
  async removeWithImage(id: string): Promise<{ orphanImagePath: string | null }> {
    const row = await this.getById(id);
    await this.db.runAsync('DELETE FROM garments WHERE id = ?', [id]);
    const orphanImagePath = row && row.ingestion_id == null ? row.image_path : null;
    return { orphanImagePath };
  }

  async count(): Promise<number> {
    const row = await this.db.getFirstAsync<{ n: number }>('SELECT COUNT(*) AS n FROM garments');
    return row?.n ?? 0;
  }

  /**
   * Total bytes of original photos OWNED by garments — manual adds, which copy their own file.
   * Import-linked garments (`ingestion_id` set) only reference the ingestion original, which is
   * summed by {@link IngestionRepository.totalOriginalBytes}, so they are excluded here to avoid
   * double-counting. Self-syncing: deleting a garment drops its bytes from this sum automatically.
   * (Rows added before the `bytes` migration have NULL bytes and are skipped by SUM.)
   */
  async totalOwnedImageBytes(): Promise<number> {
    const row = await this.db.getFirstAsync<{ n: number }>(
      'SELECT COALESCE(SUM(bytes), 0) AS n FROM garments WHERE ingestion_id IS NULL',
    );
    return row?.n ?? 0;
  }

  async countByMacro(): Promise<MacroCount[]> {
    return this.db.getAllAsync<MacroCount>(
      `SELECT c.macro_category_id AS macro_category_id, c.parent_category AS parent_category, COUNT(*) AS n
         FROM garments g
         JOIN garment_classes c ON c.id = g.class_id
        GROUP BY c.macro_category_id, c.parent_category
        ORDER BY n DESC`,
    );
  }
}
