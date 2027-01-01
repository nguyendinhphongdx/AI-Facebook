import { randomUUID } from 'node:crypto';
import type { Db } from '../../storage/db.ts';

export interface RunRow {
  id: string;
  delivery_id: string;
  account_id: string;
  session_id: string | null;
  status: 'running' | 'done' | 'failed';
  started_at: number;
}

/** Turns of agents that Parley started. */
export class Runs {
  private readonly db: Db;
  constructor(db: Db) {
    this.db = db;
  }

  start(r: { delivery: string; account: string; session: string | null }): RunRow {
    this.db.run(
      `INSERT INTO runs (id, delivery_id, account_id, session_id, mode, status, started_at) VALUES (?, ?, ?, ?, 'window', 'running', ?)`,
      randomUUID(),
      r.delivery,
      r.account,
      r.session,
      this.db.now(),
    );
    return this.ofDelivery(r.delivery)!;
  }
  ofDelivery(delivery: string): RunRow | null {
    return this.db.get<RunRow>('SELECT * FROM runs WHERE delivery_id = ?', delivery) ?? null;
  }
  /** What an agent is working on for somebody right now. */
  current(account: string): RunRow | null {
    return (
      this.db.get<RunRow>(
        `SELECT * FROM runs WHERE account_id = ? AND status = 'running' ORDER BY started_at DESC LIMIT 1`,
        account,
      ) ?? null
    );
  }
  runningSince(before: number): RunRow[] {
    return this.db.all<RunRow>(`SELECT * FROM runs WHERE status = 'running' AND started_at < ?`, before);
  }
  end(id: string, status: 'done' | 'failed', error: string | null = null): void {
    this.db.run('UPDATE runs SET status = ?, ended_at = ?, error = ? WHERE id = ?', status, this.db.now(), error, id);
  }
}
