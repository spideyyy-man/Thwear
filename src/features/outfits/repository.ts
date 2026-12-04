import type { SQLiteDB } from '../../db/port';
import type { Garment } from '../garments/types';
import type { NewOutfit, Outfit, OutfitSort, OutfitSummary, OutfitWithGarments } from './types';
import { OUTFIT_NAME_MAX } from './validation';

export class OutfitRepository {
  constructor(private readonly db: SQLiteDB) {}

  /** Create an outfit and attach garments atomically. */
  async create(outfit: NewOutfit, garmentIds: string[]): Promise<void> {
    await this.db.withTransactionAsync(async () => {
      await this.db.runAsync(
        'INSERT INTO outfits (id, name, notes, occasion, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)',
        [outfit.id, outfit.name, outfit.notes ?? null, outfit.occasion ?? null, outfit.created_at, outfit.updated_at],
      );
      for (const [position, gid] of garmentIds.entries()) {
        await this.db.runAsync(
          'INSERT OR IGNORE INTO outfit_garments (outfit_id, garment_id, slot, position) VALUES (?, ?, NULL, ?)',
          [outfit.id, gid, position],
        );
      }
    });
  }

  async list(): Promise<Outfit[]> {
    return this.db.getAllAsync<Outfit>('SELECT * FROM outfits ORDER BY updated_at DESC, id DESC');
  }

  /** Update an outfit's name/notes/occasion (garments are managed separately via add/removeGarment). */
  async updateMeta(
    id: string,
    name: string,
    notes: string | null,
    occasion: string | null,
    updatedAt: string,
  ): Promise<void> {
    await this.db.runAsync('UPDATE outfits SET name = ?, notes = ?, occasion = ?, updated_at = ? WHERE id = ?', [
      name,
      notes,
      occasion,
      updatedAt,
      id,
    ]);
  }

  async getWithGarments(id: string): Promise<OutfitWithGarments | null> {
    const outfit = await this.db.getFirstAsync<Outfit>('SELECT * FROM outfits WHERE id = ?', [id]);
    if (!outfit) return null;
    const garments = await this.db.getAllAsync<Garment>(
      `SELECT g.* FROM garments g
         JOIN outfit_garments og ON og.garment_id = g.id
        WHERE og.outfit_id = ?
        ORDER BY og.position IS NULL, og.position, g.name`,
      [id],
    );
    return { ...outfit, garments };
  }

  async addGarment(outfitId: string, garmentId: string, updatedAt: string): Promise<void> {
    await this.db.withTransactionAsync(async () => {
      await this.db.runAsync(
        `INSERT OR IGNORE INTO outfit_garments (outfit_id, garment_id, slot, position)
         VALUES (?, ?, NULL, (SELECT COALESCE(MAX(position), -1) + 1 FROM outfit_garments WHERE outfit_id = ?))`,
        [outfitId, garmentId, outfitId],
      );
      await this.db.runAsync('UPDATE outfits SET updated_at = ? WHERE id = ?', [updatedAt, outfitId]);
    });
  }

  async removeGarment(outfitId: string, garmentId: string, updatedAt: string): Promise<void> {
    await this.db.withTransactionAsync(async () => {
      await this.db.runAsync('DELETE FROM outfit_garments WHERE outfit_id = ? AND garment_id = ?', [
        outfitId,
        garmentId,
      ]);
      await this.db.runAsync('UPDATE outfits SET updated_at = ? WHERE id = ?', [updatedAt, outfitId]);
    });
  }

  /** Persist the display order. */
  async reorder(outfitId: string, garmentIds: string[], updatedAt: string): Promise<void> {
    await this.db.withTransactionAsync(async () => {
      for (const [position, gid] of garmentIds.entries()) {
        await this.db.runAsync('UPDATE outfit_garments SET position = ? WHERE outfit_id = ? AND garment_id = ?', [position, outfitId, gid]);
      }
      await this.db.runAsync('UPDATE outfits SET updated_at = ? WHERE id = ?', [updatedAt, outfitId]);
    });
  }

  /** Copy an outfit and its garments (not its plans or wear history). */
  async duplicate(id: string, newOutfitId: string, now: string): Promise<void> {
    const src = await this.getWithGarments(id);
    if (!src) throw new Error('Outfit not found.');
    await this.create(
      { id: newOutfitId, name: `${src.name.slice(0, OUTFIT_NAME_MAX - 7)} (copy)`, notes: src.notes, occasion: src.occasion, created_at: now, updated_at: now },
      src.garments.map((g) => g.id),
    );
  }

  async listSummaries(q: { search?: string; occasion?: string | null; collectionId?: string | null; sort?: OutfitSort } = {}): Promise<OutfitSummary[]> {
    const where: string[] = [];
    const params: string[] = [];
    const search = q.search?.trim();
    if (search) {
      where.push("(o.name LIKE ? OR COALESCE(o.notes, '') LIKE ?)");
      params.push(`%${search}%`, `%${search}%`);
    }
    if (q.occasion) {
      where.push('o.occasion = ?');
      params.push(q.occasion);
    }
    if (q.collectionId) {
      where.push('EXISTS (SELECT 1 FROM collection_outfits co WHERE co.outfit_id = o.id AND co.collection_id = ?)');
      params.push(q.collectionId);
    }
    const order =
      q.sort === 'created' ? 'o.created_at DESC' : q.sort === 'worn' ? 'last_worn IS NULL, last_worn DESC, o.updated_at DESC' : 'o.updated_at DESC';
    const rows = await this.db.getAllAsync<Omit<OutfitSummary, 'garments'>>(
      `SELECT o.*,
              (SELECT MAX(w.date) FROM wear_log w WHERE w.outfit_id = o.id) AS last_worn,
              (SELECT COUNT(*) FROM outfit_garments og WHERE og.outfit_id = o.id) AS garment_count
         FROM outfits o ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
        ORDER BY ${order}, o.id`,
      params,
    );
    const links = await this.db.getAllAsync<{ outfit_id: string; id: string; image_path: string | null; class_id: number | null }>(
      `SELECT og.outfit_id, g.id, g.image_path, g.class_id FROM outfit_garments og JOIN garments g ON g.id = og.garment_id
        ORDER BY og.position IS NULL, og.position, g.name`,
    );
    const byOutfit = new Map<string, OutfitSummary['garments']>();
    for (const l of links) {
      const list = byOutfit.get(l.outfit_id) ?? [];
      if (list.length < 5) list.push({ id: l.id, image_path: l.image_path, class_id: l.class_id });
      byOutfit.set(l.outfit_id, list);
    }
    return rows.map((r) => ({ ...r, garments: byOutfit.get(r.id) ?? [] }));
  }

  async remove(id: string): Promise<void> {
    await this.db.runAsync('DELETE FROM outfits WHERE id = ?', [id]);
  }

  async count(): Promise<number> {
    const row = await this.db.getFirstAsync<{ n: number }>('SELECT COUNT(*) AS n FROM outfits');
    return row?.n ?? 0;
  }
}
