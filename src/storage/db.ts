import { DatabaseSync, type SQLInputValue, type StatementSync } from 'node:sqlite';

export type Now = () => number;

/** The one place that talks to `node:sqlite`, which Node still calls experimental. */
export class Db {
  readonly raw: DatabaseSync;
  readonly now: Now;
  private readonly statements = new Map<string, StatementSync>();
  private inTransaction = false;

  constructor(path: string, now: Now) {
    this.now = now;
    this.raw = new DatabaseSync(path);
    this.raw.exec('PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 5000;');
  }

  /** `T` describes the columns. Rows were written by this program, so they are not checked again. */
  get<T>(sql: string, ...args: SQLInputValue[]): T | undefined {
    return this.prepare(sql).get(...args) as T | undefined;
  }
  all<T>(sql: string, ...args: SQLInputValue[]): T[] {
    return this.prepare(sql).all(...args) as T[];
  }
  /** Returns how many rows changed. */
  run(sql: string, ...args: SQLInputValue[]): number {
    return Number(this.prepare(sql).run(...args).changes);
  }
  /** All or nothing. Inside another transaction it simply joins it. */
  transaction<T>(fn: () => T): T {
    if (this.inTransaction) return fn();
    this.raw.exec('BEGIN IMMEDIATE');
    this.inTransaction = true;
    try {
      const out = fn();
      this.raw.exec('COMMIT');
      return out;
    } catch (e) {
      this.raw.exec('ROLLBACK');
      throw e;
    } finally {
      this.inTransaction = false;
    }
  }
  close(): void {
    this.raw.close();
  }

  private prepare(sql: string): StatementSync {
    const known = this.statements.get(sql);
    if (known) return known;
    const made = this.raw.prepare(sql);
    this.statements.set(sql, made);
    return made;
  }
}
