import { DatabaseSync } from 'node:sqlite';
import type { Store, Tx } from '../storage.js';

/** SQLite transactions serialize processes too. Never perform network I/O inside atomic(). */
export class LocalStore implements Store {
  private db: DatabaseSync;
  private tail: Promise<unknown> = Promise.resolve();
  constructor(path: string) {
    this.db = new DatabaseSync(path);
    this.db.exec('PRAGMA journal_mode=WAL; PRAGMA busy_timeout=5000; CREATE TABLE IF NOT EXISTS kv (key TEXT PRIMARY KEY, value TEXT NOT NULL)');
  }
  atomic<T>(fn: (tx: Tx) => Promise<T>): Promise<T> {
    const result = this.tail.then(async () => {
      this.db.exec('BEGIN IMMEDIATE');
      const tx: Tx = {
        get: async <V>(k: string) => {
          const row = this.db.prepare('SELECT value FROM kv WHERE key=?').get(k);
          return row ? JSON.parse(String(row.value)) as V : undefined;
        },
        put: async (k, v) => { this.db.prepare('INSERT INTO kv VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value=excluded.value').run(k, JSON.stringify(v)); },
        delete: async k => { this.db.prepare('DELETE FROM kv WHERE key=?').run(k); },
        list: async <V>({ prefix, startAfter = '', limit = -1 }: { prefix: string; startAfter?: string; limit?: number }) => new Map(this.db.prepare(
          'SELECT key,value FROM kv WHERE key>=? AND key<? AND key>? ORDER BY key LIMIT ?').all(prefix, prefix + '\uffff', startAfter, limit)
          .map(r => [String(r.key), JSON.parse(String(r.value)) as V])),
      };
      try { const r = await fn(tx); this.db.exec('COMMIT'); return r; }
      catch (e) { this.db.exec('ROLLBACK'); throw e; }
    });
    this.tail = result.catch(() => undefined); return result;
  }
  close(): void { this.db.close(); }
}
