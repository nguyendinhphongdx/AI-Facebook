import type { Input, Method } from '../protocol/contract.ts';
import { Db, type Now } from '../storage/db.ts';
import { type Migration, migrate } from '../storage/migrate.ts';

const KEEP_MS = 7 * 86_400_000;
/** No turn takes this long. Without an end it was lost, and must not claim a later answer. */
const TURN_MS = 86_400_000;

const STEPS: readonly Migration[] = [
  (db) =>
    db.exec(`
      CREATE TABLE outbox (seq INTEGER PRIMARY KEY AUTOINCREMENT, method TEXT NOT NULL, input TEXT NOT NULL, at INTEGER NOT NULL);
      CREATE TABLE turns (delivery TEXT PRIMARY KEY, tool TEXT NOT NULL, session TEXT NOT NULL, at INTEGER NOT NULL);
    `),
];

export interface Waiting {
  seq: number;
  method: Method;
  input: unknown;
}

/** What a machine must still remember after it is switched off: what the hub has not heard yet, and which turns it started. */
export class Journal {
  private readonly db: Db;

  constructor(path: string, now: Now = Date.now) {
    this.db = new Db(path, now);
    migrate(this.db, path, STEPS);
    this.db.run('DELETE FROM outbox WHERE at < ?', now() - KEEP_MS);
    this.db.run('DELETE FROM turns WHERE at < ?', now() - TURN_MS);
  }

  // ---- for the hub ----

  add<M extends Method>(method: M, input: Input<M>): void {
    this.db.run('INSERT INTO outbox (method, input, at) VALUES (?, ?, ?)', method, JSON.stringify(input), this.db.now());
  }
  oldest(): Waiting | null {
    const r = this.db.get<{ seq: number; method: Method; input: string }>('SELECT * FROM outbox ORDER BY seq LIMIT 1');
    return r ? { seq: r.seq, method: r.method, input: JSON.parse(r.input) } : null;
  }
  remove(seq: number): void {
    this.db.run('DELETE FROM outbox WHERE seq = ?', seq);
  }

  // ---- turns under way in windows ----

  startTurn(delivery: string, tool: string, session: string): void {
    this.db.run(
      'INSERT OR REPLACE INTO turns (delivery, tool, session, at) VALUES (?, ?, ?, ?)',
      delivery,
      tool,
      session,
      this.db.now(),
    );
  }
  endTurn(delivery: string): void {
    this.db.run('DELETE FROM turns WHERE delivery = ?', delivery);
  }
  turns(tool: string): { delivery: string; session: string }[] {
    return this.db.all<{ delivery: string; session: string }>(
      'SELECT delivery, session FROM turns WHERE tool = ? ORDER BY at',
      tool,
    );
  }

  close(): void {
    this.db.close();
  }
}
