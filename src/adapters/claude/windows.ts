import { statSync } from 'node:fs';
import type { ServerResponse } from 'node:http';
import { PublicError } from '../../protocol/errors.ts';
import type { Delivery, Session } from '../../protocol/model.ts';
import type { TurnLog, Windows } from '../adapter.ts';
import type { Foreign } from '../foreign.ts';
import { buildPrompt, markerIn, summary, withoutQuote } from '../prompt.ts';

const HOLD_MS = 4 * 60_000;
const GONE_MS = 3000;
const ACK_MS = 15_000;

interface Window {
  session: Session;
  waiter: ServerResponse | null;
  hold?: NodeJS.Timeout;
  gone?: NodeJS.Timeout;
  /** Watches for the person's answer to a permission question. */
  asked?: NodeJS.Timeout;
  /** The delivery whose turn is running. */
  current: string | null;
  ack: { id: string; show: string; done: (ok: boolean) => void } | null;
  /** The terminal shows incoming messages. Other apps may not. */
  terminal: boolean;
}

/** What a permission question is about, in one short text. */
export function describeAsk(tool: unknown, input: Foreign): string {
  const main = input?.command ?? input?.file_path ?? input?.url ?? input?.questions?.[0]?.question ?? input?.description;
  const text = typeof main === 'string' ? main : '';
  return (tool === 'Bash' || tool === 'AskUserQuestion' ? text : `${String(tool)}${text && `: ${text}`}`).slice(0, 600);
}

/**
 * Open Claude Code windows, as told by their hooks. After each turn a hook stays
 * behind holding a request open. Answering that request wakes the window, and
 * having one is what makes a window idle.
 */
export class ClaudeWindows implements Windows {
  onChange: () => void = () => {};
  onAnswer: (deliveryId: string, text: string) => void = () => {};
  private readonly windows = new Map<string, Window>();
  private readonly turns: TurnLog;

  constructor(turns: TurnLog) {
    this.turns = turns;
  }

  /** Nothing to watch: the hooks call. */
  start(): void {}
  stop(): void {}

  list(): Session[] {
    return [...this.windows.values()].map((w) => w.session);
  }

  hook(body: Foreign, res: ServerResponse): void {
    const reply = (data: object) => {
      if (res.writableEnded || res.destroyed) return;
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(data));
    };
    const { session_id: id, hook_event_name: event, cwd } = body ?? {};
    if (typeof id !== 'string' || typeof event !== 'string' || typeof cwd !== 'string') return reply({ retire: true });

    if (event === 'SessionEnd') {
      const w = this.windows.get(id);
      if (w) this.close(id, w);
      return reply({ retire: true });
    }
    // Compaction can happen in the middle of a turn. It says nothing about being idle.
    if (event === 'SessionStart' && body.source === 'compact') return reply({ retire: true });
    let w = this.windows.get(id);
    if (!w) {
      w = {
        session: { tool: 'claude', id, cwd, status: 'busy' },
        waiter: null,
        current: this.turns.turns('claude').find((t) => t.session === id)?.delivery ?? null, // Parley was restarted.
        ack: null,
        terminal: true,
      };
      this.windows.set(id, w);
    }
    clearTimeout(w.gone);
    if (typeof body.entrypoint === 'string') w.terminal = body.entrypoint === 'cli';
    if (typeof body.permission_mode === 'string') w.session.unguarded = body.permission_mode === 'bypassPermissions';

    if (event === 'UserPromptSubmit') {
      this.retire(w);
      const started = markerIn(String(body.prompt));
      const ack = w.ack?.id === started ? w.ack : null;
      // An interrupted turn ends without a word. What follows is between the user and
      // Claude, and must not be sent to whoever wrote the earlier message.
      this.finish(w, '');
      if (started) {
        w.current = started;
        this.turns.startTurn(started, 'claude', id);
        ack?.done(true);
      }
      this.status(w, 'busy');
      return reply({ retire: true, ...(ack ? { show: ack.show } : {}) });
    }
    if (event === 'PermissionRequest') {
      w.session.asking = describeAsk(body.tool_name, body.tool_input);
      this.status(w, 'ask');
      this.watchAnswer(w, String(body.transcript_path ?? ''));
      return reply({ retire: true });
    }
    if (event === 'Interrupt') {
      this.retire(w);
      this.finish(w, '');
      this.status(w, 'stopped');
      return reply({ retire: true });
    }
    if (event !== 'SessionStart' && event !== 'Stop' && event !== 'Waiting') return reply({ retire: true });
    // SessionStart, Stop, or a waiter coming back.
    if (event === 'Stop') this.finish(w, withoutQuote(String(body.last_assistant_message ?? '')));
    // A window that only just opened cannot be in the middle of something.
    if (event === 'SessionStart') this.finish(w, '');
    this.retire(w);
    w.waiter = res;
    w.hold = setTimeout(() => {
      w.waiter = null;
      reply({ again: true });
      this.watchGone(id, w);
    }, HOLD_MS);
    res.once('close', () => {
      if (w.waiter !== res) return;
      w.waiter = null;
      clearTimeout(w.hold);
      this.watchGone(id, w);
    });
    this.status(w, 'idle');
  }

  private finish(w: Window, answer: string): void {
    if (!w.current) return;
    const delivery = w.current;
    w.current = null;
    this.onAnswer(delivery, answer);
    this.turns.endTurn(delivery);
  }

  /** Resolves once the window has really started a turn with the message. */
  deliver(d: Delivery): Promise<void> {
    const w = this.windows.get(d.sessionId);
    if (!w?.waiter || w.ack) return Promise.reject(new PublicError('busy', 'The window is busy.'));
    const waiter = w.waiter;
    w.waiter = null;
    clearTimeout(w.hold);
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => w.ack?.done(false), ACK_MS);
      w.ack = {
        id: d.id,
        show: summary(d),
        done: (ok) => {
          clearTimeout(timer);
          w.ack = null;
          if (ok) resolve();
          else reject(new PublicError('not_delivered', 'The window did not pick up the message.'));
        },
      };
      waiter.writeHead(200, { 'Content-Type': 'application/json' });
      waiter.end(JSON.stringify({ wake: buildPrompt(d, !w.terminal) }));
    });
  }

  /**
   * Nothing is announced when the person answers, but the conversation file grows.
   * A hook after every tool call would tell too, at the price of a process each time.
   */
  private watchAnswer(w: Window, transcript: string): void {
    const size = () => {
      try {
        return statSync(transcript).size;
      } catch {
        return -1;
      }
    };
    let before: number | null = null;
    w.asked = setInterval(() => {
      const now = size();
      if (before === null) before = now;
      else if (now !== before) this.status(w, 'busy');
    }, 1000);
  }
  private status(w: Window, status: Session['status']): void {
    clearInterval(w.asked);
    w.session = { ...w.session, status };
    this.onChange();
  }
  private retire(w: Window): void {
    const waiter = w.waiter;
    w.waiter = null;
    clearTimeout(w.hold);
    if (waiter && !waiter.writableEnded) {
      waiter.writeHead(200, { 'Content-Type': 'application/json' });
      waiter.end('{"retire":true}');
    }
  }
  /** A waiter that vanishes and does not come back means the window was closed. */
  private watchGone(id: string, w: Window): void {
    clearTimeout(w.gone);
    w.gone = setTimeout(() => this.close(id, w), GONE_MS);
  }
  private close(id: string, w: Window): void {
    clearTimeout(w.gone);
    clearInterval(w.asked);
    this.retire(w);
    w.ack?.done(false);
    // A session can be resumed later. What is said then is not an answer to this.
    if (w.current) this.turns.endTurn(w.current);
    if (this.windows.get(id) === w) this.windows.delete(id);
    this.onChange();
  }
}
