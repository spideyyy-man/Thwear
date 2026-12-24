/**
 * Writing a CSV to a folder the user chooses. Offline: the file is built in app cache, then copied
 * to the picked folder through the same handle API the backup uses. Nothing is uploaded.
 */
import { Directory, File, Paths } from 'expo-file-system';
import type { SQLiteDB } from '../../db/port';
import { copyFileInChunks } from '../../services/files';
import { ExportRepository } from './repository';
import { garmentsCsv, wearsCsv } from './export';

export type ExportKind = 'garments' | 'wears';

const stamp = (now: Date) => now.toISOString().slice(0, 19).replace(/[:T]/g, '-');

/**
 * Build the chosen export and save it as `wardrobe-<kind>-<timestamp>.csv`.
 * Returns null when the user backs out of the folder picker; rows is 0 (and no file is written)
 * when there is nothing to export yet.
 */
export async function exportCsv(
  db: SQLiteDB,
  kind: ExportKind,
  now: Date = new Date(),
): Promise<{ name: string; rows: number } | null> {
  const repo = new ExportRepository(db);
  const garments = kind === 'garments' ? await repo.garments() : null;
  const wears = kind === 'wears' ? await repo.wears() : null;
  const rows = garments?.length ?? wears?.length ?? 0;
  if (rows === 0) return { name: '', rows: 0 };
  const csv = garments ? garmentsCsv(garments) : wearsCsv(wears ?? []);

  let folder: Directory;
  try {
    folder = await Directory.pickDirectoryAsync();
  } catch (e) {
    if (/cancel/i.test(String(e))) return null;
    throw e;
  }

  const name = `wardrobe-${kind}-${stamp(now)}.csv`;
  const temp = new File(Paths.cache, name);
  temp.create({ overwrite: true });
  try {
    // A UTF-8 BOM makes Excel show accented names and notes correctly instead of mojibake.
    temp.write(`\uFEFF${csv}`);
    const target = folder.createFile(name, 'text/csv');
    try {
      copyFileInChunks(temp, target);
    } catch (e) {
      target.delete(); // a truncated file must not pass for a complete export
      throw e;
    }
    return { name, rows };
  } finally {
    if (temp.exists) temp.delete();
  }
}
