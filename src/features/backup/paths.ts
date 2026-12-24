import type { SQLiteDB } from '../../db/port';

/** Restore folders no record points into: left behind when a restore was killed part-way. */
export async function unusedRestoreDirs(db: SQLiteDB, root: string, names: string[]): Promise<string[]> {
  const unused: string[] = [];
  for (const name of names.filter((n) => /^restored-[0-9]+(-[a-z0-9]+)?\/?$/.test(n))) {
    const dir = `${root}${name.replace(/\/$/, '')}/`;
    const row = await db.getFirstAsync<{ n: number }>(
      `SELECT (SELECT COUNT(*) FROM garments WHERE substr(image_path, 1, ?) = ?)
            + (SELECT COUNT(*) FROM ingestion_records WHERE substr(original_path, 1, ?) = ?)
            + (SELECT COUNT(*) FROM image_metadata WHERE substr(path, 1, ?) = ?)
            + (SELECT COUNT(*) FROM outfits WHERE substr(image_path, 1, ?) = ?) AS n`,
      [dir.length, dir, dir.length, dir, dir.length, dir, dir.length, dir],
    );
    if (!row?.n) unused.push(dir);
  }
  return unused;
}

/**
 * Photo paths are stored absolute. If the app's documents folder moves (OS update, device migration),
 * re-point everything under ".../wardrobe/" at the current root. Idempotent.
 */
export async function rebaseImagePaths(db: SQLiteDB, root: string): Promise<void> {
  const columns = [['garments', 'image_path'], ['ingestion_records', 'original_path'], ['image_metadata', 'path'], ['outfits', 'image_path']] as const;
  await db.withTransactionAsync(async () => {
    for (const [table, col] of columns) {
      await db.runAsync(
        `UPDATE ${table} SET ${col} = ? || substr(${col}, instr(${col}, '/wardrobe/') + 10)
          WHERE instr(${col}, '/wardrobe/') > 0 AND substr(${col}, 1, ?) <> ?`,
        [root, root.length, root],
      );
    }
  });
}
