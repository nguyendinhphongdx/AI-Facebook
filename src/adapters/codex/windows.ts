import { closeSync, existsSync, openSync, readdirSync, readSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { countCodexWindows, run } from '../../platform.ts';
import { PublicError } from '../../protocol/errors.ts';
import type { Delivery, Session } from '../../protocol/model.ts';
import type { TurnLog, Windows } from '../adapter.ts';
import type { Foreign } from '../foreign.ts';
import { buildPrompt, marker } from '../prompt.ts';
import { codexHome } from './home.ts';

const RECENT_MS = 12 * 3_600_000;
const CHUNK = 1 << 20;
const FIRST_READ = 4 << 20;

interface Rollout {
  path: string;
  offset: number;
  rest: string;
  /** Null for sessions without a window, such as `codex exec` or subagents. */
  session: Session | null;
  active: number;
  /** The delivery whose turn is running. */
  current: string | null;
}

/** What Codex records about a session, reduced to what Parley needs. */
export function readEvent(r: Rollout, line: Foreign, pending: ReadonlySet<string>): string | null {
  const p = line?.payload;
  if (line?.type === 'session_meta') {
    if (
      typeof p?.id === 'string' &&
      typeof p.cwd === 'string' &&
      !/exec|sdk|mcp/i.test(String(p.originator)) &&
      (p.thread_source ?? 'user') === 'user'
    ) {
      r.session = { tool: 'codex', id: p.id, cwd: p.cwd.replace(/^\\\\\?\\/, ''), status: 'idle' };
    }
    return null;
  }
  if (!r.session) return null;
  const at = Date.parse(line.timestamp);
  if (at) r.active = at;
  if (line.type === 'turn_context') {
    r.session.unguarded =
      p?.approval_policy === 'never' &&
      /danger|full|disabled/i.test(String(p.sandbox_policy?.type ?? p.permission_profile?.type));
  }
  // The user's words appear under more than one event type across versions.
  if (pending.size && (p?.type === 'user_message' || p?.role === 'user')) {
    const text = JSON.stringify(p);
    for (const id of pending) if (text.includes(marker(id))) r.current = id;
  }
  if (line.type !== 'event_msg') return null;
  if (p?.type === 'task_started') r.session.status = 'busy';
  if (p?.type === 'task_complete' || p?.type === 'turn_aborted') {
    r.session.status = 'idle';
    const done = r.current;
    r.current = null;
    if (done) return `${done} ${p.type === 'task_complete' ? (p.last_agent_message ?? '') : ''}`;
  }
  return null;
}

/** Codex windows, read from the session files Codex keeps, and reached with `codex queue`. */
export class CodexWindows implements Windows {
  onChange: () => void = () => {};
  onAnswer: (deliveryId: string, text: string) => void = () => {};
  private readonly rollouts = new Map<string, Rollout>();
  private readonly turns: TurnLog;
  /** Deliveries whose answer is still to come. */
  private readonly pending: Set<string>;
  private windows: number | null = null;
  private last = '';
  private timers: NodeJS.Timeout[] = [];

  constructor(turns: TurnLog) {
    this.turns = turns;
    this.pending = new Set(turns.turns('codex').map((t) => t.delivery));
  }

  start(): void {
    const count = async () => {
      if (existsSync(join(codexHome(), 'sessions'))) this.windows = await countCodexWindows();
      this.report();
    };
    const guard = (fn: () => void) => () => {
      try {
        fn();
      } catch (e) {
        console.error(`Không đọc được phiên Codex: ${e instanceof Error ? e.message : e}`);
      }
    };
    guard(() => this.scan())();
    void count();
    this.timers = [
      setInterval(
        guard(() => this.scan()),
        4000,
      ),
      setInterval(
        guard(() => this.read()),
        700,
      ),
      setInterval(() => void count(), 10_000),
    ];
  }
  stop(): void {
    this.timers.forEach(clearInterval);
  }

  /** Codex does not say when a window closes, so show only as many sessions as there are windows. */
  list(): Session[] {
    return [...this.rollouts.values()]
      .filter((r) => r.session && Date.now() - r.active < RECENT_MS)
      .sort((a, b) => b.active - a.active)
      .slice(0, this.windows ?? undefined)
      .map((r) => ({ ...r.session! }));
  }

  async deliver(d: Delivery): Promise<void> {
    const s = this.list().find((x) => x.id === d.sessionId);
    if (s?.status !== 'idle') throw new PublicError('busy', 'The window is busy.');
    this.pending.add(d.id);
    this.turns.startTurn(d.id, 'codex', d.sessionId);
    const r = await run('codex', ['queue', '--thread', d.sessionId, '--message', buildPrompt(d)]);
    if (r.ok) return;
    this.pending.delete(d.id);
    this.turns.endTurn(d.id);
    throw new PublicError('not_delivered', `codex queue: ${r.out.split('\n').at(-1)?.slice(0, 200)}`);
  }

  private scan(): void {
    const root = join(codexHome(), 'sessions');
    if (!existsSync(root)) return;
    for (const f of readdirSync(root, { recursive: true }) as string[]) {
      if (!f.endsWith('.jsonl')) continue;
      const path = join(root, f);
      if (this.rollouts.has(path)) continue;
      const { mtimeMs } = statSync(path);
      if (Date.now() - mtimeMs > RECENT_MS) continue;
      this.rollouts.set(path, { path, offset: 0, rest: '', session: null, active: mtimeMs, current: null });
    }
    this.read();
  }

  private read(): void {
    for (const r of this.rollouts.values()) this.readFile(r);
    this.report();
  }

  private readFile(r: Rollout): void {
    let size: number;
    try {
      size = statSync(r.path).size;
    } catch {
      this.rollouts.delete(r.path);
      return;
    }
    if (size <= r.offset) return;
    const fd = openSync(r.path, 'r');
    try {
      const buffer = Buffer.alloc(CHUNK);
      while (r.offset < size) {
        // A long history only matters at its two ends: who it is, and what it does now.
        if (r.session && r.offset < size - FIRST_READ) {
          r.offset = size - FIRST_READ;
          r.rest = '';
        }
        const n = readSync(fd, buffer, 0, CHUNK, r.offset);
        if (!n) break;
        r.offset += n;
        // Latin-1 keeps bytes whole when a character is split between two reads.
        const lines = (r.rest + buffer.toString('latin1', 0, n)).split('\n');
        r.rest = lines.pop()!;
        for (const line of lines) this.line(r, line);
      }
    } finally {
      closeSync(fd);
    }
  }

  private line(r: Rollout, raw: string): void {
    let parsed: unknown;
    try {
      parsed = JSON.parse(Buffer.from(raw, 'latin1').toString('utf8'));
    } catch {
      return; // The first line after skipping ahead is usually cut.
    }
    const done = readEvent(r, parsed, this.pending);
    if (done === null) return;
    const space = done.indexOf(' ');
    const id = done.slice(0, space);
    this.pending.delete(id);
    this.onAnswer(id, done.slice(space + 1));
    this.turns.endTurn(id);
  }

  private report(): void {
    const now = JSON.stringify(this.list());
    if (now === this.last) return;
    this.last = now;
    this.onChange();
  }
}
