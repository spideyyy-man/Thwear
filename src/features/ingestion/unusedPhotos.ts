import type { SQLiteDB } from '../../db/port';

/** Every column that stores a photo path. test/checks/photos.check.ts compares this with the schema. */
export const PHOTO_COLUMNS = [
  ['garments', 'image_path'],
  ['ingestion_records', 'original_path'],
  ['image_metadata', 'path'],
  ['outfits', 'image_path'],
] as const;

/** An import, restore or camera save writes its files before their rows, so new files are left alone. */
export const MIN_AGE_MS = 24 * 60 * 60 * 1000;

const PHOTO = /\.(jpe?g|png|heic|webp)$/i;
const nameOf = (path: string) => path.slice(path.lastIndexOf('/') + 1);

export interface PhotoRecords {
  /** Every stored path, wherever the photo folder was at the time. */
  paths: string[];
  /** Garments plus imported photos. */
  owners: number;
}

/**
 * The photo files no record names. Matched by file name, so a path stored under another root still
 * protects its file. Finds nothing when the database looks empty or belongs to another set of files:
 * keeping a stray file is cheap, and deleting a photo cannot be undone.
 */
export function unusedPhotos(files: string[], records: PhotoRecords): string[] {
  const used = new Set(records.paths.map(nameOf));
  if (records.owners === 0 || !files.some((f) => used.has(nameOf(f)))) return [];
  return files.filter((f) => PHOTO.test(f) && !used.has(nameOf(f)));
}

/** False for an unknown date and for one in the future (the clock was changed). */
export const isSettled = (modified: number | null, now: number) => !!modified && now - modified >= MIN_AGE_MS;

export async function photoRecords(db: SQLiteDB): Promise<PhotoRecords> {
  const paths: string[] = [];
  for (const [table, column] of PHOTO_COLUMNS) {
    const rows = await db.getAllAsync<{ p: string }>(`SELECT ${column} AS p FROM ${table} WHERE ${column} IS NOT NULL`);
    for (const row of rows) paths.push(row.p);
  }
  const row = await db.getFirstAsync<{ n: number }>(
    'SELECT (SELECT COUNT(*) FROM garments) + (SELECT COUNT(*) FROM ingestion_records) AS n',
  );
  return { paths, owners: row?.n ?? 0 };
}

export interface PhotoFiles {
  root: string;
  originalsDir: string;
  list(dir?: string): Promise<string[]>;
  modifiedAt(path: string): Promise<number | null>;
  deleteFile(path: string): Promise<void>;
}

/** Deletes settled photos no record names, and returns their paths. Any failed read stops it before the first delete. */
export async function removeUnusedPhotos(db: SQLiteDB, files: PhotoFiles, now: number): Promise<string[]> {
  const restored = (await files.list()).filter((n) => /^restored-[0-9]+(-[a-z0-9]+)?\/?$/.test(n));
  const dirs = [files.originalsDir, ...restored.map((n) => `${files.root}${n.replace(/\/$/, '')}/`)];
  const stored: string[] = [];
  for (const dir of dirs) for (const name of await files.list(dir)) stored.push(dir + name);
  if (stored.length === 0) return [];

  const doomed: string[] = [];
  for (const path of unusedPhotos(stored, await photoRecords(db))) {
    if (isSettled(await files.modifiedAt(path), now)) doomed.push(path);
  }
  for (const path of doomed) await files.deleteFile(path);
  return doomed;
}
