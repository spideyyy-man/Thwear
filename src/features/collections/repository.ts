import type { SQLiteDB } from '../../db/port';

export interface Collection {
  id: string;
  name: string;
  outfit_count: number;
}

export const COLLECTION_NAME_MAX = 40;

/** Named groups of outfits ("Work", "Travel"). An outfit can be in several. */
export class CollectionRepository {
  constructor(private readonly db: SQLiteDB) {}

  async list(): Promise<Collection[]> {
    return this.db.getAllAsync<Collection>(
      `SELECT c.id, c.name, (SELECT COUNT(*) FROM collection_outfits co WHERE co.collection_id = c.id) AS outfit_count
         FROM collections c ORDER BY c.name`,
    );
  }

  /** Returns the id; an existing name (any capitals) is reused. */
  async create(id: string, name: string, createdAt: string): Promise<string> {
    const clean = Array.from(name.trim()).slice(0, COLLECTION_NAME_MAX).join('');
    if (!clean) throw new Error('Give the collection a name.');
    const existing = await this.db.getFirstAsync<{ id: string }>('SELECT id FROM collections WHERE name = ?', [clean]);
    if (existing) return existing.id;
    await this.db.runAsync('INSERT INTO collections (id, name, created_at) VALUES (?, ?, ?)', [id, clean, createdAt]);
    return id;
  }

  /** Deletes the group only; its outfits stay. */
  async remove(id: string): Promise<void> {
    await this.db.runAsync('DELETE FROM collections WHERE id = ?', [id]);
  }

  async idsForOutfit(outfitId: string): Promise<string[]> {
    const rows = await this.db.getAllAsync<{ collection_id: string }>('SELECT collection_id FROM collection_outfits WHERE outfit_id = ?', [outfitId]);
    return rows.map((r) => r.collection_id);
  }

  async setMember(collectionId: string, outfitId: string, member: boolean): Promise<void> {
    await this.db.runAsync(
      member
        ? 'INSERT OR IGNORE INTO collection_outfits (collection_id, outfit_id) VALUES (?, ?)'
        : 'DELETE FROM collection_outfits WHERE collection_id = ? AND outfit_id = ?',
      [collectionId, outfitId],
    );
  }
}
