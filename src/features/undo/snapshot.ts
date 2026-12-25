/**
 * Copy the rows a delete is about to destroy (including cascades), returning a function that puts
 * them back. Take the snapshot BEFORE deleting.
 */
import type { SQLiteDB, SqlParam } from '../../db/port';

type Row = Record<string, SqlParam>;
/** A child row goes back only if everything it points at still exists. */
type Parents = [column: string, table: string][];

async function rowsFor(db: SQLiteDB, table: string, column: string, ids: string[]): Promise<Row[]> {
  const out: Row[] = [];
  for (const id of ids) out.push(...(await db.getAllAsync<Row>(`SELECT * FROM ${table} WHERE ${column} = ?`, [id])));
  return out;
}

async function putBack(db: SQLiteDB, table: string, rows: Row[], parents: Parents = []): Promise<void> {
  for (const row of rows) {
    const cols = Object.keys(row);
    const exists = parents.map(([, parent]) => `EXISTS (SELECT 1 FROM ${parent} WHERE id = ?)`);
    await db.runAsync(
      `INSERT OR IGNORE INTO ${table} (${cols.join(', ')}) SELECT ${cols.map(() => '?').join(', ')}` +
        (exists.length ? ` WHERE ${exists.join(' AND ')}` : ''),
      [...cols.map((c) => row[c]!), ...parents.map(([column]) => row[column]!)],
    );
  }
}

export async function snapshotGarments(db: SQLiteDB, ids: string[]): Promise<() => Promise<void>> {
  const garments = await rowsFor(db, 'garments', 'id', ids);
  const attributes = await rowsFor(db, 'garment_attributes', 'garment_id', ids);
  const inOutfits = await rowsFor(db, 'outfit_garments', 'garment_id', ids);
  const worn = await rowsFor(db, 'wear_log_garments', 'garment_id', ids);
  const packed = await rowsFor(db, 'packing_list_items', 'garment_id', ids);
  const blocked = [...(await rowsFor(db, 'blocked_pairs', 'garment_a', ids)), ...(await rowsFor(db, 'blocked_pairs', 'garment_b', ids))];
  return () =>
    db.withTransactionAsync(async () => {
      await putBack(db, 'garments', garments);
      await putBack(db, 'garment_attributes', attributes, [['garment_id', 'garments']]);
      await putBack(db, 'outfit_garments', inOutfits, [['outfit_id', 'outfits'], ['garment_id', 'garments']]);
      await putBack(db, 'wear_log_garments', worn, [['wear_id', 'wear_log'], ['garment_id', 'garments']]);
      await putBack(db, 'packing_list_items', packed, [['list_id', 'packing_lists'], ['garment_id', 'garments']]);
      await putBack(db, 'blocked_pairs', blocked, [['garment_a', 'garments'], ['garment_b', 'garments']]);
    });
}

export async function snapshotOutfit(db: SQLiteDB, id: string): Promise<() => Promise<void>> {
  const outfits = await rowsFor(db, 'outfits', 'id', [id]);
  const garments = await rowsFor(db, 'outfit_garments', 'outfit_id', [id]);
  const plans = await rowsFor(db, 'outfit_plans', 'outfit_id', [id]);
  const collections = await rowsFor(db, 'collection_outfits', 'outfit_id', [id]);
  // Wear history survives the delete but loses the link; remember which entries had it.
  const wears = await rowsFor(db, 'wear_log', 'outfit_id', [id]);
  return () =>
    db.withTransactionAsync(async () => {
      await putBack(db, 'outfits', outfits);
      await putBack(db, 'outfit_garments', garments, [['outfit_id', 'outfits'], ['garment_id', 'garments']]);
      await putBack(db, 'outfit_plans', plans, [['outfit_id', 'outfits']]);
      await putBack(db, 'collection_outfits', collections, [['collection_id', 'collections'], ['outfit_id', 'outfits']]);
      for (const w of wears) await db.runAsync('UPDATE wear_log SET outfit_id = ? WHERE id = ? AND outfit_id IS NULL', [id, w.id!]);
    });
}

/** A deleted packing list comes back with its clothes and ticks; the clothes stay either way. */
export async function snapshotPackingList(db: SQLiteDB, id: string): Promise<() => Promise<void>> {
  const lists = await rowsFor(db, 'packing_lists', 'id', [id]);
  const items = await rowsFor(db, 'packing_list_items', 'list_id', [id]);
  return () =>
    db.withTransactionAsync(async () => {
      await putBack(db, 'packing_lists', lists);
      await putBack(db, 'packing_list_items', items, [['list_id', 'packing_lists'], ['garment_id', 'garments']]);
    });
}
