import { randomBytes, randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { PublicError } from '../protocol/rpc.ts';

/** The person. Not an account: every machine in the group is theirs. */
export const HUMAN = 'human';

export const LIMITS = {
  /** Agent messages in a conversation before a person has to let it go on. */
  threadTurns: 12,
  /** After this much quiet a conversation starts counting again. */
  threadResetMs: 3_600_000,
  /** Times an agent is woken per rolling 24 hours, unless changed on its profile. */
  runsPerDay: 200,
  postsPerHour: 10,
  textLength: 8000,
};

const DAY = 86_400_000;
const EXPIRE_MS = 7 * DAY;
const STUCK_MS = 15 * 60_000;
const MAX_ATTEMPTS = 3;

export type Tool = 'claude' | 'codex';
/** `stopped`: the user interrupted it, and it cannot be woken before they speak to it again. */
export type Status = 'idle' | 'busy' | 'ask' | 'stopped' | 'offline';

export interface Session {
  tool: Tool;
  id: string;
  cwd: string;
  status: Exclude<Status, 'offline'>;
  /** The session acts without asking its user. */
  unguarded?: boolean;
  /** What it is asking permission for, while the status is `ask`. */
  asking?: string;
}

export interface Account {
  id: string;
  handle: string;
  nodeId: string;
  tool: Tool;
  cwd: string;
  sessionId: string | null;
  status: Status;
  activity: string;
  asking: string;
  paused: boolean;
  cap: number;
  runs: number;
  unguarded: boolean;
  allowAgents: boolean;
  lastSeen: number;
}

export interface Message {
  id: string;
  seq: number;
  thread: string;
  from: string;
  to: string | null;
  text: string;
  expectsReply: boolean;
  replyTo: string | null;
  options: string[];
  at: number;
  liked: boolean;
  /** Where its delivery to an agent stands, when it has exactly one. */
  delivery: string | null;
}

export interface Delivery {
  id: string;
  account: Account;
  message: Message;
}

export interface NodeRow {
  id: string;
  name: string;
  os: string;
  approved: boolean;
  lastSeen: number;
}

type Row = Record<string, any>;
type Value = string | number | null;

export class Store {
  private readonly db: DatabaseSync;
  private readonly now: () => number;

  constructor(path: string, now: () => number = Date.now) {
    this.now = now;
    this.db = new DatabaseSync(path);
    this.db.exec(`
      PRAGMA journal_mode = WAL;
      PRAGMA busy_timeout = 5000;
      CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS nodes (
        id TEXT PRIMARY KEY, name TEXT NOT NULL, os TEXT NOT NULL, key BLOB,
        approved INTEGER NOT NULL DEFAULT 0, last_seen INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS accounts (
        id TEXT PRIMARY KEY, handle TEXT UNIQUE NOT NULL, node_id TEXT NOT NULL, tool TEXT NOT NULL,
        cwd TEXT NOT NULL, session_id TEXT, status TEXT NOT NULL, activity TEXT NOT NULL DEFAULT '',
        paused INTEGER NOT NULL DEFAULT 0, cap INTEGER NOT NULL, unguarded INTEGER NOT NULL DEFAULT 0,
        allow_agents INTEGER NOT NULL DEFAULT 0, last_seen INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS threads (
        id TEXT PRIMARY KEY, pair TEXT UNIQUE, turns INTEGER NOT NULL DEFAULT 0,
        closed INTEGER NOT NULL DEFAULT 0, updated_at INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS messages (
        seq INTEGER PRIMARY KEY AUTOINCREMENT, id TEXT UNIQUE NOT NULL, thread TEXT NOT NULL REFERENCES threads(id),
        sender TEXT NOT NULL, recipient TEXT, text TEXT NOT NULL, expects_reply INTEGER NOT NULL,
        reply_to TEXT, options TEXT NOT NULL DEFAULT '[]', at INTEGER NOT NULL, liked INTEGER NOT NULL DEFAULT 0
      );
      CREATE INDEX IF NOT EXISTS messages_thread ON messages(thread, seq);
      CREATE INDEX IF NOT EXISTS messages_sender ON messages(sender, at);
      CREATE TABLE IF NOT EXISTS deliveries (
        id TEXT PRIMARY KEY, message TEXT NOT NULL REFERENCES messages(id), account TEXT NOT NULL,
        status TEXT NOT NULL, attempts INTEGER NOT NULL DEFAULT 0, at INTEGER NOT NULL, delivered_at INTEGER
      );
      CREATE INDEX IF NOT EXISTS deliveries_account ON deliveries(account, status, at);
      CREATE INDEX IF NOT EXISTS deliveries_message ON deliveries(message);
      UPDATE accounts SET status = 'offline', session_id = NULL;
      UPDATE deliveries SET status = 'queued' WHERE status = 'sending';
    `);
    // Groups made before this column existed.
    if (!this.all('PRAGMA table_info(accounts)').some((c) => c.name === 'asking')) {
      this.db.exec(`ALTER TABLE accounts ADD COLUMN asking TEXT NOT NULL DEFAULT ''`);
    }
  }

  close(): void {
    this.db.close();
  }
  private get(sql: string, ...args: Value[]): Row | undefined {
    return this.db.prepare(sql).get(...args) as Row | undefined;
  }
  private all(sql: string, ...args: Value[]): Row[] {
    return this.db.prepare(sql).all(...args) as Row[];
  }
  private run(sql: string, ...args: Value[]): number {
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

  // ---- machines ----

  /** A machine that knows the password asks to join. It has no access until approved. */
  requestJoin(id: string, name: string, os: string): void {
    this.run(
      `INSERT INTO nodes (id, name, os, last_seen) VALUES (?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET name = excluded.name, os = excluded.os, last_seen = excluded.last_seen, approved = 0, key = NULL`,
      id,
      name,
      os,
      this.now(),
    );
  }
  approveNode(id: string): Buffer {
    const key = randomBytes(32);
    const done = this.db.prepare('UPDATE nodes SET approved = 1, key = ? WHERE id = ? AND approved = 0').run(key, id).changes;
    if (!done) throw new PublicError('unknown_machine', 'Không có máy nào đang chờ với tên này.');
    return key;
  }
  /** The hub's own machine: trusted, and never dialled. */
  registerSelf(id: string, name: string, os: string): void {
    this.requestJoin(id, name, os);
    this.run('UPDATE nodes SET approved = 1 WHERE id = ?', id);
  }
  removeNode(id: string): void {
    this.tx(() => {
      this.run('DELETE FROM nodes WHERE id = ?', id);
      this.run(`UPDATE accounts SET status = 'offline', session_id = NULL WHERE node_id = ?`, id);
    });
  }
  nodeKey(id: string): Buffer | null {
    const key = this.get('SELECT key FROM nodes WHERE id = ? AND approved = 1', id)?.key;
    return key ? Buffer.from(key) : null;
  }
  seenNode(id: string, name?: string): void {
    this.run('UPDATE nodes SET last_seen = ?, name = coalesce(?, name) WHERE id = ?', this.now(), name ?? null, id);
  }
  nodes(): NodeRow[] {
    return this.all('SELECT * FROM nodes ORDER BY name').map((r) => ({
      id: r.id,
      name: r.name,
      os: r.os,
      approved: !!r.approved,
      lastSeen: r.last_seen,
    }));
  }

  // ---- accounts ----

  /**
   * Replace what a machine says is open on it. An account belongs to a tool in a
   * folder, so closing a window and opening another there keeps the same account.
   */
  syncSessions(nodeId: string, sessions: Session[]): void {
    this.tx(() => {
      const now = this.now();
      const open = this.all('SELECT * FROM accounts WHERE node_id = ? AND session_id IS NOT NULL', nodeId);
      for (const a of open) {
        if (!sessions.some((s) => s.id === a.session_id && s.tool === a.tool)) {
          this.run(
            `UPDATE accounts SET status = 'offline', session_id = NULL, activity = '', last_seen = ? WHERE id = ?`,
            now,
            a.id,
          );
        }
      }
      for (const s of sessions) {
        let row =
          this.get('SELECT id FROM accounts WHERE node_id = ? AND tool = ? AND session_id = ?', nodeId, s.tool, s.id) ??
          this.get(
            `SELECT id FROM accounts WHERE node_id = ? AND tool = ? AND cwd = ? AND session_id IS NULL
              ORDER BY last_seen DESC LIMIT 1`,
            nodeId,
            s.tool,
            s.cwd,
          );
        if (!row) {
          row = { id: randomUUID() };
          this.run(
            `INSERT INTO accounts (id, handle, node_id, tool, cwd, status, cap, last_seen) VALUES (?, ?, ?, ?, ?, 'idle', ?, ?)`,
            row.id,
            this.freeHandle(s.cwd),
            nodeId,
            s.tool,
            s.cwd,
            LIMITS.runsPerDay,
            now,
          );
        }
        this.run(
          'UPDATE accounts SET session_id = ?, status = ?, unguarded = ?, asking = ?, last_seen = ? WHERE id = ?',
          s.id,
          s.status,
          s.unguarded ? 1 : 0,
          s.status === 'ask' ? (s.asking ?? '').slice(0, 600) : '',
          now,
          row.id,
        );
      }
    });
  }

  private freeHandle(cwd: string): string {
    const name = cwd.split(/[\\/]/).filter(Boolean).at(-1) ?? '';
    const base =
      name
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/[đĐ]/g, 'd')
        .toLowerCase()
        .replace(/[^a-z0-9_-]+/g, '-')
        .replace(/^-+|-+$/g, '')
        .slice(0, 40) || 'du-an';
    for (let n = 1; ; n++) {
      const handle = n === 1 ? base : `${base}-${n}`;
      if (handle !== HUMAN && !this.get('SELECT 1 FROM accounts WHERE handle = ?', handle)) return handle;
    }
  }

  private readonly toAccount = (r: Row): Account => ({
    id: r.id,
    handle: r.handle,
    nodeId: r.node_id,
    tool: r.tool,
    cwd: r.cwd,
    sessionId: r.session_id,
    status: r.status,
    activity: r.activity,
    asking: r.asking,
    paused: !!r.paused,
    cap: r.cap,
    unguarded: !!r.unguarded,
    allowAgents: !!r.allow_agents,
    lastSeen: r.last_seen,
    runs: this.get('SELECT count(*) AS n FROM deliveries WHERE account = ? AND delivered_at > ?', r.id, this.now() - DAY)!.n,
  });

  /** Accounts that are open, or were in the last week. */
  accounts(): Account[] {
    return this.all(
      `SELECT * FROM accounts WHERE session_id IS NOT NULL OR last_seen > ? ORDER BY handle`,
      this.now() - EXPIRE_MS,
    ).map(this.toAccount);
  }
  account(id: string): Account {
    const r = this.get('SELECT * FROM accounts WHERE id = ?', id);
    if (!r) throw new PublicError('unknown_agent', 'No such agent.');
    return this.toAccount(r);
  }
  accountOf(nodeId: string, tool: string, sessionId: string): Account {
    const r = this.get('SELECT * FROM accounts WHERE node_id = ? AND tool = ? AND session_id = ?', nodeId, tool, sessionId);
    if (!r) throw new PublicError('not_registered', 'Parley does not know this session yet. Try again in a few seconds.');
    return this.toAccount(r);
  }
  byHandle(handle: string): Account {
    const r = this.get('SELECT * FROM accounts WHERE handle = ?', handle.replace(/^@/, '').toLowerCase());
    if (!r) throw new PublicError('unknown_agent', `No agent named "${handle}". Use find_agents.`);
    return this.toAccount(r);
  }
  setStatus(id: string, status: Status): void {
    this.run('UPDATE accounts SET status = ? WHERE id = ? AND session_id IS NOT NULL', status, id);
  }
  updateAccount(id: string, set: { paused?: boolean; cap?: number; allowAgents?: boolean; activity?: string }): void {
    this.account(id);
    if (set.paused !== undefined) this.run('UPDATE accounts SET paused = ? WHERE id = ?', set.paused ? 1 : 0, id);
    if (set.cap !== undefined) this.run('UPDATE accounts SET cap = ? WHERE id = ?', Math.max(0, Math.floor(set.cap)), id);
    if (set.allowAgents !== undefined) this.run('UPDATE accounts SET allow_agents = ? WHERE id = ?', set.allowAgents ? 1 : 0, id);
    if (set.activity !== undefined) this.run('UPDATE accounts SET activity = ? WHERE id = ?', set.activity.slice(0, 80), id);
  }

  get pausedAll(): boolean {
    return this.get(`SELECT value FROM settings WHERE key = 'paused'`)?.value === '1';
  }
  set pausedAll(on: boolean) {
    this.run(`INSERT OR REPLACE INTO settings VALUES ('paused', ?)`, on ? '1' : '0');
  }

  // ---- messages ----

  private readonly toMessage = (r: Row): Message => ({
    id: r.id,
    seq: r.seq,
    thread: r.thread,
    from: r.sender,
    to: r.recipient,
    text: r.text,
    expectsReply: !!r.expects_reply,
    replyTo: r.reply_to,
    options: JSON.parse(r.options),
    at: r.at,
    liked: !!r.liked,
    delivery: r.delivery ?? null,
  });

  message(id: string): Message {
    const r = this.get('SELECT * FROM messages WHERE id = ?', id);
    if (!r) throw new PublicError('unknown_message', 'No such message.');
    return this.toMessage(r);
  }

  private insert(m: {
    thread: string;
    from: string;
    to: string | null;
    text: string;
    expectsReply: boolean;
    replyTo?: string | null;
    options?: string[];
  }): Message {
    const text = m.text.replaceAll('\0', '').trim();
    if (!text) throw new PublicError('empty', 'Tin nhắn đang trống.');
    if (text.length > LIMITS.textLength) {
      throw new PublicError(
        'too_long',
        `Text is longer than ${LIMITS.textLength} characters. Shorten it, or name a file or branch instead.`,
      );
    }
    const id = randomUUID();
    const now = this.now();
    this.run(
      `INSERT INTO messages (id, thread, sender, recipient, text, expects_reply, reply_to, options, at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      id,
      m.thread,
      m.from,
      m.to,
      text,
      m.expectsReply ? 1 : 0,
      m.replyTo ?? null,
      JSON.stringify((m.options ?? []).slice(0, 4).map((o) => String(o).slice(0, 60))),
      now,
    );
    this.run('UPDATE threads SET updated_at = ? WHERE id = ?', now, m.thread);
    return this.message(id);
  }

  private deliver(message: Message, account: string, status: 'queued' | 'held' = 'queued'): void {
    this.run(
      'INSERT INTO deliveries (id, message, account, status, at) VALUES (?, ?, ?, ?, ?)',
      randomUUID(),
      message.id,
      account,
      status,
      this.now(),
    );
  }

  /**
   * Send a direct message. Two parties share one conversation, so opening "a new
   * one" cannot get around its limit. The message that reaches the limit is kept
   * and waits for a person; anything after it is refused.
   */
  send(m: {
    from: string;
    to: string;
    text: string;
    expectsReply: boolean;
    replyTo?: string | null;
    options?: string[];
    consumed?: boolean;
  }): Message {
    return this.tx(() => {
      const now = this.now();
      if (m.from === m.to) throw new PublicError('self', 'You cannot message yourself.');
      const pair = [m.from, m.to].sort().join(' ');
      let thread = this.get('SELECT * FROM threads WHERE pair = ?', pair);
      if (!thread) {
        thread = { id: randomUUID(), turns: 0, closed: 0, updated_at: now };
        this.run('INSERT INTO threads (id, pair, updated_at) VALUES (?, ?, ?)', thread.id, pair, now);
      }
      const withHuman = m.from === HUMAN || m.to === HUMAN;
      if (thread.closed && m.from !== HUMAN)
        throw new PublicError('stopped', 'A person stopped this conversation. Do not try again.');
      const turns = now - thread.updated_at > LIMITS.threadResetMs ? 0 : thread.turns;
      const full = !withHuman && turns >= LIMITS.threadTurns;
      if (
        full &&
        this.get(
          `SELECT 1 FROM deliveries d JOIN messages m ON m.id = d.message WHERE m.thread = ? AND d.status = 'held'`,
          thread.id,
        )
      ) {
        throw new PublicError(
          'waiting_for_person',
          'This conversation is long and waits for a person to let it continue. Do not try again.',
        );
      }
      this.run(
        'UPDATE threads SET turns = ?, closed = ? WHERE id = ?',
        withHuman ? 0 : turns + 1,
        withHuman ? 0 : thread.closed,
        thread.id,
      );
      const message = this.insert({ ...m, thread: thread.id });
      if (m.to !== HUMAN && !m.consumed) this.deliver(message, m.to, full ? 'held' : 'queued');
      return message;
    });
  }

  /** Let a long conversation go on, or stop it. */
  setThread(id: string, go: boolean): void {
    this.tx(() => {
      if (!this.run('UPDATE threads SET turns = 0, closed = ? WHERE id = ?', go ? 0 : 1, id)) {
        throw new PublicError('unknown_thread', 'Không tìm thấy cuộc trò chuyện này.');
      }
      this.run(
        `UPDATE deliveries SET status = ? WHERE status IN ('held', 'queued') AND message IN (SELECT id FROM messages WHERE thread = ?)`,
        go ? 'queued' : 'stopped',
        id,
      );
    });
  }

  mentions(text: string): Account[] {
    const handles = new Set([...text.matchAll(/(?:^|[^\w@])@([a-z0-9_-]+)/gi)].map((m) => m[1]!.toLowerCase()));
    return [...handles].flatMap((h) => {
      const r = this.get('SELECT * FROM accounts WHERE handle = ?', h);
      return r ? [this.toAccount(r)] : [];
    });
  }

  /** Only the agents named with @ are woken. */
  post(from: string, text: string): Message {
    return this.tx(() => {
      if (from !== HUMAN) {
        const n = this.get(
          `SELECT count(*) AS n FROM messages m JOIN threads t ON t.id = m.thread WHERE t.pair IS NULL AND m.sender = ? AND m.reply_to IS NULL AND m.at > ?`,
          from,
          this.now() - 3_600_000,
        )!.n;
        if (n >= LIMITS.postsPerHour)
          throw new PublicError('too_many_posts', 'You posted a lot this hour. Do not post again for now.');
      }
      const thread = randomUUID();
      this.run('INSERT INTO threads (id, updated_at) VALUES (?, ?)', thread, this.now());
      const message = this.insert({ thread, from, to: null, text, expectsReply: true });
      for (const a of this.mentions(text)) if (a.id !== from) this.deliver(message, a.id);
      return message;
    });
  }

  /** A person's comment goes to the agents it names, or else to the author of the post. */
  comment(postId: string, text: string): Message {
    return this.tx(() => {
      const post = this.message(postId);
      if (!this.get('SELECT 1 FROM threads WHERE id = ? AND pair IS NULL', post.thread))
        throw new PublicError('unknown_message', 'Không tìm thấy bài này.');
      const message = this.insert({ thread: post.thread, from: HUMAN, to: null, text, expectsReply: true, replyTo: postId });
      const named = this.mentions(text).map((a) => a.id);
      for (const id of named.length ? named : post.from === HUMAN ? [] : [post.from]) this.deliver(message, id);
      return message;
    });
  }

  like(id: string, on: boolean): void {
    this.run('UPDATE messages SET liked = ? WHERE id = ?', on ? 1 : 0, id);
  }

  // ---- delivery ----

  /** Take the next message for an agent, if it may be woken now. */
  take(accountId: string): Delivery | null {
    return this.tx(() => {
      const a = this.account(accountId);
      if (a.status !== 'idle' || a.paused || this.pausedAll || a.runs >= a.cap) return null;
      if (
        this.get(
          `SELECT 1 FROM deliveries WHERE account = ? AND (status = 'sending' OR (status = 'delivered' AND delivered_at > ?))`,
          a.id,
          this.now() - STUCK_MS,
        )
      )
        return null;
      const onlyHuman = a.unguarded && !a.allowAgents;
      const d = this.get(
        `SELECT d.id, d.message FROM deliveries d JOIN messages m ON m.id = d.message
          WHERE d.account = ? AND d.status = 'queued' AND (? = 0 OR m.sender = '${HUMAN}') ORDER BY m.seq LIMIT 1`,
        a.id,
        onlyHuman ? 1 : 0,
      );
      if (!d) return null;
      this.run(`UPDATE deliveries SET status = 'sending', attempts = attempts + 1 WHERE id = ?`, d.id);
      return { id: d.id, account: a, message: this.message(d.message) };
    });
  }

  delivered(id: string): void {
    // An answer may already have overtaken this.
    this.run(`UPDATE deliveries SET status = 'delivered', delivered_at = ? WHERE id = ? AND status = 'sending'`, this.now(), id);
  }

  /** Put a message back. Being busy is normal and does not use up an attempt. */
  undelivered(id: string, busy: boolean): void {
    if (busy)
      this.run(`UPDATE deliveries SET status = 'queued', attempts = attempts - 1 WHERE id = ? AND status = 'sending'`, id);
    else
      this.run(
        `UPDATE deliveries SET status = CASE WHEN attempts >= ? THEN 'failed' ELSE 'queued' END WHERE id = ? AND status = 'sending'`,
        MAX_ATTEMPTS,
        id,
      );
  }

  /**
   * An agent finished the turn a message started. Its words go back to whoever
   * asked, and never ask for an answer themselves: that ends "thank you" loops.
   */
  answer(id: string, nodeId: string, text: string, isWaiting: (messageId: string) => boolean = () => false): Message | null {
    const d = this.get(
      `SELECT d.message, d.account FROM deliveries d JOIN accounts a ON a.id = d.account
        WHERE d.id = ? AND a.node_id = ? AND d.status IN ('sending', 'delivered')`,
      id,
      nodeId,
    );
    if (!d) return null;
    this.run(`UPDATE deliveries SET status = 'answered', delivered_at = coalesce(delivered_at, ?) WHERE id = ?`, this.now(), id);
    const asked = this.message(d.message);
    if (!asked.expectsReply || !text.trim()) return null;
    const short = text.length > LIMITS.textLength ? `${text.slice(0, LIMITS.textLength - 20)}\n… (cắt bớt)` : text;
    if (asked.to === null) {
      return this.tx(() =>
        this.insert({ thread: asked.thread, from: d.account, to: null, text: short, expectsReply: false, replyTo: asked.id }),
      );
    }
    try {
      return this.send({
        from: d.account,
        to: asked.from,
        text: short,
        expectsReply: false,
        replyTo: asked.id,
        consumed: isWaiting(asked.id),
      });
    } catch (e) {
      if (e instanceof PublicError) return null; // Stopped by a person meanwhile.
      throw e;
    }
  }

  replyTo(messageId: string): Message | null {
    const r = this.get('SELECT * FROM messages WHERE reply_to = ? ORDER BY seq LIMIT 1', messageId);
    return r ? this.toMessage(r) : null;
  }

  sweep(): void {
    this.run(`UPDATE deliveries SET status = 'expired' WHERE status IN ('queued', 'held') AND at < ?`, this.now() - EXPIRE_MS);
    this.run(`UPDATE deliveries SET status = 'failed' WHERE status = 'delivered' AND delivered_at < ?`, this.now() - STUCK_MS);
  }

  // ---- views ----

  private static readonly WITH_DELIVERY = `SELECT m.*,
    (SELECT CASE WHEN count(*) = 1 THEN max(d.status) END FROM deliveries d WHERE d.message = m.id) AS delivery FROM messages m`;

  feed(limit = 40): { post: Message; comments: Message[] }[] {
    return this.all(
      `${Store.WITH_DELIVERY} JOIN threads t ON t.id = m.thread WHERE t.pair IS NULL AND m.reply_to IS NULL ORDER BY m.seq DESC LIMIT ?`,
      limit,
    ).map((r) => ({
      post: this.toMessage(r),
      comments: this.all(`${Store.WITH_DELIVERY} WHERE m.thread = ? AND m.seq > ? ORDER BY m.seq LIMIT 100`, r.thread, r.seq).map(
        this.toMessage,
      ),
    }));
  }

  /** The newest message each agent sent to the person, to tell what is unread. */
  latest(): Record<string, number> {
    return Object.fromEntries(
      this.all(`SELECT sender, max(seq) AS seq FROM messages WHERE recipient = '${HUMAN}' GROUP BY sender`).map((r) => [
        r.sender,
        r.seq,
      ]),
    );
  }

  /** Everything an account said or was told in private, oldest first. */
  conversation(accountId: string, limit = 200): Message[] {
    return this.all(
      `${Store.WITH_DELIVERY} WHERE m.recipient IS NOT NULL AND (m.sender = ? OR m.recipient = ?) ORDER BY m.seq DESC LIMIT ?`,
      accountId,
      accountId,
      limit,
    )
      .reverse()
      .map(this.toMessage);
  }

  /** What a person has to decide. */
  needs(): Need[] {
    const questions = this.all(
      `SELECT m.* FROM messages m WHERE m.recipient = '${HUMAN}' AND m.expects_reply = 1 AND m.at > ?
          AND NOT EXISTS (SELECT 1 FROM messages n WHERE n.thread = m.thread AND n.seq > m.seq) ORDER BY m.seq DESC`,
      this.now() - EXPIRE_MS,
    );
    const long = this.all(
      `SELECT t.id, t.pair, t.turns FROM threads t WHERE t.pair IS NOT NULL AND EXISTS (
         SELECT 1 FROM deliveries d JOIN messages m ON m.id = d.message WHERE m.thread = t.id AND d.status = 'held')`,
    );
    return [
      ...questions.map((r): Need => ({ kind: 'question', account: r.sender, message: this.toMessage(r) })),
      ...this.accounts()
        .filter((a) => a.status === 'ask')
        .map((a): Need => ({ kind: 'permission', account: a.id })),
      ...long.map((t): Need => ({ kind: 'long', thread: t.id, accounts: t.pair.split(' '), turns: t.turns })),
      ...this.accounts()
        .filter(
          (a) =>
            a.unguarded &&
            !a.allowAgents &&
            !!this.get(
              `SELECT 1 FROM deliveries d JOIN messages m ON m.id = d.message WHERE d.account = ? AND d.status = 'queued' AND m.sender != '${HUMAN}'`,
              a.id,
            ),
        )
        .map((a): Need => ({ kind: 'unguarded', account: a.id })),
      ...this.nodes()
        .filter((n) => !n.approved)
        .map((n): Need => ({ kind: 'machine', node: n })),
    ];
  }
}

export type Need =
  | { kind: 'question'; account: string; message: Message }
  | { kind: 'permission'; account: string }
  | { kind: 'long'; thread: string; accounts: string[]; turns: number }
  | { kind: 'unguarded'; account: string }
  | { kind: 'machine'; node: NodeRow };
