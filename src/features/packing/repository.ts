import type { SQLiteDB } from '../../db/port';
import { validatePackingList, type PackingListFields } from './validation';

export interface PackingList extends PackingListFields {
  id: string;
  created_at: string;
  item_count: number;
  packed_count: number;
}

export interface PackingItem {
  garment_id: string;
  packed: boolean;
  name: string | null;
  color: string | null;
  class_id: number | null;
  image_path: string | null;
  available: boolean;
  in_laundry: boolean;
  pattern: string | null;
}

const LIST_COLUMNS = `
  SELECT pl.id, pl.name, pl.start_date, pl.end_date, pl.note, pl.created_at,
         (SELECT COUNT(*) FROM packing_list_items i JOIN garments g ON g.id = i.garment_id
           WHERE i.list_id = pl.id AND g.retired_at IS NULL) AS item_count,
         (SELECT COUNT(*) FROM packing_list_items i JOIN garments g ON g.id = i.garment_id
           WHERE i.list_id = pl.id AND i.packed = 1 AND g.retired_at IS NULL) AS packed_count
    FROM packing_lists pl`;

interface ItemRow {
  garment_id: string;
  packed: number;
  name: string | null;
  color: string | null;
  class_id: number | null;
  image_path: string | null;
  available: number;
  in_laundry: number;
  pattern: string | null;
}

/**
 * Named lists of clothes to take somewhere, ticked off as they are packed. A garment can be on
 * several lists; removing it from the closet removes it from every list (foreign key cascade).
 */
export class PackingRepository {
  constructor(private readonly db: SQLiteDB) {}

  /** Newest first. Counts come with the list so the index needs no second query per row. */
  async list(): Promise<PackingList[]> {
    return this.db.getAllAsync<PackingList>(`${LIST_COLUMNS} ORDER BY pl.created_at DESC, pl.id DESC`);
  }

  async get(id: string): Promise<{ list: PackingList; items: PackingItem[] } | null> {
    const list = await this.db.getFirstAsync<PackingList>(`${LIST_COLUMNS} WHERE pl.id = ?`, [id]);
    if (!list) return null;
    // Ordered like a packing list reads: by category, then name, so tops sit together.
    const rows = await this.db.getAllAsync<ItemRow>(
      `SELECT i.garment_id, i.packed, g.name, g.color, g.class_id, g.image_path, g.available, g.in_laundry,
              (SELECT a.value FROM garment_attributes a WHERE a.garment_id = g.id AND a.key = 'pattern') AS pattern
         FROM packing_list_items i
         JOIN garments g ON g.id = i.garment_id
        WHERE i.list_id = ? AND g.retired_at IS NULL
        ORDER BY g.class_id IS NULL, g.class_id, g.name COLLATE NOCASE, g.id`,
      [id],
    );
    return {
      list,
      items: rows.map((r) => ({
        garment_id: r.garment_id,
        packed: r.packed === 1,
        name: r.name,
        color: r.color,
        class_id: r.class_id,
        image_path: r.image_path,
        available: r.available === 1,
        in_laundry: r.in_laundry === 1,
        pattern: r.pattern,
      })),
    };
  }

  async create(id: string, input: Parameters<typeof validatePackingList>[0], createdAt: string): Promise<void> {
    const check = validatePackingList(input);
    if (!check.ok) throw new Error(check.errors[0] ?? 'That list is not valid.');
    const v = check.value;
    await this.db.runAsync(
      'INSERT INTO packing_lists (id, name, start_date, end_date, note, created_at) VALUES (?, ?, ?, ?, ?, ?)',
      [id, v.name, v.start_date, v.end_date, v.note, createdAt],
    );
  }

  async update(id: string, input: Parameters<typeof validatePackingList>[0]): Promise<void> {
    const check = validatePackingList(input);
    if (!check.ok) throw new Error(check.errors[0] ?? 'That list is not valid.');
    const v = check.value;
    await this.db.runAsync('UPDATE packing_lists SET name = ?, start_date = ?, end_date = ?, note = ? WHERE id = ?', [
      v.name,
      v.start_date,
      v.end_date,
      v.note,
      id,
    ]);
  }

  /** Removes the list and its ticks; the clothes themselves stay in the closet. */
  async remove(id: string): Promise<void> {
    await this.db.runAsync('DELETE FROM packing_lists WHERE id = ?', [id]);
  }

  /** A new list with the same clothes and note, nothing ticked and no dates: reuse for the next trip. */
  async duplicate(id: string, newListId: string, createdAt: string): Promise<void> {
    await this.db.withTransactionAsync(async () => {
      const r = await this.db.runAsync(
        `INSERT INTO packing_lists (id, name, note, created_at)
         SELECT ?, substr(name, 1, 53) || ' (copy)', note, ? FROM packing_lists WHERE id = ?`,
        [newListId, createdAt, id],
      );
      if (r.changes === 0) throw new Error('That list no longer exists.');
      await this.db.runAsync(
        `INSERT INTO packing_list_items (list_id, garment_id, packed, created_at)
         SELECT ?, garment_id, 0, ? FROM packing_list_items WHERE list_id = ?`,
        [newListId, createdAt, id],
      );
    });
  }

  /** Adds the garments that are not already on the list; returns how many were added. */
  async add(listId: string, garmentIds: string[], createdAt: string): Promise<number> {
    const ids = [...new Set(garmentIds)];
    if (ids.length === 0) return 0;
    const marks = ids.map(() => '?').join(', ');
    const found = await this.db.getAllAsync<{ id: string; retired_at: string | null }>(
      `SELECT id, retired_at FROM garments WHERE id IN (${marks})`,
      ids,
    );
    if (found.length !== ids.length) throw new Error('A garment is no longer in your closet.');
    let added = 0;
    const retired = new Set(found.filter((g) => g.retired_at !== null).map((g) => g.id));
    for (const garmentId of ids) {
      if (retired.has(garmentId)) continue;
      const result = await this.db.runAsync(
        'INSERT OR IGNORE INTO packing_list_items (list_id, garment_id, packed, created_at) VALUES (?, ?, 0, ?)',
        [listId, garmentId, createdAt],
      );
      added += result.changes;
    }
    return added;
  }

  async removeItem(listId: string, garmentId: string): Promise<void> {
    await this.db.runAsync('DELETE FROM packing_list_items WHERE list_id = ? AND garment_id = ?', [listId, garmentId]);
  }

  async setPacked(listId: string, garmentId: string, packed: boolean): Promise<void> {
    await this.db.runAsync('UPDATE packing_list_items SET packed = ? WHERE list_id = ? AND garment_id = ?', [
      packed ? 1 : 0,
      listId,
      garmentId,
    ]);
  }

  async setAllPacked(listId: string, packed: boolean): Promise<void> {
    await this.db.runAsync('UPDATE packing_list_items SET packed = ? WHERE list_id = ?', [packed ? 1 : 0, listId]);
  }
}
