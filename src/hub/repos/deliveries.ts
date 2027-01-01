import { randomUUID } from 'node:crypto';
import { HUMAN } from '../../protocol/model.ts';
import type { Db } from '../../storage/db.ts';
import { LIMITS } from '../policy/limits.ts';

export type DeliveryStatus = 'queued' | 'held' | 'sending' | 'delivered' | 'answered' | 'failed' | 'expired' | 'stopped';

export interface DeliveryRow {
  id: string;
  message: string;
  account: string;
  status: DeliveryStatus;
  attempts: number;
}

/** One message on its way to one agent. A post that names three agents has three. */
export class Deliveries {
  private readonly db: Db;
  constructor(db: Db) {
    this.db = db;
  }

  add(message: string, account: string, status: 'queued' | 'held'): void {
    this.db.run(
      'INSERT INTO deliveries (id, message, account, status, at) VALUES (?, ?, ?, ?, ?)',
      randomUUID(),
      message,
      account,
      status,
      this.db.now(),
    );
  }
  find(id: string): DeliveryRow | null {
    return this.db.get<DeliveryRow>('SELECT * FROM deliveries WHERE id = ?', id) ?? null;
  }
  isSending(account: string): boolean {
    return !!this.db.get(`SELECT 1 FROM deliveries WHERE account = ? AND status = 'sending'`, account);
  }
  /** The oldest message that waits for an agent. */
  next(account: string, onlyFromPeople: boolean): DeliveryRow | null {
    return (
      this.db.get<DeliveryRow>(
        `SELECT d.* FROM deliveries d JOIN messages m ON m.id = d.message
          WHERE d.account = ? AND d.status = 'queued' AND (? = 0 OR m.sender = ?) ORDER BY m.seq LIMIT 1`,
        account,
        Number(onlyFromPeople),
        HUMAN,
      ) ?? null
    );
  }
  waitsFromAgents(account: string): boolean {
    return !!this.db.get(
      `SELECT 1 FROM deliveries d JOIN messages m ON m.id = d.message WHERE d.account = ? AND d.status = 'queued' AND m.sender != ?`,
      account,
      HUMAN,
    );
  }
  startSending(id: string): void {
    this.db.run(`UPDATE deliveries SET status = 'sending', attempts = attempts + 1 WHERE id = ?`, id);
  }
  /** Moves on only from where it is expected to be. False when it already moved. */
  move(id: string, from: DeliveryStatus, to: DeliveryStatus): boolean {
    return this.db.run('UPDATE deliveries SET status = ? WHERE id = ? AND status = ?', to, id, from) > 0;
  }
  set(id: string, status: DeliveryStatus): void {
    this.db.run('UPDATE deliveries SET status = ? WHERE id = ?', status, id);
  }
  /** Put a message back. Being busy is normal and does not use up an attempt. */
  putBack(id: string, busy: boolean): void {
    if (busy)
      this.db.run(`UPDATE deliveries SET status = 'queued', attempts = attempts - 1 WHERE id = ? AND status = 'sending'`, id);
    else {
      this.db.run(
        `UPDATE deliveries SET status = CASE WHEN attempts >= ? THEN 'failed' ELSE 'queued' END WHERE id = ? AND status = 'sending'`,
        LIMITS.deliveryAttempts,
        id,
      );
    }
  }
  /** After a restart nobody knows what became of these, so they are sent again. */
  requeueUnfinished(): void {
    this.db.run(`UPDATE deliveries SET status = 'queued' WHERE status = 'sending'`);
  }
  releaseThread(thread: string, to: 'queued' | 'stopped'): void {
    this.db.run(
      `UPDATE deliveries SET status = ? WHERE status IN ('held', 'queued') AND message IN (SELECT id FROM messages WHERE thread = ?)`,
      to,
      thread,
    );
  }
  expire(before: number): void {
    this.db.run(`UPDATE deliveries SET status = 'expired' WHERE status IN ('queued', 'held') AND at < ?`, before);
  }
}
