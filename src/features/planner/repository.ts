import type { SQLiteDB } from '../../db/port';
import { newId } from '../../services/ids';

export interface Plan {
  date: string;
  outfit_id: string;
  outfit_name: string;
}

export interface Wear {
  id: string;
  date: string;
  outfit_id: string | null;
  outfit_name: string;
  note: string | null;
}

const PLANS = `SELECT p.date, p.outfit_id, o.name AS outfit_name FROM outfit_plans p
  JOIN outfits o ON o.id = p.outfit_id`;
const WEARS = 'SELECT id, date, outfit_id, outfit_name, note FROM wear_log';

/** One planned outfit and one worn outfit per day. Planning never implies wearing. */
export class PlannerRepository {
  constructor(private readonly db: SQLiteDB) {}

  async setPlan(date: string, outfitId: string, createdAt: string): Promise<void> {
    await this.db.runAsync(
      `INSERT INTO outfit_plans (date, outfit_id, created_at) VALUES (?, ?, ?)
       ON CONFLICT(date) DO UPDATE SET outfit_id = excluded.outfit_id, created_at = excluded.created_at`,
      [date, outfitId, createdAt],
    );
  }

  async clearPlan(date: string): Promise<void> {
    await this.db.runAsync('DELETE FROM outfit_plans WHERE date = ?', [date]);
  }

  async plansBetween(from: string, to: string): Promise<Plan[]> {
    return this.db.getAllAsync<Plan>(`${PLANS} WHERE p.date BETWEEN ? AND ? ORDER BY p.date`, [from, to]);
  }

  async upcoming(from: string, limit = 5): Promise<Plan[]> {
    return this.db.getAllAsync<Plan>(`${PLANS} WHERE p.date >= ? ORDER BY p.date LIMIT ?`, [from, limit]);
  }

  /** Record what was worn on a day, replacing any earlier record for that day. */
  async markWorn(date: string, outfitId: string, note: string | null, createdAt: string): Promise<void> {
    await this.db.withTransactionAsync(async () => {
      const outfit = await this.db.getFirstAsync<{ name: string }>('SELECT name FROM outfits WHERE id = ?', [outfitId]);
      if (!outfit) throw new Error('Outfit not found.');
      const id = newId();
      await this.db.runAsync('DELETE FROM wear_log WHERE date = ?', [date]);
      await this.db.runAsync(
        'INSERT INTO wear_log (id, date, outfit_id, outfit_name, note, created_at) VALUES (?, ?, ?, ?, ?, ?)',
        [id, date, outfitId, outfit.name, note?.trim() || null, createdAt],
      );
      await this.db.runAsync(
        'INSERT INTO wear_log_garments (wear_id, garment_id) SELECT ?, garment_id FROM outfit_garments WHERE outfit_id = ?',
        [id, outfitId],
      );
    });
  }

  async unmarkWorn(date: string): Promise<void> {
    await this.db.runAsync('DELETE FROM wear_log WHERE date = ?', [date]);
  }

  async setNote(date: string, note: string): Promise<void> {
    await this.db.runAsync('UPDATE wear_log SET note = ? WHERE date = ?', [note.trim() || null, date]);
  }

  async wornBetween(from: string, to: string): Promise<Wear[]> {
    return this.db.getAllAsync<Wear>(`${WEARS} WHERE date BETWEEN ? AND ? ORDER BY date`, [from, to]);
  }

  /** Newest first. A limit of -1 means all. */
  async history(limit = 30): Promise<Wear[]> {
    return this.db.getAllAsync<Wear>(`${WEARS} ORDER BY date DESC LIMIT ?`, [limit]);
  }
}
