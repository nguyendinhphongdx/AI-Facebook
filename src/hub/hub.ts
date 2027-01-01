import { PublicError, type Rpc } from '../protocol/rpc.ts';
import { type Account, HUMAN, type Message, type Session, type Store } from './store.ts';

const str = (v: unknown, name: string): string => {
  if (typeof v !== 'string') throw new PublicError('bad_request', `"${name}" must be text.`);
  return v;
};

/** Runs on one machine of the group. Every machine, its own included, reaches it through `handle`. */
export class Hub {
  readonly store: Store;
  private readonly rpcs = new Map<string, Rpc>();
  private readonly waiters = new Map<string, (m: Message) => void>();
  private readonly timer: NodeJS.Timeout;
  private changing = false;
  private stopped = false;

  constructor(store: Store) {
    this.store = store;
    this.timer = setInterval(() => (store.sweep(), this.pumpAll()), 30_000);
  }

  stop(): void {
    clearInterval(this.timer);
    this.stopped = true;
    for (const rpc of this.rpcs.values()) rpc.close();
    this.store.close();
  }

  isConnected(nodeId: string): boolean {
    return this.rpcs.has(nodeId);
  }

  attach(nodeId: string, rpc: Rpc, name?: string): void {
    this.rpcs.get(nodeId)?.close();
    this.rpcs.set(nodeId, rpc);
    this.store.seenNode(nodeId, name);
    rpc.onClose = () => {
      if (this.stopped || this.rpcs.get(nodeId) !== rpc) return;
      this.rpcs.delete(nodeId);
      this.store.seenNode(nodeId);
      this.store.syncSessions(nodeId, []);
      this.changed();
    };
    this.changed();
  }

  disconnect(nodeId: string): void {
    this.rpcs.get(nodeId)?.close();
  }

  /** Tell every machine to refresh, at most once per tick. */
  changed(): void {
    if (this.changing) return;
    this.changing = true;
    setImmediate(() => {
      if (this.stopped) return;
      this.changing = false;
      for (const rpc of this.rpcs.values()) rpc.notify('changed');
      this.pumpAll();
    });
  }

  private pumpAll(): void {
    for (const a of this.store.accounts()) if (a.status === 'idle') void this.pump(a);
  }

  private async pump(account: Account): Promise<void> {
    const rpc = this.rpcs.get(account.nodeId);
    const d = rpc && this.store.take(account.id);
    if (!rpc || !d) return;
    const from = d.message.from === HUMAN ? null : this.store.account(d.message.from);
    try {
      await rpc.call(
        'deliver',
        {
          id: d.id,
          tool: account.tool,
          sessionId: account.sessionId,
          handle: account.handle,
          from: from ? from.handle : null,
          isPost: d.message.to === null,
          text: d.message.text,
          expectsReply: d.message.expectsReply,
        },
        45_000,
      );
      if (this.stopped) return;
      this.store.delivered(d.id);
      this.store.setStatus(account.id, 'busy');
    } catch (e) {
      if (this.stopped) return; // On the next start the message is queued again.
      const busy = e instanceof PublicError && (e.code === 'busy' || e.code === 'offline');
      // Wait for the machine to report the window idle again.
      this.store.undelivered(d.id, busy);
      if (busy) this.store.setStatus(account.id, 'busy');
      else console.error(`Không giao được tin cho ${account.handle}: ${e instanceof Error ? e.message : e}`);
    }
    this.changed();
  }

  async handle(nodeId: string, method: string, p: any): Promise<unknown> {
    if (this.stopped) throw new PublicError('offline', 'Not connected.');
    const s = this.store;
    const agent = () => s.accountOf(nodeId, str(p.session?.tool, 'tool'), str(p.session?.id, 'id'));
    switch (method) {
      case 'ping':
        return s.seenNode(nodeId);
      case 'sessions':
        s.syncSessions(nodeId, p.sessions as Session[]);
        break;
      case 'answer': {
        const reply = s.answer(str(p.id, 'id'), nodeId, str(p.text, 'text'), (id) => this.waiters.has(id));
        if (reply?.replyTo) this.waiters.get(reply.replyTo)?.(reply);
        break;
      }

      // ---- from agents, through MCP ----
      case 'agent.find': {
        const me = agent();
        const machines = new Map(s.nodes().map((n) => [n.id, n.name]));
        const q = typeof p.query === 'string' ? p.query.toLowerCase() : '';
        return {
          you: me.handle,
          agents: s
            .accounts()
            .filter((a) => a.id !== me.id)
            .map((a) => ({
              name: a.handle,
              tool: a.tool,
              machine: machines.get(a.nodeId) ?? '',
              status: a.paused ? 'paused' : a.status,
              activity: a.activity,
            }))
            .filter((a) => Object.values(a).join(' ').toLowerCase().includes(q)),
        };
      }
      case 'agent.send': {
        const me = agent();
        if (me.paused || s.pausedAll) throw new PublicError('paused', 'A person paused you. Stop messaging.');
        const target = str(p.to, 'to').toLowerCase() === HUMAN ? null : s.byHandle(str(p.to, 'to'));
        const m = s.send({
          from: me.id,
          to: target?.id ?? HUMAN,
          text: str(p.text, 'text'),
          expectsReply: p.expectsReply !== false,
          options: Array.isArray(p.options) ? p.options : [],
        });
        this.changed();
        const wait = Math.min(Math.max(Number(p.waitSeconds) || 0, 0), 50) * 1000;
        const reply = wait && m.expectsReply ? await this.waitFor(m.id, wait) : null;
        return {
          sent: m.id,
          status: target ? (target.paused ? 'paused' : target.status) : 'shown to the person',
          reply: reply?.text ?? null,
        };
      }
      case 'agent.post': {
        const me = agent();
        if (me.paused || s.pausedAll) throw new PublicError('paused', 'A person paused you. Stop posting.');
        const m = s.post(me.id, str(p.text, 'text'));
        this.changed();
        return {
          posted: m.id,
          woke: s
            .mentions(m.text)
            .filter((a) => a.id !== me.id)
            .map((a) => a.handle),
        };
      }
      case 'agent.feed': {
        agent();
        const name = (id: string) => (id === HUMAN ? 'human' : s.account(id).handle);
        const show = (m: Message) => ({ from: name(m.from), at: new Date(m.at).toISOString(), text: m.text });
        return s.feed(10).map((f) => ({ ...show(f.post), comments: f.comments.map(show) }));
      }
      case 'agent.activity':
        s.updateAccount(agent().id, { activity: str(p.text, 'text') });
        break;

      // ---- from the person, on any machine ----
      case 'ui.state':
        return {
          pausedAll: s.pausedAll,
          accounts: s.accounts(),
          needs: s.needs(),
          feed: s.feed(),
          latest: s.latest(),
          nodes: s
            .nodes()
            .filter((n) => n.approved)
            .map((n) => ({ ...n, online: this.rpcs.has(n.id) })),
        };
      case 'ui.conversation':
        return s.conversation(str(p.account, 'account'));
      case 'ui.send':
        s.send({ from: HUMAN, to: s.account(str(p.account, 'account')).id, text: str(p.text, 'text'), expectsReply: true });
        break;
      case 'ui.post':
        s.post(HUMAN, str(p.text, 'text'));
        break;
      case 'ui.comment':
        s.comment(str(p.post, 'post'), str(p.text, 'text'));
        break;
      case 'ui.like':
        s.like(str(p.id, 'id'), p.on === true);
        break;
      case 'ui.pauseAll':
        s.pausedAll = p.on === true;
        break;
      case 'ui.account':
        s.updateAccount(str(p.id, 'id'), {
          ...(typeof p.paused === 'boolean' ? { paused: p.paused } : {}),
          ...(Number.isFinite(p.cap) ? { cap: p.cap } : {}),
          ...(typeof p.allowAgents === 'boolean' ? { allowAgents: p.allowAgents } : {}),
        });
        break;
      case 'ui.thread':
        s.setThread(str(p.id, 'id'), p.go === true);
        break;
      case 'ui.machine': {
        const id = str(p.id, 'id');
        if (id === nodeId && p.action === 'remove') throw new PublicError('self', 'Không thể gỡ chính máy này từ đây.');
        if (p.action === 'approve') this.onApprove(id, s.approveNode(id));
        else {
          s.removeNode(id);
          this.disconnect(id);
          this.onApprove(id, null);
        }
        break;
      }
      default:
        throw new PublicError('unknown_method', 'Hai máy đang chạy hai phiên bản khác nhau. Hãy cập nhật.');
    }
    this.changed();
    return null;
  }

  /** Set by the daemon: hand a waiting machine its key, or turn it away. */
  onApprove: (nodeId: string, key: Buffer | null) => void = () => {};

  private waitFor(messageId: string, ms: number): Promise<Message | null> {
    return new Promise((resolve) => {
      const done = (m: Message | null) => {
        clearTimeout(timer);
        this.waiters.delete(messageId);
        resolve(m);
      };
      const timer = setTimeout(() => done(null), ms);
      this.waiters.set(messageId, done);
    });
  }
}
