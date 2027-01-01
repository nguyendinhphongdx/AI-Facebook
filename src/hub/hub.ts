import { type Contract, contract, type Input, isMethod, type Method, type Output } from '../protocol/contract.ts';
import { isPublic, PublicError } from '../protocol/errors.ts';
import { type Account, type Actor, HUMAN, type Message, type Scope, toolName } from '../protocol/model.ts';
import type { Rpc } from '../protocol/rpc.ts';
import { inviteKey, newInviteCode } from '../protocol/secure.ts';
import type { Group } from './group.ts';

const SWEEP_MS = 30_000;
const DELIVER_TIMEOUT_MS = 45_000;
/** Agents wait inside a tool call, which their tools end after a minute. */
const MAX_WAIT_MS = 50_000;

/** What the hub cannot know from its own data. */
export interface About {
  addresses(): string[];
  lastBackup(): number | null;
}

interface Caller {
  nodeId: string;
  /** The person, when they ask from this machine. */
  person: Actor;
  can: Set<Scope>;
}
type Handlers = { [M in Method]: (input: Input<M>, caller: Caller) => Output<M> | Promise<Output<M>> };

/** Runs on one machine of the group. Every machine, its own included, reaches it through `handle`. */
export class Hub {
  private readonly group: Group;
  private readonly rpcs = new Map<string, Rpc>();
  /** Agents that wait for the answer to a message, by the message's id. */
  private readonly waiters = new Map<string, (answer: Message) => void>();
  private readonly timer: NodeJS.Timeout;
  private changing = false;
  private stopped = false;
  /** The data is on its way to another machine. What changed here now would be lost there. */
  frozen = false;
  /** Set by the host: hand a waiting machine its key, or turn it away. */
  onDecided: (nodeId: string, key: Buffer | null) => void = () => {};
  private readonly about: About;

  constructor(group: Group, about: About = { addresses: () => [], lastBackup: () => null }) {
    this.group = group;
    this.about = about;
    this.timer = setInterval(() => {
      if (this.frozen) return;
      this.group.delivery.sweep();
      this.pumpAll();
    }, SWEEP_MS);
  }

  stop(): void {
    clearInterval(this.timer);
    this.stopped = true;
    for (const rpc of this.rpcs.values()) rpc.close();
    this.group.close();
  }

  /** Tell every other machine where the messages are kept from now on. Each hangs up as soon as it has heard. */
  async announceMove(to: { id: string; name: string; address: string }, except: string): Promise<void> {
    const others = [...this.rpcs].filter(([id]) => id !== except);
    await Promise.allSettled(others.map(([, rpc]) => rpc.call('moved', to, 2000)));
  }

  isConnected(nodeId: string): boolean {
    return this.rpcs.has(nodeId);
  }

  attach(nodeId: string, rpc: Rpc, name?: string): void {
    this.rpcs.get(nodeId)?.close();
    this.rpcs.set(nodeId, rpc);
    this.group.membership.seen(nodeId, name);
    rpc.onClose = () => {
      if (this.stopped || this.rpcs.get(nodeId) !== rpc) return;
      this.rpcs.delete(nodeId);
      this.group.membership.seen(nodeId);
      this.group.membership.syncSessions(nodeId, []);
      this.changed();
    };
    this.changed();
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

  /** The only way in: what is asked, by whom and with what is checked here, before anything runs. */
  async handle(nodeId: string, method: string, params: unknown): Promise<unknown> {
    if (this.stopped) throw new PublicError('offline', 'Not connected.');
    if (!isMethod(method)) throw new PublicError('unknown_method', 'Hai máy đang chạy hai phiên bản khác nhau. Hãy cập nhật.');
    return this.dispatch(method, nodeId, params);
  }

  private async dispatch<M extends Method>(method: M, nodeId: string, params: unknown): Promise<unknown> {
    const { scope, input: schema, reads, ownAgent } = contract[method] as Contract[Method];
    const input = schema.parse(params, '') as Input<M>;
    const caller: Caller = {
      nodeId,
      person: { kind: 'member', id: 'owner', via: nodeId },
      can: this.group.membership.scopes(nodeId),
    };
    const own = ownAgent && 'id' in input && this.group.views.account(input.id).nodeId === nodeId;
    if (!caller.can.has(scope) && !own) {
      throw new PublicError(
        'not_allowed',
        'Máy này chưa được cấp quyền làm việc đó. Cấp quyền ở trang Máy, trên máy đang giữ tin nhắn.',
      );
    }
    if (this.frozen && !reads) {
      throw new PublicError('moving', 'Tin nhắn của nhóm đang được chuyển sang máy khác. Thử lại sau khi chuyển xong.');
    }
    const output = await (this.handlers[method] as Handlers[M])(input, caller);
    if (!reads) this.changed();
    return output;
  }

  private readonly handlers: Handlers = {
    // ---- from a machine, about itself ----
    ping: (_, { nodeId }) => this.group.membership.seen(nodeId),
    'sessions.sync': ({ sessions }, { nodeId }) => this.group.membership.syncSessions(nodeId, sessions),
    'deliveries.answer': ({ id, text }, { nodeId }) => {
      const reply = this.group.delivery.answer(id, nodeId, text, (messageId) => this.waiters.has(messageId));
      if (reply?.replyTo) this.waiters.get(reply.replyTo)?.(reply);
    },

    // ---- from agents, through MCP ----
    'agent.find': ({ session, query }, { nodeId }) => {
      const me = this.group.membership.accountOf(nodeId, session);
      const machines = new Map(this.group.membership.machines().map((m) => [m.id, m.name]));
      const agents = this.group.views
        .accounts()
        .filter((a) => a.id !== me.id)
        .map((a) => ({
          name: a.handle,
          tool: a.tool,
          machine: machines.get(a.nodeId) ?? '',
          status: a.paused ? 'paused' : a.status,
          activity: a.activity,
        }));
      const q = query?.toLowerCase() ?? '';
      return { you: me.handle, agents: agents.filter((a) => Object.values(a).join(' ').toLowerCase().includes(q)) };
    },
    'agent.send': async (input, { nodeId }) => {
      const me = this.speaker(nodeId, input.session);
      const target = input.to.toLowerCase() === HUMAN ? null : this.group.views.byHandle(input.to);
      const message = this.group.messaging.send({
        from: me.id,
        to: target?.id ?? HUMAN,
        text: input.text,
        expectsReply: input.expectsReply ?? true,
        options: input.options,
        clientId: input.clientId,
        by: { kind: 'agent', id: me.id, via: nodeId },
      });
      this.changed(); // Before waiting, so that the message is on its way.
      const wait = Math.min((input.waitSeconds ?? 0) * 1000, MAX_WAIT_MS);
      const reply = wait && message.expectsReply ? await this.waitFor(message.id, wait) : null;
      return {
        sent: message.id,
        status: target ? (target.paused ? 'paused' : target.status) : 'shown to the person',
        reply: reply?.text ?? null,
      };
    },
    'agent.post': ({ session, text, clientId }, { nodeId }) => {
      const me = this.speaker(nodeId, session);
      const m = this.group.messaging.post({ from: me.id, text, clientId, by: { kind: 'agent', id: me.id, via: nodeId } });
      const woke = this.group.messaging.mentions(m.text).filter((a) => a.id !== me.id);
      return { posted: m.id, woke: woke.map((a) => a.handle) };
    },
    'agent.feed': ({ session }, { nodeId }) => {
      this.group.membership.accountOf(nodeId, session);
      return this.group.views.feedForAgent();
    },
    'agent.activity': ({ session, text }, { nodeId }) =>
      this.group.supervision.setActivity(this.group.membership.accountOf(nodeId, session).id, text),

    // ---- from the person, on any machine ----
    'state.get': (_, { can }) => ({
      ...this.group.views.group(),
      nodes: this.group.membership
        .machines()
        .filter((m) => m.approved)
        .map((m) => ({ ...m, online: this.rpcs.has(m.id) })),
      lastBackup: this.about.lastBackup(),
      can: [...can],
    }),
    'conversations.get': ({ account }) => this.group.views.conversation(account),
    'events.list': (query) => this.group.views.events(query),
    'messages.send': ({ account, text, clientId }, { person }) => {
      const to = this.group.views.account(account).id;
      this.group.messaging.send({ from: HUMAN, to, text, expectsReply: true, clientId, by: person });
    },
    'posts.create': ({ text, clientId }, { person }) => {
      this.group.messaging.post({ from: HUMAN, text, clientId, by: person });
    },
    'posts.comment': ({ post, text, clientId }, { person }) => {
      this.group.messaging.comment({ post, text, clientId, by: person });
    },
    'posts.like': ({ id, on }) => this.group.messaging.like(id, on),
    'threads.continue': ({ id }, { person }) => this.group.messaging.decideThread(id, true, person),
    'threads.stop': ({ id }, { person }) => this.group.messaging.decideThread(id, false, person),
    'group.pause': ({ on }, { person }) => this.group.supervision.pauseGroup(on, person),
    'accounts.pause': ({ id, on }, { person }) => this.group.supervision.pause(id, on, person),
    'accounts.update': ({ id, ...set }, { person }) => this.group.supervision.limit(id, set, person),
    'invites.create': ({ canManage }, { person }) => {
      const code = newInviteCode();
      const expiresAt = this.group.membership.invite(inviteKey(code), canManage ?? false, person);
      return { code, expiresAt, addresses: this.about.addresses() };
    },
    'nodes.approve': ({ id }, { person }) => this.onDecided(id, this.group.membership.approve(id, person)),
    'nodes.remove': ({ id }, { person }) => {
      this.group.membership.remove(id, person);
      this.rpcs.get(id)?.close();
      this.onDecided(id, null);
    },
    'nodes.grant': ({ id, ...grants }, { person }) => this.group.membership.grant(id, grants, person),
  };

  private speaker(nodeId: string, session: { tool: string; id: string }): Account {
    const me = this.group.membership.accountOf(nodeId, session);
    if (me.paused || this.group.supervision.paused) throw new PublicError('paused', 'A person paused you. Stop messaging.');
    return me;
  }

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

  private pumpAll(): void {
    if (this.frozen) return;
    for (const a of this.group.views.accounts()) if (a.status === 'idle') void this.pump(a);
  }

  private async pump(account: Account): Promise<void> {
    const rpc = this.rpcs.get(account.nodeId);
    const d = rpc && this.group.delivery.take(account.id);
    if (!rpc || !d) return;
    const { message } = d;
    try {
      await rpc.call(
        'deliver',
        {
          id: d.id,
          tool: account.tool,
          sessionId: account.sessionId,
          handle: account.handle,
          from: message.from === HUMAN ? null : this.group.views.account(message.from).handle,
          isPost: message.to === null,
          text: message.text,
          expectsReply: message.expectsReply,
        },
        DELIVER_TIMEOUT_MS,
      );
      if (this.stopped) return;
      this.group.delivery.delivered(d.id);
      this.group.membership.setStatus(account.id, 'busy');
    } catch (e) {
      if (this.stopped) return; // On the next start the message is queued again.
      const busy = isPublic(e, 'busy', 'offline');
      this.group.delivery.undelivered(d.id, busy);
      // Wait for the machine to report the window idle again.
      if (busy) this.group.membership.setStatus(account.id, 'busy');
      else
        console.error(
          `Không giao được tin cho ${account.handle} (${toolName(account.tool)}): ${e instanceof Error ? e.message : e}`,
        );
    }
    this.changed();
  }
}
