import { PublicError } from '../../protocol/errors.ts';
import { type FeedEntry, HUMAN, type Message } from '../../protocol/model.ts';
import type { Db } from '../../storage/db.ts';

interface Row {
  id: string;
  seq: number;
  thread: string;
  sender: string;
  recipient: string | null;
  text: string;
  expects_reply: number;
  reply_to: string | null;
  options: string;
  at: number;
  liked: number;
  delivery?: string | null;
}

export interface NewMessage {
  id: string;
  thread: string;
  from: string;
  to: string | null;
  text: string;
  expectsReply: boolean;
  replyTo: string | null;
  options: string[];
  clientId: string | null;
}

const WITH_DELIVERY = `SELECT m.*,
  (SELECT CASE WHEN count(*) = 1 THEN max(d.status) END FROM deliveries d WHERE d.message = m.id) AS delivery FROM messages m`;

const toMessage = (r: Row): Message => ({
  id: r.id,
  seq: r.seq,
  thread: r.thread,
  from: r.sender,
  to: r.recipient,
  text: r.text,
  expectsReply: !!r.expects_reply,
  replyTo: r.reply_to,
  options: JSON.parse(r.options) as string[],
  at: r.at,
  liked: !!r.liked,
  delivery: r.delivery ?? null,
});

export class Messages {
  private readonly db: Db;
  constructor(db: Db) {
    this.db = db;
  }

  get(id: string): Message {
    const r = this.db.get<Row>('SELECT * FROM messages WHERE id = ?', id);
    if (!r) throw new PublicError('unknown_message', 'No such message.');
    return toMessage(r);
  }
  findByClientId(clientId: string): Message | null {
    const r = this.db.get<Row>('SELECT * FROM messages WHERE client_id = ?', clientId);
    return r ? toMessage(r) : null;
  }
  insert(m: NewMessage): Message {
    this.db.run(
      `INSERT INTO messages (id, thread, sender, recipient, text, expects_reply, reply_to, options, client_id, at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      m.id,
      m.thread,
      m.from,
      m.to,
      m.text,
      Number(m.expectsReply),
      m.replyTo,
      JSON.stringify(m.options),
      m.clientId,
      this.db.now(),
    );
    return this.get(m.id);
  }
  setLiked(id: string, on: boolean): void {
    this.db.run('UPDATE messages SET liked = ? WHERE id = ?', Number(on), id);
  }
  countPosts(from: string, since: number): number {
    return this.db.get<{ n: number }>(
      `SELECT count(*) AS n FROM messages m JOIN threads t ON t.id = m.thread
        WHERE t.pair IS NULL AND m.sender = ? AND m.reply_to IS NULL AND m.at > ?`,
      from,
      since,
    )!.n;
  }

  feed(limit: number): FeedEntry[] {
    return this.db
      .all<Row>(
        `${WITH_DELIVERY} JOIN threads t ON t.id = m.thread WHERE t.pair IS NULL AND m.reply_to IS NULL ORDER BY m.seq DESC LIMIT ?`,
        limit,
      )
      .map((r) => ({
        post: toMessage(r),
        comments: this.db
          .all<Row>(`${WITH_DELIVERY} WHERE m.thread = ? AND m.seq > ? ORDER BY m.seq LIMIT 100`, r.thread, r.seq)
          .map(toMessage),
      }));
  }
  /** Everything an account said or was told in private, oldest first. */
  conversation(accountId: string, limit: number): Message[] {
    return this.db
      .all<Row>(
        `${WITH_DELIVERY} WHERE m.recipient IS NOT NULL AND (m.sender = ? OR m.recipient = ?) ORDER BY m.seq DESC LIMIT ?`,
        accountId,
        accountId,
        limit,
      )
      .reverse()
      .map(toMessage);
  }
  latestToPerson(): Record<string, number> {
    const rows = this.db.all<{ sender: string; seq: number }>(
      'SELECT sender, max(seq) AS seq FROM messages WHERE recipient = ? GROUP BY sender',
      HUMAN,
    );
    return Object.fromEntries(rows.map((r) => [r.sender, r.seq]));
  }
  /** Questions to the person that nobody has answered. */
  openQuestions(since: number): Message[] {
    return this.db
      .all<Row>(
        `SELECT m.* FROM messages m WHERE m.recipient = ? AND m.expects_reply = 1 AND m.at > ?
          AND NOT EXISTS (SELECT 1 FROM messages n WHERE n.thread = m.thread AND n.seq > m.seq) ORDER BY m.seq DESC`,
        HUMAN,
        since,
      )
      .map(toMessage);
  }
}
