import { openExpoDatabase } from './expoAdapter';
import { migrate } from './migrations';
import { seedTaxonomy } from '../taxonomy/taxonomy';
import type { SQLiteDB } from './port';

export type { SQLiteDB } from './port';

/** Open the on-device database, apply migrations, and idempotently seed the canonical taxonomy. */
export async function initDatabase(): Promise<SQLiteDB> {
  const db = await openExpoDatabase();
  await migrate(db);
  await seedTaxonomy(db);
  return db;
}
