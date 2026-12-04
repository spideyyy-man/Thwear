import type { SQLiteDB } from '../../db/port';
import { newId } from '../../services/ids';
import type { Garment, GarmentQuery, GarmentUpdate, MacroCount, NewGarment } from './types';

/**
 * Structured attribute keys stored in garment_attributes. `season` is no longer collected in the UI but
 * stays readable so existing data survives and the field can return without a migration.
 */
export const GARMENT_ATTRIBUTE_KEYS = ['brand', 'material', 'season'] as const;
export type GarmentAttributeKey = (typeof GARMENT_ATTRIBUTE_KEYS)[number];
export type GarmentAttributes = Partial<Record<GarmentAttributeKey, string>>;

export class GarmentRepository {
  constructor(private readonly db: SQLiteDB) {}

  async create(g: NewGarment): Promise<void> {
    await this.db.runAsync(
      `INSERT INTO garments
         (id, class_id, name, color, notes, image_path, ingestion_id, bytes, available, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        g.id, g.class_id ?? null, g.name?.trim() ?? '', g.color ?? null, g.notes ?? null,
        g.image_path ?? null, g.ingestion_id ?? null, g.bytes ?? null, g.available ?? 1, g.created_at, g.updated_at,
      ],
    );
  }

  /** Create a garment and its structured attributes (brand/material/season) atomically. */
  async createWithAttributes(g: NewGarment, attrs: GarmentAttributes): Promise<void> {
    await this.db.withTransactionAsync(async () => {
      await this.create(g);
      await this.writeAttributes(g.id, attrs);
    });
  }

  /** All structured attributes for a garment, as a key→value map (blank values are omitted). */
  async getAttributes(garmentId: string): Promise<GarmentAttributes> {
    const rows = await this.db.getAllAsync<{ key: string; value: string | null }>(
      'SELECT key, value FROM garment_attributes WHERE garment_id = ?',
      [garmentId],
    );
    const out: GarmentAttributes = {};
    for (const r of rows) {
      if (r.value != null && r.value !== '' && (GARMENT_ATTRIBUTE_KEYS as readonly string[]).includes(r.key)) {
        out[r.key as GarmentAttributeKey] = r.value;
      }
    }
    return out;
  }

  /** Replace the given attribute keys (a blank value clears that key). Atomic. */
  async setAttributes(garmentId: string, attrs: GarmentAttributes, updatedAt?: string): Promise<void> {
    await this.db.withTransactionAsync(async () => {
      await this.writeAttributes(garmentId, attrs);
      if (updatedAt) await this.db.runAsync('UPDATE garments SET updated_at = ? WHERE id = ?', [updatedAt, garmentId]);
    });
  }

  /** Upsert-by-key, deleting any key whose value is blank. Call inside a transaction. */
  private async writeAttributes(garmentId: string, attrs: GarmentAttributes): Promise<void> {
    for (const key of Object.keys(attrs) as GarmentAttributeKey[]) {
      await this.db.runAsync('DELETE FROM garment_attributes WHERE garment_id = ? AND key = ?', [garmentId, key]);
      const value = (attrs[key] ?? '').trim();
      if (value) {
        await this.db.runAsync(
          'INSERT INTO garment_attributes (id, garment_id, key, value) VALUES (?, ?, ?, ?)',
          [newId(), garmentId, key, value],
        );
      }
    }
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

  /**
   * The Closet's one browse query: text search (name / colour / class), category filter and an
   * availability filter all COMBINE (unlike the older mutually-exclusive search vs. listByMacro), with
   * a chosen sort order — all pushed into SQL with LIMIT/OFFSET so it stays fast at thousands of rows.
   */
  async query(q: GarmentQuery = {}): Promise<Garment[]> {
    const where: string[] = [];
    const params: (string | number | null)[] = [];
    const search = q.search?.trim();
    if (search) {
      const like = `%${search}%`;
      where.push('(g.name LIKE ? OR g.color LIKE ? OR c.name LIKE ?)');
      params.push(like, like, like);
    }
    if (q.macroId != null) {
      where.push('c.macro_category_id = ?');
      params.push(q.macroId);
    }
    if (q.availableOnly) where.push('g.available = 1');
    const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
    const order =
      q.sort === 'name'
        ? "g.name = '' ASC, g.name COLLATE NOCASE ASC, g.created_at DESC" // unnamed garments last
        : q.sort === 'category'
          ? 'c.parent_category COLLATE NOCASE ASC, g.name COLLATE NOCASE ASC'
          : 'g.created_at DESC, g.id DESC';
    params.push(q.limit ?? 500, q.offset ?? 0);
    return this.db.getAllAsync<Garment>(
      `SELECT g.* FROM garments g
         LEFT JOIN garment_classes c ON c.id = g.class_id
         ${whereSql}
        ORDER BY ${order}
        LIMIT ? OFFSET ?`,
      params,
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

  /**
   * Apply an edit (column patch + brand/material attributes) atomically. A no-op when nothing changed,
   * so saving an untouched form does not even bump updated_at.
   */
  async updateWithAttributes(id: string, patch: GarmentUpdate, attrs: GarmentAttributes, updatedAt: string): Promise<void> {
    if (Object.keys(patch).length === 0 && Object.keys(attrs).length === 0) return;
    await this.db.withTransactionAsync(async () => {
      await this.update(id, patch, updatedAt);
      await this.writeAttributes(id, attrs);
      await this.db.runAsync('UPDATE garments SET updated_at = ? WHERE id = ?', [updatedAt, id]);
    });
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
