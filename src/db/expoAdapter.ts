import type * as SQLite from 'expo-sqlite';
import type { SQLiteDB, SqlParam, SQLiteRunResult } from './port';
import { serialQueue } from './serialize';

// NOTE: expo-sqlite is imported *lazily* (dynamic import below), never statically.
// A static top-level import evaluates the native module at bundle-load time, so on a
// runtime without the ExpoSQLite native module (e.g. web) it throws an UNCAUGHT error
// before React renders. Deferring the import makes that failure a normal rejected
// promise that DatabaseProvider's try/catch can surface as a friendly error screen.

/** Device adapter: a thin pass-through over expo-sqlite's async API (which already matches the port). */
class ExpoSQLiteAdapter implements SQLiteDB {
  private readonly queue = serialQueue();
  constructor(private readonly db: SQLite.SQLiteDatabase) {}
  execAsync(sql: string): Promise<void> {
    return this.db.execAsync(sql);
  }
  async runAsync(sql: string, params: SqlParam[] = []): Promise<SQLiteRunResult> {
    const r = await this.db.runAsync(sql, ...params);
    return { lastInsertRowId: r.lastInsertRowId, changes: r.changes };
  }
  getAllAsync<T>(sql: string, params: SqlParam[] = []): Promise<T[]> {
    return this.db.getAllAsync<T>(sql, ...params);
  }
  async getFirstAsync<T>(sql: string, params: SqlParam[] = []): Promise<T | null> {
    const row = await this.db.getFirstAsync<T>(sql, ...params);
    return row ?? null;
  }
  withTransactionAsync(fn: () => Promise<void>): Promise<void> {
    return this.queue(() => this.db.withTransactionAsync(fn));
  }
}

export async function openExpoDatabase(name = 'wardrobe.db'): Promise<SQLiteDB> {
  let sqlite: typeof SQLite;
  try {
    sqlite = await import('expo-sqlite');
  } catch {
    throw new Error(
      'SQLite is unavailable in this runtime. Wardrobe OS stores data in a native SQLite database — open it on an Android device or emulator (Expo Go or a dev build), not in a web browser.',
    );
  }
  if (typeof sqlite.openDatabaseAsync !== 'function') {
    throw new Error(
      'The ExpoSQLite native module was not found. Run Wardrobe OS on an Android device or emulator rather than the web preview.',
    );
  }
  const db = await sqlite.openDatabaseAsync(name);
  const adapter = new ExpoSQLiteAdapter(db);
  await adapter.execAsync('PRAGMA journal_mode = WAL;');
  await adapter.execAsync('PRAGMA foreign_keys = ON;');
  return adapter;
}
