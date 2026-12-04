/* Test-only adapter: implements the SQLiteDB port on top of Node 22's built-in node:sqlite.
   Lets the real schema + repositories run off-device for genuine verification. */
import { DatabaseSync } from 'node:sqlite';
import type { SQLiteDB, SqlParam, SQLiteRunResult } from '../src/db/port';
import { serialQueue } from '../src/db/serialize';

export class NodeSqliteDB implements SQLiteDB {
  private db: DatabaseSync;
  private readonly queue = serialQueue();
  /** Defaults to an in-memory DB; pass a file path to exercise real cross-connection persistence. */
  constructor(path = ':memory:') {
    this.db = new DatabaseSync(path);
    this.db.exec('PRAGMA foreign_keys = ON');
  }
  /** Close the underlying connection (used to simulate an app restart against a file-backed DB). */
  close(): void {
    this.db.close();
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
  withTransactionAsync(fn: () => Promise<void>): Promise<void> {
    return this.queue(async () => {
      this.db.exec('BEGIN');
      try {
        await fn();
        this.db.exec('COMMIT');
      } catch (e) {
        this.db.exec('ROLLBACK');
        throw e;
      }
    });
  }
}
