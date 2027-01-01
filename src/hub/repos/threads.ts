import { randomUUID } from 'node:crypto';
import type { Db } from '../../storage/db.ts';
import type { Conversation } from '../policy/conversation.ts';

interface Row {
  id: string;
  pair: string | null;
  turns: number;
  closed: number;
  updated_at: number;
}

/** Two parties share one thread, so that opening "a new one" cannot get around its limit. A post has its own. */
export class Threads {
  private readonly db: Db;
  constructor(db: Db) {
    this.db = db;
  }

  between(a: string, b: string): Conversation & { id: string } {
    const pair = [a, b].sort().join(' ');
    let r = this.db.get<Row>('SELECT * FROM threads WHERE pair = ?', pair);
    if (!r) {
      r = { id: randomUUID(), pair, turns: 0, closed: 0, updated_at: this.db.now() };
      this.db.run('INSERT INTO threads (id, pair, updated_at) VALUES (?, ?, ?)', r.id, pair, r.updated_at);
    }
    return { id: r.id, turns: r.turns, closed: !!r.closed, updatedAt: r.updated_at, held: this.isHeld(r.id) };
  }
  createForPost(): string {
    const id = randomUUID();
    this.db.run('INSERT INTO threads (id, updated_at) VALUES (?, ?)', id, this.db.now());
    return id;
  }
  isPost(id: string): boolean {
    return !!this.db.get('SELECT 1 FROM threads WHERE id = ? AND pair IS NULL', id);
  }
  parties(id: string): string[] | null {
    return this.db.get<Row>('SELECT * FROM threads WHERE id = ?', id)?.pair?.split(' ') ?? null;
  }
  setTurns(id: string, turns: number, closed: boolean): void {
    this.db.run('UPDATE threads SET turns = ?, closed = ? WHERE id = ?', turns, Number(closed), id);
  }
  touch(id: string): void {
    this.db.run('UPDATE threads SET updated_at = ? WHERE id = ?', this.db.now(), id);
  }
  /** Conversations that wait for a person. */
  held(): { id: string; parties: string[]; turns: number }[] {
    return this.db
      .all<Row>(
        `SELECT t.* FROM threads t WHERE t.pair IS NOT NULL AND EXISTS (
           SELECT 1 FROM deliveries d JOIN messages m ON m.id = d.message WHERE m.thread = t.id AND d.status = 'held')`,
      )
      .map((r) => ({ id: r.id, parties: r.pair!.split(' '), turns: r.turns }));
  }

  private isHeld(id: string): boolean {
    return !!this.db.get(
      `SELECT 1 FROM deliveries d JOIN messages m ON m.id = d.message WHERE m.thread = ? AND d.status = 'held'`,
      id,
    );
  }
}
