import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';

/** Reserved name for the person supervising the hub. */
export const HUMAN = 'human';

export interface Limits {
  /** Agent messages allowed in a thread before a person has to release it. */
  threadTurns: number;
  /** Messages per rolling hour between two agents, in both directions and across threads. */
  pairPerHour: number;
  /** Background runs per agent per rolling 24 hours. */
  runsPerDay: number;
  /** Reported spend per agent per rolling 24 hours. Only covers CLIs that report cost. */
  usdPerDay: number;
}

export const DEFAULT_LIMITS: Limits = { threadTurns: 12, pairPerHour: 60, runsPerDay: 200, usdPerDay: 10 };

export const LEASE_MS = 60_000;
const MAX_ATTEMPTS = 3;
const HOUR = 3_600_000;
const DAY = 24 * HOUR;

export class HubError extends Error {
  readonly status: number;
  readonly code: string;
  constructor(status: number, code: string, message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

export interface Message {
  id: string;
  thread: string;
  from: string;
  to: string;
  text: string;
  expectsReply: boolean;
  replyTo: string | null;
  createdAt: number;
  status: 'queued' | 'leased' | 'done' | 'failed';
}

export interface AgentInfo {
  name: string;
  kind: string;
  paused: boolean;
  lastSeen: number;
  runsToday: number;
  usdToday: number;
}

export interface ThreadInfo {
  id: string;
  turns: number;
  limit: number;
  closed: boolean;
  updatedAt: number;
  participants: string;
  messages: number;
}

export interface SendInput {
  to: string;
  text: string;
  replyTo?: string | undefined;
  expectsReply?: boolean | undefined;
}

type Row = Record<string, any>;

const hash = (secret: string) => createHash('sha256').update(secret).digest('hex');
const secret = (prefix: string) => `${prefix}_${randomBytes(32).toString('base64url')}`;

const toMessage = (r: Row): Message => ({
  id: r.id,
  thread: r.thread,
  from: r.sender,
  to: r.recipient,
  text: r.text,
  expectsReply: !!r.expects_reply,
  replyTo: r.reply_to,
  createdAt: r.created_at,
  status: r.status,
});

export class Store {
  readonly limits: Limits;
  private readonly db: DatabaseSync;
  private readonly now: () => number;

  constructor(path: string, limits: Partial<Limits> = {}, now: () => number = Date.now) {
    this.limits = { ...DEFAULT_LIMITS, ...limits };
    this.now = now;
    this.db = new DatabaseSync(path);
    this.db.exec(`
      PRAGMA journal_mode = WAL;
      PRAGMA busy_timeout = 5000;
      CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS invites (hash TEXT PRIMARY KEY, expires_at INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS agents (
        name TEXT PRIMARY KEY, kind TEXT NOT NULL, token_hash TEXT UNIQUE,
        paused INTEGER NOT NULL DEFAULT 0, last_seen INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS threads (
        id TEXT PRIMARY KEY, turns INTEGER NOT NULL DEFAULT 0,
        closed INTEGER NOT NULL DEFAULT 0, updated_at INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS messages (
        seq INTEGER PRIMARY KEY AUTOINCREMENT, id TEXT UNIQUE NOT NULL,
        thread TEXT NOT NULL REFERENCES threads(id), sender TEXT NOT NULL, recipient TEXT NOT NULL,
        text TEXT NOT NULL, expects_reply INTEGER NOT NULL, reply_to TEXT, created_at INTEGER NOT NULL,
        status TEXT NOT NULL DEFAULT 'queued', lease_until INTEGER NOT NULL DEFAULT 0,
        attempts INTEGER NOT NULL DEFAULT 0
      );
      CREATE INDEX IF NOT EXISTS messages_inbox ON messages(recipient, status, seq);
      CREATE INDEX IF NOT EXISTS messages_thread ON messages(thread, seq);
      CREATE INDEX IF NOT EXISTS messages_pair ON messages(sender, recipient, created_at);
      CREATE TABLE IF NOT EXISTS runs (
        id INTEGER PRIMARY KEY, agent TEXT NOT NULL, message TEXT NOT NULL,
        started_at INTEGER NOT NULL, usd REAL NOT NULL DEFAULT 0
      );
      CREATE INDEX IF NOT EXISTS runs_agent ON runs(agent, started_at);
    `);
  }

  close(): void {
    this.db.close();
  }

  private get(sql: string, ...args: (string | number | null)[]): Row | undefined {
    return this.db.prepare(sql).get(...args) as Row | undefined;
  }
  private all(sql: string, ...args: (string | number | null)[]): Row[] {
    return this.db.prepare(sql).all(...args) as Row[];
  }
  private run(sql: string, ...args: (string | number | null)[]): number {
    return Number(this.db.prepare(sql).run(...args).changes);
  }
  private tx<T>(fn: () => T): T {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const out = fn();
      this.db.exec('COMMIT');
      return out;
    } catch (e) {
      this.db.exec('ROLLBACK');
      throw e;
    }
  }

  // ---- identity ----

  createInvite(): string {
    const code = secret('pi');
    this.run('DELETE FROM invites WHERE expires_at < ?', this.now());
    this.run('INSERT INTO invites VALUES (?, ?)', hash(code), this.now() + DAY);
    return code;
  }

  join(invite: string, name: string, kind: string): string {
    if (!/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,39}$/.test(name) || name.toLowerCase() === HUMAN) {
      throw new HubError(400, 'bad_name', 'Name must be 1-40 letters, digits, - or _, and not "human".');
    }
    return this.tx(() => {
      const existing = this.get('SELECT token_hash FROM agents WHERE name = ? COLLATE NOCASE', name);
      if (existing?.token_hash) throw new HubError(409, 'name_taken', `Agent "${name}" already exists.`);
      if (!this.run('DELETE FROM invites WHERE hash = ? AND expires_at >= ?', hash(invite), this.now())) {
        throw new HubError(401, 'bad_invite', 'Invite is invalid, expired or already used.');
      }
      const token = secret('pt');
      this.run('DELETE FROM agents WHERE name = ? COLLATE NOCASE', name);
      this.run('INSERT INTO agents VALUES (?, ?, ?, 0, ?)', name, kind.slice(0, 40), hash(token), this.now());
      return token;
    });
  }

  authenticate(token: string): string | null {
    const row = this.get('SELECT name FROM agents WHERE token_hash = ?', hash(token));
    if (!row) return null;
    this.run('UPDATE agents SET last_seen = ? WHERE name = ?', this.now(), row.name);
    return row.name;
  }

  removeAgent(name: string): void {
    if (!this.run('UPDATE agents SET token_hash = NULL WHERE name = ? AND token_hash IS NOT NULL', name)) {
      throw new HubError(404, 'unknown_agent', `No agent named "${name}".`);
    }
  }

  // ---- messaging ----

  send(from: string, input: SendInput): Message {
    return this.tx(() => this.insertMessage(from, input));
  }

  private insertMessage(from: string, input: SendInput): Message {
    const now = this.now();
    const fromHuman = from === HUMAN;
    if (!input.text.trim()) throw new HubError(400, 'empty', 'Message text is empty.');
    if (input.to === from) throw new HubError(400, 'self', 'You cannot message yourself.');
    if (!fromHuman && this.isPaused(from)) {
      throw new HubError(403, 'paused', 'A person has paused you. Stop and wait.');
    }
    const target = this.get('SELECT 1 FROM agents WHERE name = ? AND token_hash IS NOT NULL', input.to);
    if (input.to !== HUMAN && !target) throw new HubError(404, 'unknown_agent', `No agent named "${input.to}".`);

    let thread: string;
    if (input.replyTo) {
      const parent = this.get('SELECT * FROM messages WHERE id = ?', input.replyTo);
      // The same answer for "missing" and "not yours", so ids cannot be probed.
      if (!parent || (!fromHuman && parent.sender !== from && parent.recipient !== from)) {
        throw new HubError(404, 'unknown_message', 'No such message in your conversations.');
      }
      thread = parent.thread;
    } else {
      thread = randomUUID();
      this.run('INSERT INTO threads VALUES (?, 0, 0, ?)', thread, now);
    }

    const state = this.get('SELECT * FROM threads WHERE id = ?', thread)!;
    if (state.closed) throw new HubError(403, 'thread_closed', 'A person has stopped this thread.');
    if (!fromHuman) {
      if (state.turns >= this.limits.threadTurns) {
        throw new HubError(429, 'thread_limit', 'This thread reached its turn limit. A person must release it.');
      }
      const pair = this.get(
        `SELECT count(*) AS n FROM messages WHERE created_at > ?
           AND ((sender = ? AND recipient = ?) OR (sender = ? AND recipient = ?))`,
        now - HOUR, from, input.to, input.to, from,
      )!;
      if (input.to !== HUMAN && pair.n >= this.limits.pairPerHour) {
        throw new HubError(429, 'pair_limit', `Too many messages with "${input.to}" this hour. Stop and wait.`);
      }
    }
    // A person taking part is what resets the turn counter.
    this.run(
      'UPDATE threads SET turns = ?, updated_at = ? WHERE id = ?',
      fromHuman ? 0 : state.turns + 1, now, thread,
    );
    const id = randomUUID();
    this.run(
      `INSERT INTO messages (id, thread, sender, recipient, text, expects_reply, reply_to, created_at, status)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      id, thread, from, input.to, input.text, input.expectsReply === false ? 0 : 1, input.replyTo ?? null, now,
      input.to === HUMAN ? 'done' : 'queued',
    );
    return toMessage(this.get('SELECT * FROM messages WHERE id = ?', id)!);
  }

  /**
   * Take the next messages for an agent. With `ack` they are finished at once
   * (an interactive session reading its inbox). Otherwise they are leased, and
   * come back if the bridge holding them dies.
   */
  claim(agent: string, opts: { thread?: string | undefined; ack?: boolean; limit?: number } = {}): Message[] {
    return this.tx(() => {
      const now = this.now();
      this.run(
        `UPDATE messages SET status = 'failed'
          WHERE recipient = ? AND status = 'leased' AND lease_until < ? AND attempts >= ?`,
        agent, now, MAX_ATTEMPTS,
      );
      if (this.isPaused(agent) || (!opts.ack && this.overBudget(agent))) return [];
      const rows = this.all(
        `SELECT m.* FROM messages m JOIN threads t ON t.id = m.thread
          WHERE m.recipient = ? AND t.closed = 0 AND (? IS NULL OR m.thread = ?)
            AND (m.status = 'queued' OR (m.status = 'leased' AND m.lease_until < ?))
          ORDER BY m.seq LIMIT ?`,
        agent, opts.thread ?? null, opts.thread ?? null, now, opts.limit ?? 1,
      );
      for (const r of rows) {
        r.status = opts.ack ? 'done' : 'leased';
        this.run(
          'UPDATE messages SET status = ?, lease_until = ?, attempts = attempts + 1 WHERE id = ?',
          r.status, now + LEASE_MS, r.id,
        );
        if (!opts.ack) {
          this.run('INSERT INTO runs (agent, message, started_at) VALUES (?, ?, ?)', agent, r.id, now);
        }
      }
      return rows.map(toMessage);
    });
  }

  private leased(agent: string, id: string): Row {
    const row = this.get('SELECT * FROM messages WHERE id = ? AND recipient = ?', id, agent);
    if (!row) throw new HubError(404, 'unknown_message', 'No such message.');
    if (row.status !== 'leased') throw new HubError(409, 'not_leased', `Message is ${row.status}.`);
    return row;
  }

  /** Keep a lease alive. `stop` tells the bridge a person wants the run ended. */
  renew(agent: string, id: string): { stop: boolean } {
    const row = this.leased(agent, id);
    this.run('UPDATE messages SET lease_until = ? WHERE id = ?', this.now() + LEASE_MS, id);
    const closed = !!this.get('SELECT closed FROM threads WHERE id = ?', row.thread)!.closed;
    return { stop: closed || this.isPaused(agent) };
  }

  /** Hand a message back unprocessed, without using up an attempt. */
  release(agent: string, id: string): void {
    this.leased(agent, id);
    this.run(`UPDATE messages SET status = 'queued', attempts = attempts - 1 WHERE id = ?`, id);
  }

  /** Finish a message and, atomically, send its answer. */
  complete(
    agent: string,
    id: string,
    result: { reply?: string | undefined; usd?: number | undefined },
  ): { reply: Message | null; blocked: string | null } {
    return this.tx(() => {
      const row = this.leased(agent, id);
      this.run(`UPDATE messages SET status = 'done' WHERE id = ?`, id);
      if (result.usd) {
        this.run(
          'UPDATE runs SET usd = ? WHERE id = (SELECT max(id) FROM runs WHERE agent = ? AND message = ?)',
          result.usd, agent, id,
        );
      }
      // An answer never asks for another answer. This is what ends "thanks!" loops.
      if (!row.expects_reply || !result.reply?.trim()) return { reply: null, blocked: null };
      try {
        const reply = this.insertMessage(agent, {
          to: row.sender, text: result.reply, replyTo: id, expectsReply: false,
        });
        return { reply, blocked: null };
      } catch (e) {
        // The work is finished either way: running it again would only cost more.
        if (e instanceof HubError) return { reply: null, blocked: e.code };
        throw e;
      }
    });
  }

  // ---- supervision ----

  private isPaused(agent: string): boolean {
    return this.pausedAll || !!this.get('SELECT paused FROM agents WHERE name = ?', agent)?.paused;
  }

  get pausedAll(): boolean {
    return this.get(`SELECT value FROM settings WHERE key = 'paused'`)?.value === '1';
  }

  setPaused(name: string | null, paused: boolean): void {
    if (name === null) {
      this.run(`INSERT OR REPLACE INTO settings VALUES ('paused', ?)`, paused ? '1' : '0');
    } else if (!this.run('UPDATE agents SET paused = ? WHERE name = ?', paused ? 1 : 0, name)) {
      throw new HubError(404, 'unknown_agent', `No agent named "${name}".`);
    }
  }

  /** Stop a thread, or open it again with a fresh set of turns. */
  setThreadClosed(id: string, closed: boolean): void {
    const changed = closed
      ? this.run('UPDATE threads SET closed = 1 WHERE id = ?', id)
      : this.run('UPDATE threads SET closed = 0, turns = 0 WHERE id = ?', id);
    if (!changed) throw new HubError(404, 'unknown_thread', 'No such thread.');
  }

  private usage(agent: string): { runs: number; usd: number } {
    const r = this.get(
      'SELECT count(*) AS runs, coalesce(sum(usd), 0) AS usd FROM runs WHERE agent = ? AND started_at > ?',
      agent, this.now() - DAY,
    )!;
    return { runs: r.runs, usd: r.usd };
  }

  private overBudget(agent: string): boolean {
    const u = this.usage(agent);
    return u.runs >= this.limits.runsPerDay || u.usd >= this.limits.usdPerDay;
  }

  agents(): AgentInfo[] {
    return this.all('SELECT * FROM agents WHERE token_hash IS NOT NULL ORDER BY name').map((r) => {
      const u = this.usage(r.name);
      return {
        name: r.name, kind: r.kind, paused: !!r.paused, lastSeen: r.last_seen, runsToday: u.runs, usdToday: u.usd,
      };
    });
  }

  threads(limit = 100): ThreadInfo[] {
    return this.all(
      `SELECT t.*, count(m.seq) AS n,
              (SELECT sender || ' → ' || recipient FROM messages WHERE thread = t.id ORDER BY seq LIMIT 1) AS who
         FROM threads t JOIN messages m ON m.thread = t.id
        GROUP BY t.id ORDER BY t.updated_at DESC LIMIT ?`,
      limit,
    ).map((r) => ({
      id: r.id, turns: r.turns, limit: this.limits.threadTurns, closed: !!r.closed,
      updatedAt: r.updated_at, participants: r.who, messages: r.n,
    }));
  }

  /** The newest 500 messages of a thread, oldest first. */
  threadMessages(id: string): Message[] {
    return this.all('SELECT * FROM messages WHERE thread = ? ORDER BY seq DESC LIMIT 500', id).reverse().map(toMessage);
  }
}
