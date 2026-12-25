/**
 * A made-up wardrobe for trying the app. Everything in it has an id starting "sample-" (and its wear
 * days and plans the creation time of the outfit they use), so it can be taken out again. Once the user changes a piece, or uses it in
 * a record of their own, it is theirs and stays.
 */
import type { SQLiteDB } from '../../db/port';
import type { GarmentRepository } from '../garments/repository';
import type { Garment } from '../garments/types';
import type { OutfitRepository } from '../outfits/repository';
import type { PlannerRepository } from '../planner/repository';
import { addDays } from '../planner/dates';

export interface SampleRepos {
  db: SQLiteDB;
  garments: GarmentRepository;
  outfits: OutfitRepository;
  planner: PlannerRepository;
}

/** key (also the picture's file name), name, taxonomy class, colour. */
export const SAMPLE_GARMENTS = [
  ['tee-white', 'White tee', 101, 'White'],
  ['tee-navy', 'Striped tee', 101, 'Navy'],
  ['shirt-blue', 'Oxford shirt', 103, 'Blue'],
  ['hoodie-grey', 'Grey hoodie', 109, 'Grey'],
  ['jeans-blue', 'Blue jeans', 201, 'Blue'],
  ['chinos-khaki', 'Khaki chinos', 203, 'Khaki'],
  ['shorts-olive', 'Olive shorts', 204, 'Olive'],
  ['jacket-black', 'Black jacket', 301, 'Black'],
  ['coat-beige', 'Long coat', 303, 'Beige'],
  ['dress-maroon', 'Maroon dress', 401, 'Maroon'],
  ['skirt-black', 'Black skirt', 207, 'Black'],
  ['sneakers-white', 'White sneakers', 601, 'White'],
] as const;

export type SampleKey = (typeof SAMPLE_GARMENTS)[number][0];

const OUTFITS: [string, string, SampleKey[]][] = [
  ['weekend', 'Weekend', ['tee-navy', 'jeans-blue', 'sneakers-white']],
  ['office', 'Office', ['shirt-blue', 'chinos-khaki', 'sneakers-white']],
  ['evening', 'Evening out', ['dress-maroon', 'coat-beige']],
  ['cold', 'Cold morning', ['hoodie-grey', 'jeans-blue', 'jacket-black']],
];

const OUTFIT_NAMES = OUTFITS.map(([, name]) => name);
/** Matches a sample day in wear_log. Takes OUTFIT_NAMES. */
const SAMPLE_DAY = `note = 'Sample' AND outfit_name IN (${OUTFIT_NAMES.map(() => '?').join(', ')})`;
/** Its outfit and clothes were all deleted: only a name is left, which would still keep a real day of a backup out. */
const EMPTY_DAY = 'outfit_id IS NULL AND id NOT IN (SELECT wear_id FROM wear_log_garments)';

/** Any part of it: the clothes may be deleted while their outfits and days are still here. */
export async function hasSample(db: SQLiteDB): Promise<boolean> {
  return !!(await db.getFirstAsync(
    `SELECT 1 AS x FROM garments WHERE id LIKE 'sample-%'
     UNION ALL SELECT 1 FROM outfits WHERE id LIKE 'sample-%'
     UNION ALL SELECT 1 FROM wear_log WHERE ${SAMPLE_DAY} AND ${EMPTY_DAY} LIMIT 1`,
    OUTFIT_NAMES,
  ));
}

export async function addSample(
  { db, garments, outfits, planner }: SampleRepos,
  savePhoto: (key: SampleKey, id: string) => Promise<{ path: string; bytes: number | null }>,
  today: string,
): Promise<void> {
  // Only what is missing is added, so a second run completes one that was cut short.
  const ts = new Date().toISOString();
  for (const [key, name, classId, color] of SAMPLE_GARMENTS) {
    const id = `sample-${key}`;
    if (await garments.getById(id)) continue;
    const photo = await savePhoto(key, id);
    await garments.createWithAttributes(
      { id, class_id: classId, name, color, image_path: photo.path, bytes: photo.bytes, created_at: ts, updated_at: ts },
      { brand: 'Sample' },
    );
  }
  for (const [key, name, keys] of OUTFITS) {
    const id = `sample-${key}`;
    const ids = keys.map((k) => `sample-${k}`);
    const here = await db.getFirstAsync<{ untouched: number }>('SELECT updated_at = created_at AS untouched FROM outfits WHERE id = ?', [id]);
    if (!here) await outfits.create({ id, name, created_at: ts, updated_at: ts }, ids);
    // Deleting a garment empties the outfits it was in: put back what was just added again.
    else if (here.untouched) {
      for (const [position, garmentId] of ids.entries()) {
        await db.runAsync('INSERT OR IGNORE INTO outfit_garments (outfit_id, garment_id, slot, position) VALUES (?, ?, NULL, ?)', [id, garmentId, position]);
      }
    }
  }
  // Made at the same moment as their outfit, which tells these days and plans from the user's own.
  const madeAt = async (id: string) => (await db.getFirstAsync<{ created_at: string }>('SELECT created_at FROM outfits WHERE id = ?', [id]))!.created_at;
  // The user may have emptied a sample outfit or given its clothes away; then there is nothing to wear.
  const wearable = async (id: string) =>
    !!(await db.getFirstAsync('SELECT 1 AS x FROM outfit_garments og JOIN garments g ON g.id = og.garment_id WHERE og.outfit_id = ? AND g.retired_at IS NULL LIMIT 1', [id]));
  // Only days with nothing on them: a real record is never replaced.
  for (const [offset, outfit] of [[-4, 'cold'], [-2, 'office'], [-1, 'weekend']] as const) {
    const date = addDays(today, offset);
    if ((await planner.wornBetween(date, date)).length === 0 && (await wearable(`sample-${outfit}`))) await planner.markWorn(date, `sample-${outfit}`, 'Sample', await madeAt(`sample-${outfit}`));
  }
  for (const [offset, outfit] of [[1, 'office'], [2, 'evening']] as const) {
    const date = addDays(today, offset);
    if ((await planner.plansBetween(date, date)).length === 0 && (await wearable(`sample-${outfit}`))) await planner.setPlan(date, `sample-${outfit}`, await madeAt(`sample-${outfit}`));
  }
}

/** Whether the file at `path` is the picture this piece came with. */
type IsPicture = (key: SampleKey, path: string) => Promise<boolean>;

/** Still as it was added. Wearing, washing or starring a piece is trying the app, not editing it. */
async function untouched(db: SQLiteDB, g: Garment, isPicture: IsPicture): Promise<boolean> {
  if (g.updated_at === g.created_at) return true;
  const made = SAMPLE_GARMENTS.find(([key]) => g.id === `sample-${key}`);
  const extra = await db.getFirstAsync<{ n: number }>(
    "SELECT COUNT(*) AS n FROM garment_attributes WHERE garment_id = ? AND NOT (key = 'brand' AND value = 'Sample')",
    [g.id],
  );
  const path = g.image_path ?? '';
  return (
    !!made && g.name === made[1] && g.class_id === made[2] && g.color === made[3] &&
    !g.notes && g.purchase_price_cents == null && !g.purchase_date && !g.retired_at && extra?.n === 0 &&
    // A new photo is stored under a name of its own, but restoring a backup renames them all.
    (/\/sample-[^/]*$/.test(path) || (await isPicture(made[0], path)))
  );
}

/**
 * Takes the sample data out, except what the user changed or uses in their own outfits, days, plans
 * and packing lists. Returns photo files nothing uses any more, for the caller to delete.
 */
export async function removeSample({ db, garments, outfits }: SampleRepos, isPicture: IsPicture = async () => false): Promise<string[]> {
  const ours = "created_at IN (SELECT created_at FROM outfits WHERE id LIKE 'sample-%' UNION SELECT created_at FROM garments WHERE id LIKE 'sample-%')";
  // The planner carries the note over to a day the user records again, so the note alone proves nothing.
  await db.runAsync(
    `DELETE FROM wear_log WHERE ${SAMPLE_DAY}
        AND (${ours} OR (${EMPTY_DAY})) AND (outfit_id IS NULL OR outfit_id LIKE 'sample-%')
        AND NOT EXISTS (SELECT 1 FROM wear_log_garments w WHERE w.wear_id = wear_log.id AND w.garment_id NOT LIKE 'sample-%')`,
    OUTFIT_NAMES,
  );
  await db.runAsync(`DELETE FROM outfit_plans WHERE outfit_id LIKE 'sample-%' AND ${ours}`);
  const orphans: (string | null)[] = [];
  const looks = await db.getAllAsync<{ id: string }>(
    `SELECT id FROM outfits WHERE id LIKE 'sample-%' AND updated_at = created_at
        AND NOT EXISTS (SELECT 1 FROM outfit_plans p WHERE p.outfit_id = outfits.id)
        AND NOT EXISTS (SELECT 1 FROM outfit_garments o WHERE o.outfit_id = outfits.id AND o.garment_id NOT LIKE 'sample-%')`,
  );
  for (const { id } of looks) orphans.push((await outfits.removeWithImage(id)).orphanImagePath);
  // Whatever still uses a sample garment now is the user's own.
  const unused = await db.getAllAsync<Garment>(
    `SELECT * FROM garments WHERE id LIKE 'sample-%'
        AND id NOT IN (SELECT garment_id FROM outfit_garments)
        AND id NOT IN (SELECT garment_id FROM wear_log_garments)
        AND id NOT IN (SELECT garment_id FROM packing_list_items)`,
  );
  for (const g of unused) if (await untouched(db, g, isPicture)) orphans.push((await garments.removeWithImage(g.id)).orphanImagePath);
  return orphans.filter((p): p is string => !!p);
}
