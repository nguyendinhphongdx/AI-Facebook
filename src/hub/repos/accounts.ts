import { PublicError } from '../../protocol/errors.ts';
import type { Account, Session, Status, Tool } from '../../protocol/model.ts';
import type { Db } from '../../storage/db.ts';
import { DAY } from '../policy/limits.ts';

interface Row {
  id: string;
  handle: string;
  node_id: string;
  tool: string;
  cwd: string;
  session_id: string | null;
  status: string;
  activity: string;
  asking: string;
  paused: number;
  cap: number;
  unguarded: number;
  allow_agents: number;
  last_seen: number;
  runs: number;
}

const SELECT = `SELECT a.*, (SELECT count(*) FROM runs r WHERE r.account_id = a.id AND r.started_at > ?) AS runs FROM accounts a`;

const toAccount = (r: Row): Account => ({
  id: r.id,
  handle: r.handle,
  nodeId: r.node_id,
  tool: r.tool,
  cwd: r.cwd,
  sessionId: r.session_id,
  status: r.status as Status,
  activity: r.activity,
  asking: r.asking,
  paused: !!r.paused,
  cap: r.cap,
  runs: r.runs,
  unguarded: !!r.unguarded,
  allowAgents: !!r.allow_agents,
  lastSeen: r.last_seen,
});

export class Accounts {
  private readonly db: Db;
  constructor(db: Db) {
    this.db = db;
  }

  /** Open now, or seen since. */
  list(since: number): Account[] {
    return this.query('WHERE a.session_id IS NOT NULL OR a.last_seen > ? ORDER BY a.handle', since);
  }
  openOn(nodeId: string): Account[] {
    return this.query('WHERE a.node_id = ? AND a.session_id IS NOT NULL', nodeId);
  }
  get(id: string): Account {
    return this.query('WHERE a.id = ?', id)[0] ?? missing('No such agent.');
  }
  byHandle(handle: string): Account {
    return this.findByHandle(handle.replace(/^@/, '').toLowerCase()) ?? missing(`No agent named "${handle}". Use find_agents.`);
  }
  findByHandle(handle: string): Account | null {
    return this.query('WHERE a.handle = ?', handle)[0] ?? null;
  }
  findBySession(nodeId: string, tool: Tool, sessionId: string): Account | null {
    return this.query('WHERE a.node_id = ? AND a.tool = ? AND a.session_id = ?', nodeId, tool, sessionId)[0] ?? null;
  }
  /** The account whose window was closed last in this folder. */
  findClosed(nodeId: string, tool: Tool, cwd: string): Account | null {
    return (
      this.query(
        'WHERE a.node_id = ? AND a.tool = ? AND a.cwd = ? AND a.session_id IS NULL ORDER BY a.last_seen DESC LIMIT 1',
        nodeId,
        tool,
        cwd,
      )[0] ?? null
    );
  }

  create(a: { id: string; handle: string; nodeId: string; tool: Tool; cwd: string; cap: number }): void {
    this.db.run(
      `INSERT INTO accounts (id, handle, node_id, tool, cwd, status, cap, last_seen) VALUES (?, ?, ?, ?, ?, 'offline', ?, ?)`,
      a.id,
      a.handle,
      a.nodeId,
      a.tool,
      a.cwd,
      a.cap,
      this.db.now(),
    );
  }
  open(id: string, s: Session, asking: string): void {
    this.db.run(
      'UPDATE accounts SET session_id = ?, status = ?, unguarded = ?, asking = ?, last_seen = ? WHERE id = ?',
      s.id,
      s.status,
      s.unguarded ? 1 : 0,
      asking,
      this.db.now(),
      id,
    );
  }
  close(id: string): void {
    this.db.run(
      `UPDATE accounts SET status = 'offline', session_id = NULL, activity = '', asking = '', last_seen = ? WHERE id = ?`,
      this.db.now(),
      id,
    );
  }
  /** Windows are reported again once their machines connect. */
  closeAll(): void {
    this.db.run(`UPDATE accounts SET status = 'offline', session_id = NULL`);
  }
  setStatus(id: string, status: Status): void {
    this.db.run('UPDATE accounts SET status = ? WHERE id = ? AND session_id IS NOT NULL', status, id);
  }
  setActivity(id: string, activity: string): void {
    this.db.run('UPDATE accounts SET activity = ? WHERE id = ?', activity, id);
  }
  setLimits(id: string, set: Pick<Account, 'paused' | 'cap' | 'allowAgents'>): void {
    this.db.run(
      'UPDATE accounts SET paused = ?, cap = ?, allow_agents = ? WHERE id = ?',
      Number(set.paused),
      set.cap,
      Number(set.allowAgents),
      id,
    );
  }

  private query(where: string, ...args: (string | number)[]): Account[] {
    return this.db.all<Row>(`${SELECT} ${where}`, this.db.now() - DAY, ...args).map(toAccount);
  }
}

const missing = (message: string): never => {
  throw new PublicError('unknown_agent', message);
};
