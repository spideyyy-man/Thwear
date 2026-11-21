/* Test-only adapter: implements the SQLiteDB port on top of Node 22's built-in node:sqlite.
   Lets the real schema + repositories run off-device for genuine verification. */
import { DatabaseSync } from 'node:sqlite';
import type { SQLiteDB, SqlParam, SQLiteRunResult } from '../src/db/port';

export class NodeSqliteDB implements SQLiteDB {
  private db: DatabaseSync;
  constructor() {
    this.db = new DatabaseSync(':memory:');
    this.db.exec('PRAGMA foreign_keys = ON');
  }
  async execAsync(sql: string): Promise<void> {
    this.db.exec(sql);
  }
  async runAsync(sql: string, params: SqlParam[] = []): Promise<SQLiteRunResult> {
    const r = this.db.prepare(sql).run(...params);
    return { lastInsertRowId: Number(r.lastInsertRowid ?? 0), changes: Number(r.changes ?? 0) };
  }
  async getAllAsync<T>(sql: string, params: SqlParam[] = []): Promise<T[]> {
    return this.db.prepare(sql).all(...params) as T[];
  }
  async getFirstAsync<T>(sql: string, params: SqlParam[] = []): Promise<T | null> {
    const row = this.db.prepare(sql).get(...params);
    return (row ?? null) as T | null;
  }
  async withTransactionAsync(fn: () => Promise<void>): Promise<void> {
    this.db.exec('BEGIN');
    try {
      await fn();
      this.db.exec('COMMIT');
    } catch (e) {
      this.db.exec('ROLLBACK');
      throw e;
    }
  }
}
