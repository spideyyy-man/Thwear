/**
 * Backup format 1 (see docs/BACKUP_FORMAT.md): a ZIP with manifest.json, data.json and assets/.
 * Pure orchestration over injected file access, so it is tested off-device.
 */
import type { SQLiteDB, SqlParam } from '../../db/port';
import { MIGRATIONS } from '../../db/migrations';
import { PENDING_SHOTS, pendingShots } from '../ingestion/pendingShots';
import { ZipWriter, readZipEntries, readZipEntry, type ByteReader, type ByteWriter, type ZipEntry } from './zip';

export const BACKUP_FORMAT = 1;
const SCHEMA = Math.max(...MIGRATIONS.map((m) => m.version));

/** Parents before children, so inserts satisfy foreign keys. Taxonomy is seeded, not backed up. */
export const BACKUP_TABLES = [
  'ingestion_records', 'garments', 'garment_attributes', 'image_metadata', 'outfits',
  'outfit_garments', 'outfit_plans', 'wear_log', 'wear_log_garments', 'collections', 'collection_outfits',
  'packing_lists', 'packing_list_items', 'wishlist', 'blocked_pairs',
  'preferences',
] as const;
type Table = (typeof BACKUP_TABLES)[number];
/** Set with the wipe itself, and cleared once the photo files are gone too. */
const WIPE_PENDING = 'wipe_pending';
/** About files on this phone, so of no use in a backup. */
const DEVICE_ONLY: SqlParam[] = [WIPE_PENDING, PENDING_SHOTS];
/** Tables whose rows are known by something other than an id. */
const NO_ID: readonly Table[] = [
  'outfit_garments', 'outfit_plans', 'wear_log_garments', 'collection_outfits', 'packing_list_items', 'blocked_pairs', 'preferences',
];
/** Tables added after format 1 shipped: a backup from an older schema legitimately lacks them. */
const SINCE: Partial<Record<Table, number>> = {
  collections: 8,
  collection_outfits: 8,
  packing_lists: 13,
  packing_list_items: 13,
  wishlist: 14,
  blocked_pairs: 15,
};
type Row = Record<string, SqlParam>;
type Data = Record<Table, Row[]>;

const PATH_COLUMNS: Partial<Record<Table, string>> = {
  ingestion_records: 'original_path',
  garments: 'image_path',
  outfits: 'image_path',
  image_metadata: 'path',
};
const ASSET_NAME = /^assets\/[0-9]+\.[a-z0-9]{1,5}$/;
const MISSING_NAME = /^missing\/[0-9]+$/;

export interface BackupFiles {
  /** Resolves null when the file does not exist. */
  readFile(path: string): Promise<Uint8Array | null>;
  writeFile(path: string, data: Uint8Array): Promise<void>;
  makeDir(path: string): Promise<void>;
  deleteDir(path: string): Promise<void>;
  deleteFile(path: string): Promise<void>;
}

export interface Manifest {
  app: 'wardrobe-os';
  format: number;
  appVersion: string;
  exportedAt: string;
  schemaVersion: number;
  counts: Record<string, number>;
  assets: { name: string; size: number }[];
  /** Photos that were already missing from the device when the backup was made. */
  missingAssets: number;
}

export async function createBackup(
  db: SQLiteDB,
  files: BackupFiles,
  out: ByteWriter,
  info: { appVersion: string; exportedAt: string },
): Promise<Manifest> {
  const data = {} as Data;
  for (const t of BACKUP_TABLES) data[t] = await db.getAllAsync<Row>(`SELECT * FROM ${t}`);
  data.preferences = data.preferences.filter((row) => !DEVICE_ONLY.includes(row.key!));

  const zip = new ZipWriter(out);
  const names = new Map<string, string>();
  const assets: Manifest['assets'] = [];
  let missing = 0;
  for (const t of BACKUP_TABLES) {
    const col = PATH_COLUMNS[t];
    if (!col) continue;
    for (const row of data[t]) {
      const path = row[col];
      if (typeof path !== 'string') continue;
      let name = names.get(path);
      if (!name) {
        const bytes = await files.readFile(path);
        if (bytes) {
          const ext = /\.([a-z0-9]{1,5})$/i.exec(path)?.[1]?.toLowerCase() ?? 'jpg';
          name = `assets/${assets.length + 1}.${ext}`;
          await zip.add(name, bytes);
          assets.push({ name, size: bytes.length });
        } else {
          name = `missing/${++missing}`;
        }
        names.set(path, name);
      }
      row[col] = name;
    }
  }
  const manifest: Manifest = {
    app: 'wardrobe-os',
    format: BACKUP_FORMAT,
    appVersion: info.appVersion,
    exportedAt: info.exportedAt,
    schemaVersion: SCHEMA,
    counts: Object.fromEntries(BACKUP_TABLES.map((t) => [t, data[t].length])),
    assets,
    missingAssets: missing,
  };
  const encode = (v: unknown) => new TextEncoder().encode(JSON.stringify(v));
  await zip.add('data.json', encode(data));
  await zip.add('manifest.json', encode(manifest));
  await zip.finish();
  return manifest;
}

export interface Inspected {
  manifest: Manifest;
  data: Data;
  entries: Map<string, ZipEntry>;
}

async function readJson(r: ByteReader, entries: Map<string, ZipEntry>, name: string): Promise<unknown> {
  const e = entries.get(name);
  if (!e) throw new Error(`Not a thwear backup: ${name} is missing.`);
  const text = new TextDecoder().decode(await readZipEntry(r, e));
  try {
    return JSON.parse(text);
  } catch {
    throw new Error(`Backup is corrupt: ${name} cannot be read.`);
  }
}

/** Validate everything (structure, version, every row and every photo) without changing anything. */
export async function inspectBackup(r: ByteReader): Promise<Inspected> {
  const entries = await readZipEntries(r);
  const manifest = (await readJson(r, entries, 'manifest.json')) as Manifest;
  if (manifest?.app !== 'wardrobe-os' || !Array.isArray(manifest.assets)) throw new Error('Not a thwear backup.');
  if (manifest.format !== BACKUP_FORMAT) {
    throw new Error(`Backup format ${manifest.format} is not supported by this version (expects ${BACKUP_FORMAT}).`);
  }
  // It is stored as the date of the last backup, after the swap, when nothing may fail any more.
  if (typeof manifest.exportedAt !== 'string' || Number.isNaN(Date.parse(manifest.exportedAt))) {
    throw new Error('Backup is corrupt: its date cannot be read.');
  }
  if (!(manifest.schemaVersion <= SCHEMA)) {
    throw new Error('This backup was made by a newer version of thwear. Update the app, then restore.');
  }
  const data = (await readJson(r, entries, 'data.json')) as Data;
  const listed = new Set(manifest.assets.map((a) => a.name));
  for (const t of BACKUP_TABLES) {
    if (data && manifest.schemaVersion < (SINCE[t] ?? 0) && data[t] === undefined) {
      data[t] = [];
      continue;
    }
    const rows = data?.[t];
    if (!Array.isArray(rows) || rows.length !== manifest.counts?.[t]) throw new Error(`Backup is corrupt: ${t} is incomplete.`);
    const col = PATH_COLUMNS[t];
    for (const row of rows) {
      const scalar = (v: unknown) => v === null || typeof v === 'string' || typeof v === 'number';
      if (!row || typeof row !== 'object' || !Object.values(row).every(scalar)) throw new Error(`Backup is corrupt: bad record in ${t}.`);
      // SQLite would accept an empty id, and nothing could open or delete that record again.
      if (!NO_ID.includes(t) && (typeof row.id !== 'string' || !row.id)) throw new Error(`Backup is corrupt: a record in ${t} has no id.`);
      const path = col ? row[col] : null;
      if (path != null && !(typeof path === 'string' && (listed.has(path) || MISSING_NAME.test(path)))) {
        throw new Error(`Backup is corrupt: ${t} refers to an unknown photo.`);
      }
    }
  }
  for (const a of manifest.assets) {
    const e = entries.get(a.name);
    // The name check also stops a crafted archive writing outside the restore folder.
    if (!ASSET_NAME.test(a.name) || !e || e.size !== a.size) throw new Error(`Backup is corrupt: photo ${a.name} is missing.`);
    await readZipEntry(r, e);
  }
  return { manifest, data, entries };
}

async function referencedPaths(db: SQLiteDB): Promise<string[]> {
  const rows = await db.getAllAsync<{ p: string }>(
    `SELECT image_path AS p FROM garments WHERE image_path IS NOT NULL
     UNION SELECT image_path FROM outfits WHERE image_path IS NOT NULL
     UNION SELECT original_path FROM ingestion_records
     UNION SELECT path FROM image_metadata`,
  );
  return rows.map((x) => x.p);
}

/** Delete every user record. Call inside a transaction. */
export async function clearUserData(db: SQLiteDB): Promise<void> {
  for (const t of [...BACKUP_TABLES].reverse()) await db.execAsync(`DELETE FROM ${t}`);
}

/** "Delete all data", first half: every record, and a note that the files must follow. */
export async function wipeRecords(db: SQLiteDB): Promise<void> {
  await db.withTransactionAsync(async () => {
    await clearUserData(db);
    await db.runAsync("INSERT INTO preferences (key, value) VALUES (?, 'true')", [WIPE_PENDING]);
  });
}

/** Second half: the files. Called again at every start until it has worked, in case the app was closed in between. */
export async function finishWipe(db: SQLiteDB, images: { deleteAll(): Promise<void> }): Promise<void> {
  if (!(await db.getFirstAsync('SELECT 1 AS x FROM preferences WHERE key = ?', [WIPE_PENDING]))) return;
  // After a failed attempt the user may have added clothes: those photos stay, and the clean-up at start takes the old ones.
  if ((await referencedPaths(db)).length === 0 && (await pendingShots(db)).length === 0) await images.deleteAll();
  try {
    // Deleted text stays readable in the database file until the file is rewritten.
    await db.execAsync('VACUUM');
    await db.execAsync('PRAGMA wal_checkpoint(TRUNCATE)');
  } catch (e) {
    console.warn('Could not rewrite the database file; trying again on the next start', e);
    return;
  }
  await db.runAsync('DELETE FROM preferences WHERE key = ?', [WIPE_PENDING]);
}

/**
 * ADDS what the backup has and this device does not. Records already here are never changed: the
 * device wins every conflict (same id, same photo, same planned or worn day, same preference).
 * Returns how many records of each kind were added.
 */
export async function mergeBackup(
  db: SQLiteDB,
  files: BackupFiles,
  r: ByteReader,
  root: string,
  stamp: string,
): Promise<{ garments: number; outfits: number; photos: number; wears: number; packingLists: number }> {
  const { manifest, data, entries } = await inspectBackup(r);
  const dir = `${root}restored-${stamp}/`;
  const resolve = (name: string) => dir + name.replace('/', '-');
  const added = { garments: 0, outfits: 0, photos: 0, wears: 0, packingLists: 0 };
  try {
    await files.makeDir(dir);
    for (const a of manifest.assets) await files.writeFile(resolve(a.name), await readZipEntry(r, entries.get(a.name)!));
    await db.withTransactionAsync(async () => {
      const columns = new Map<Table, string[]>();
      for (const t of BACKUP_TABLES) columns.set(t, (await db.getAllAsync<{ name: string }>(`PRAGMA table_info(${t})`)).map((c) => c.name));
      const has = async (t: Table, column: string, value: SqlParam) =>
        !!(await db.getFirstAsync(`SELECT 1 AS x FROM ${t} WHERE ${column} = ? LIMIT 1`, [value]));
      const insert = async (t: Table, row: Row) => {
        const used = columns.get(t)!.filter((c) => c in row);
        const pathColumn = PATH_COLUMNS[t];
        const values = used.map((c) => (c === pathColumn && typeof row[c] === 'string' ? resolve(row[c] as string) : row[c]!));
        await db.runAsync(`INSERT OR IGNORE INTO ${t} (${used.join(', ')}) VALUES (${used.map(() => '?').join(', ')})`, values);
      };

      // The same photo imported on both sides has two ids: point at the one already here.
      const photoIds = new Map<SqlParam, SqlParam>();
      const newPhotos = new Set<SqlParam>();
      for (const row of data.ingestion_records) {
        const same = await db.getFirstAsync<{ id: string }>('SELECT id FROM ingestion_records WHERE id = ? OR content_hash = ?', [row.id!, row.content_hash!]);
        if (same) photoIds.set(row.id!, same.id);
        else {
          await insert('ingestion_records', row);
          newPhotos.add(row.id!);
          added.photos++;
        }
      }
      const newGarments = new Set<SqlParam>();
      for (const row of data.garments) {
        if (await has('garments', 'id', row.id!)) continue;
        const ingestion = row.ingestion_id == null ? null : (photoIds.get(row.ingestion_id) ?? row.ingestion_id);
        await insert('garments', { ...row, ingestion_id: ingestion });
        newGarments.add(row.id!);
        added.garments++;
      }
      for (const row of data.garment_attributes) if (newGarments.has(row.garment_id!)) await insert('garment_attributes', row);
      for (const row of data.image_metadata) {
        if (newGarments.has(row.owner_id!) || newPhotos.has(row.owner_id!)) await insert('image_metadata', row);
      }
      const newOutfits = new Set<SqlParam>();
      for (const row of data.outfits) {
        if (await has('outfits', 'id', row.id!)) continue;
        await insert('outfits', row);
        newOutfits.add(row.id!);
        added.outfits++;
      }
      for (const row of data.outfit_garments) {
        if (newOutfits.has(row.outfit_id!) && (await has('garments', 'id', row.garment_id!))) await insert('outfit_garments', row);
      }
      const collectionIds = new Map<SqlParam, SqlParam>();
      for (const row of data.collections) {
        const same = await db.getFirstAsync<{ id: string }>('SELECT id FROM collections WHERE id = ? OR name = ?', [row.id!, row.name!]);
        if (same) collectionIds.set(row.id!, same.id);
        else await insert('collections', row);
      }
      for (const row of data.collection_outfits) {
        if (!newOutfits.has(row.outfit_id!)) continue;
        await insert('collection_outfits', { ...row, collection_id: collectionIds.get(row.collection_id!) ?? row.collection_id! });
      }
      for (const row of data.outfit_plans) if (await has('outfits', 'id', row.outfit_id!)) await insert('outfit_plans', row);
      const newWears = new Set<SqlParam>();
      for (const row of data.wear_log) {
        if ((await has('wear_log', 'id', row.id!)) || (await has('wear_log', 'date', row.date!))) continue;
        const known = row.outfit_id != null && (await has('outfits', 'id', row.outfit_id));
        await insert('wear_log', { ...row, outfit_id: known ? row.outfit_id! : null });
        newWears.add(row.id!);
        added.wears++;
      }
      for (const row of data.wear_log_garments) {
        if (newWears.has(row.wear_id!) && (await has('garments', 'id', row.garment_id!))) await insert('wear_log_garments', row);
      }
      // A list that is already here keeps this device's version, ticks included.
      const newPackingLists = new Set<SqlParam>();
      for (const row of data.packing_lists) {
        if (await has('packing_lists', 'id', row.id!)) continue;
        await insert('packing_lists', row);
        newPackingLists.add(row.id!);
        added.packingLists++;
      }
      for (const row of data.packing_list_items) {
        if (newPackingLists.has(row.list_id!) && (await has('garments', 'id', row.garment_id!))) await insert('packing_list_items', row);
      }
      for (const row of data.wishlist) await insert('wishlist', row);
      // Only pairs with a new garment: a pair this device allowed again must stay allowed.
      for (const row of data.blocked_pairs) {
        if (!newGarments.has(row.garment_a!) && !newGarments.has(row.garment_b!)) continue;
        if ((await has('garments', 'id', row.garment_a!)) && (await has('garments', 'id', row.garment_b!))) await insert('blocked_pairs', row);
      }
      for (const row of data.preferences) await insert('preferences', row);
    });
  } catch (e) {
    await files.deleteDir(dir);
    throw e;
  }
  // Photos belonging to records we skipped are not needed.
  const kept = new Set(await referencedPaths(db));
  for (const a of manifest.assets) if (!kept.has(resolve(a.name))) await files.deleteFile(resolve(a.name));
  return added;
}

/**
 * REPLACES all current data. Photos are first written to a new folder; the database is then swapped in
 * one transaction. Any failure rolls back and removes that folder, leaving the wardrobe as it was.
 * Old photos are deleted only after the swap has committed.
 */
export async function restoreBackup(db: SQLiteDB, files: BackupFiles, r: ByteReader, root: string, stamp: string): Promise<Manifest> {
  const { manifest, data, entries } = await inspectBackup(r);
  const dir = `${root}restored-${stamp}/`;
  const resolve = (name: string) => dir + name.replace('/', '-');
  const oldPaths = await referencedPaths(db);
  try {
    await files.makeDir(dir);
    for (const a of manifest.assets) await files.writeFile(resolve(a.name), await readZipEntry(r, entries.get(a.name)!));
    await db.withTransactionAsync(async () => {
      await clearUserData(db);
      for (const t of BACKUP_TABLES) {
        // Only real columns are inserted: names from the file never reach the SQL unchecked.
        const columns = (await db.getAllAsync<{ name: string }>(`PRAGMA table_info(${t})`)).map((c) => c.name);
        const pathColumn = PATH_COLUMNS[t];
        for (const row of data[t]) {
          const used = columns.filter((c) => c in row);
          const values = used.map((c) => (c === pathColumn && typeof row[c] === 'string' ? resolve(row[c] as string) : row[c]!));
          await db.runAsync(`INSERT INTO ${t} (${used.join(', ')}) VALUES (${used.map(() => '?').join(', ')})`, values);
        }
      }
    });
  } catch (e) {
    await files.deleteDir(dir);
    throw e;
  }
  for (const p of oldPaths) if (!p.startsWith(dir)) await files.deleteFile(p);
  return manifest;
}
