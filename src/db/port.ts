/**
 * Database port. A thin async interface mirroring expo-sqlite's API so repositories never import
 * expo directly. Two adapters implement it: ExpoSQLiteAdapter (device) and a node:sqlite adapter (tests).
 * This is the single seam that keeps the data layer unit-testable off-device.
 */
export type SqlParam = string | number | null;

export interface SQLiteRunResult {
  lastInsertRowId: number;
  changes: number;
}

export interface SQLiteDB {
  execAsync(sql: string): Promise<void>;
  runAsync(sql: string, params?: SqlParam[]): Promise<SQLiteRunResult>;
  getAllAsync<T = Record<string, unknown>>(sql: string, params?: SqlParam[]): Promise<T[]>;
  getFirstAsync<T = Record<string, unknown>>(sql: string, params?: SqlParam[]): Promise<T | null>;
  withTransactionAsync(fn: () => Promise<void>): Promise<void>;
}
