import type { SQLiteDB } from '../../db/port';
import { newId } from '../../services/ids';
import { garmentLabel } from '../garments/display';
import { addDays, fromDateKey } from './dates';
import type { Garment } from '../garments/types';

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

/** A recorded day with the clothes that were worn, for browsing the whole log. */
export interface WearEntry extends Wear {
  /** In the order they were logged. */
  garments: { id: string; image_path: string | null; class_id: number | null }[];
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

  /**
   * Record what was worn on a day. Repeating the same outfit + note is a no-op, so a double tap
   * cannot duplicate a day. A DIFFERENT outfit or note for a day that is already recorded is
   * refused unless `replace` is set — wear history is never silently overwritten.
   */
  async markWorn(
    date: string,
    outfitId: string,
    note: string | null,
    createdAt: string,
    opts: { replace?: boolean } = {},
  ): Promise<void> {
    const trimmed = note?.trim() || null;
    await this.db.withTransactionAsync(async () => {
      const outfit = await this.db.getFirstAsync<{ name: string }>('SELECT name FROM outfits WHERE id = ?', [outfitId]);
      if (!outfit) throw new Error('Outfit not found.');
      const existing = await this.db.getFirstAsync<{ id: string; outfit_id: string | null; outfit_name: string; note: string | null }>(
        'SELECT id, outfit_id, outfit_name, note FROM wear_log WHERE date = ?',
        [date],
      );
      if (existing && !opts.replace) {
        if (existing.outfit_id === outfitId && existing.note === trimmed) return;
        throw new WearConflictError(date, existing.outfit_name);
      }
      const id = newId();
      await this.db.runAsync('DELETE FROM wear_log WHERE date = ?', [date]);
      await this.db.runAsync(
        'INSERT INTO wear_log (id, date, outfit_id, outfit_name, note, created_at) VALUES (?, ?, ?, ?, ?, ?)',
        [id, date, outfitId, outfit.name, trimmed, createdAt],
      );
      // Clothes that left the wardrobe before that day were not worn, though the outfit still lists them.
      // On the day itself they may have been: a shirt can be worn and thrown out the same evening.
      const dayStart = fromDateKey(date);
      dayStart.setHours(0, 0, 0, 0);
      const worn = await this.db.runAsync(
        `INSERT INTO wear_log_garments (wear_id, garment_id)
         SELECT ?, og.garment_id FROM outfit_garments og JOIN garments g ON g.id = og.garment_id
          WHERE og.outfit_id = ? AND (g.retired_at IS NULL OR g.retired_at >= ?)`,
        [id, outfitId, dayStart.toISOString()],
      );
      // Thrown inside the transaction, so whatever the day recorded before is kept.
      if (worn.changes === 0) throw new Error('None of these clothes are in your wardrobe any more.');
    });
  }

  /**
   * Record a wear that did not come from a saved outfit: the entry has no outfit id and is named
   * after the garments, so history still reads as clothes rather than "ad-hoc". The conflict rules
   * match `markWorn`: repeating the same set and note is a no-op; anything else is refused unless
   * `replace` is set, so a day's record is never silently overwritten.
   */
  async markWornGarments(
    date: string,
    garmentIds: string[],
    note: string | null,
    createdAt: string,
    opts: { replace?: boolean } = {},
  ): Promise<void> {
    const ids = [...new Set(garmentIds)];
    if (ids.length === 0) throw new Error('Choose at least one garment.');
    const trimmed = note?.trim() || null;
    await this.db.withTransactionAsync(async () => {
      const marks = ids.map(() => '?').join(', ');
      const rows = await this.db.getAllAsync<Pick<Garment, 'id' | 'name' | 'color' | 'class_id'>>(
        `SELECT id, name, color, class_id FROM garments WHERE id IN (${marks})`,
        ids,
      );
      if (rows.length !== ids.length) throw new Error('A garment no longer exists.');
      const byId = new Map(rows.map((r) => [r.id, r]));
      const ordered = ids.map((gid) => byId.get(gid)!);

      const existing = await this.db.getFirstAsync<{ id: string; outfit_id: string | null; outfit_name: string; note: string | null }>(
        'SELECT id, outfit_id, outfit_name, note FROM wear_log WHERE date = ?',
        [date],
      );
      if (existing && !opts.replace) {
        const prior = await this.db.getAllAsync<{ garment_id: string }>(
          'SELECT garment_id FROM wear_log_garments WHERE wear_id = ?',
          [existing.id],
        );
        const sameSet = prior.length === ids.length && ids.every((gid) => prior.some((p) => p.garment_id === gid));
        if (existing.outfit_id === null && sameSet && existing.note === trimmed) return;
        throw new WearConflictError(date, existing.outfit_name);
      }

      const id = newId();
      await this.db.runAsync('DELETE FROM wear_log WHERE date = ?', [date]);
      await this.db.runAsync(
        'INSERT INTO wear_log (id, date, outfit_id, outfit_name, note, created_at) VALUES (?, ?, NULL, ?, ?, ?)',
        [id, date, adHocWearName(ordered), trimmed, createdAt],
      );
      for (const gid of ids) {
        await this.db.runAsync('INSERT INTO wear_log_garments (wear_id, garment_id) VALUES (?, ?)', [id, gid]);
      }
    });
  }

  /**
   * Add one garment to a day's record without touching what is already there: unlike the methods
   * above this only ever adds, so it needs no conflict prompt.
   */
  async addToDay(date: string, garmentId: string, createdAt: string): Promise<void> {
    const day = await this.db.getFirstAsync<{ id: string; outfit_id: string | null; outfit_name: string }>(
      'SELECT id, outfit_id, outfit_name FROM wear_log WHERE date = ?',
      [date],
    );
    if (!day) return this.markWornGarments(date, [garmentId], null, createdAt);
    const nameOfClothes = async () =>
      adHocWearName(
        await this.db.getAllAsync<Pick<Garment, 'name' | 'color' | 'class_id'>>(
          `SELECT g.name, g.color, g.class_id FROM wear_log_garments w JOIN garments g ON g.id = w.garment_id
            WHERE w.wear_id = ? ORDER BY w.rowid`,
          [day.id],
        ),
      );
    await this.db.withTransactionAsync(async () => {
      // A day logged as loose clothes is named after them, so the name has to follow. Any other name is
      // that of an outfit deleted since, and stays.
      const follows = day.outfit_id === null && day.outfit_name === (await nameOfClothes());
      await this.db.runAsync('INSERT OR IGNORE INTO wear_log_garments (wear_id, garment_id) VALUES (?, ?)', [day.id, garmentId]);
      if (follows) await this.db.runAsync('UPDATE wear_log SET outfit_name = ? WHERE id = ?', [await nameOfClothes(), day.id]);
    });
  }

  /** The last day each garment was worn; garments never worn are absent. */
  async lastWornByGarment(): Promise<Map<string, string>> {
    const rows = await this.db.getAllAsync<{ garment_id: string; d: string }>(
      'SELECT g.garment_id, MAX(w.date) AS d FROM wear_log_garments g JOIN wear_log w ON w.id = g.wear_id GROUP BY g.garment_id',
    );
    return new Map(rows.map((r) => [r.garment_id, r.d]));
  }

  /** The clothes recorded on a day, in the order they were logged. */
  async wornGarmentIds(date: string): Promise<string[]> {
    const rows = await this.db.getAllAsync<{ garment_id: string }>(
      'SELECT g.garment_id FROM wear_log_garments g JOIN wear_log w ON w.id = g.wear_id WHERE w.date = ? ORDER BY g.rowid',
      [date],
    );
    return rows.map((r) => r.garment_id);
  }

  /** Repeat the week starting `from` onto the week starting `to`. Days already planned are kept. */
  async copyWeek(from: string, to: string, createdAt: string): Promise<number> {
    let added = 0;
    await this.db.withTransactionAsync(async () => {
      for (const plan of await this.plansBetween(from, addDays(from, 6))) {
        const offset = [0, 1, 2, 3, 4, 5, 6].find((i) => addDays(from, i) === plan.date)!;
        const r = await this.db.runAsync('INSERT OR IGNORE INTO outfit_plans (date, outfit_id, created_at) VALUES (?, ?, ?)', [
          addDays(to, offset),
          plan.outfit_id,
          createdAt,
        ]);
        added += r.changes;
      }
    });
    return added;
  }

  /** Remove the plans between two days. The wear log is untouched. */
  async clearPlans(from: string, to: string): Promise<void> {
    await this.db.runAsync('DELETE FROM outfit_plans WHERE date BETWEEN ? AND ?', [from, to]);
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

  /** One photo of the clothes worn on each day between two days; days without any photo are absent. */
  async photosBetween(from: string, to: string): Promise<Map<string, string>> {
    // SQLite takes image_path from the row that holds the MIN: the first garment logged.
    const rows = await this.db.getAllAsync<{ date: string; image_path: string }>(
      `SELECT w.date, g.image_path, MIN(wg.rowid) FROM wear_log w
         JOIN wear_log_garments wg ON wg.wear_id = w.id
         JOIN garments g ON g.id = wg.garment_id
        WHERE w.date BETWEEN ? AND ? AND g.image_path IS NOT NULL GROUP BY w.date`,
      [from, to],
    );
    return new Map(rows.map((r) => [r.date, r.image_path]));
  }

  /** Newest first. A limit of -1 means all. */
  async history(limit = 30): Promise<Wear[]> {
    return this.db.getAllAsync<Wear>(`${WEARS} ORDER BY date DESC LIMIT ?`, [limit]);
  }

  /**
   * One page of the whole log, newest first, with up to five of the clothes worn each day. Wear records snapshot their garments, so a day keeps reading the
   * same after an outfit is edited or deleted.
   */
  async historyPage(limit = 20, offset = 0): Promise<WearEntry[]> {
    const rows = await this.db.getAllAsync<Wear>(`${WEARS} ORDER BY date DESC LIMIT ? OFFSET ?`, [limit, offset]);
    return (await this.withClothes(rows)).map((w) => ({ ...w, garments: w.garments.slice(0, 5) }));
  }

  /** The same records with the clothes worn on each day, in one query. */
  async withClothes(rows: Wear[]): Promise<WearEntry[]> {
    if (rows.length === 0) return [];
    const marks = rows.map(() => '?').join(', ');
    const worn = await this.db.getAllAsync<{
      wear_id: string;
      id: string;
      image_path: string | null;
      class_id: number | null;
    }>(
      `SELECT wg.wear_id, g.id, g.image_path, g.class_id
         FROM wear_log_garments wg
         JOIN garments g ON g.id = wg.garment_id
        WHERE wg.wear_id IN (${marks}) ORDER BY wg.rowid`,
      rows.map((r) => r.id),
    );
    return rows.map((r) => ({
      ...r,
      garments: worn
        .filter((w) => w.wear_id === r.id)
        .map((w) => ({ id: w.id, image_path: w.image_path, class_id: w.class_id })),
    }));
  }
}

/**
 * Readable name for an outfit-less wear, built from what was actually put on. One garment uses its
 * own label; several keep the first and count the rest so a long list never floods the planner.
 */
function adHocWearName(garments: Pick<Garment, 'name' | 'color' | 'class_id'>[]): string {
  const labels = garments.map(garmentLabel);
  const first = labels[0] ?? 'Garment';
  return labels.length === 1 ? first : `${first} + ${labels.length - 1} more`;
}

/** Thrown by {@link PlannerRepository.markWorn} when a day already has a different record. */
export class WearConflictError extends Error {
  constructor(readonly date: string, readonly outfitName: string) {
    super(`A wear record already exists for ${date} (“${outfitName}”).`);
    this.name = 'WearConflictError';
  }
}
