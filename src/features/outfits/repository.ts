import type { SQLiteDB } from '../../db/port';
import type { Garment } from '../garments/types';
import type { NewOutfit, Outfit, OutfitWithGarments } from './types';

export class OutfitRepository {
  constructor(private readonly db: SQLiteDB) {}

  /** Create an outfit and attach garments atomically. */
  async create(outfit: NewOutfit, garmentIds: string[]): Promise<void> {
    await this.db.withTransactionAsync(async () => {
      await this.db.runAsync(
        'INSERT INTO outfits (id, name, notes, occasion, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)',
        [outfit.id, outfit.name, outfit.notes ?? null, outfit.occasion ?? null, outfit.created_at, outfit.updated_at],
      );
      for (const gid of garmentIds) {
        await this.db.runAsync(
          'INSERT OR IGNORE INTO outfit_garments (outfit_id, garment_id, slot) VALUES (?, ?, ?)',
          [outfit.id, gid, null],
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
        ORDER BY g.name`,
      [id],
    );
    return { ...outfit, garments };
  }

  async addGarment(outfitId: string, garmentId: string, updatedAt: string): Promise<void> {
    await this.db.withTransactionAsync(async () => {
      await this.db.runAsync(
        'INSERT OR IGNORE INTO outfit_garments (outfit_id, garment_id, slot) VALUES (?, ?, ?)',
        [outfitId, garmentId, null],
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

  async remove(id: string): Promise<void> {
    await this.db.runAsync('DELETE FROM outfits WHERE id = ?', [id]);
  }

  async count(): Promise<number> {
    const row = await this.db.getFirstAsync<{ n: number }>('SELECT COUNT(*) AS n FROM outfits');
    return row?.n ?? 0;
  }
}
