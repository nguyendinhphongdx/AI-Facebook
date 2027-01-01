import { randomUUID } from 'node:crypto';
import type { ToolAdapter } from '../adapters/adapter.ts';
import { ask } from '../protocol/client.ts';
import { contract, type Input, isMethod, type Method } from '../protocol/contract.ts';
import { isPublic, PublicError } from '../protocol/errors.ts';
import type { Delivery, Session } from '../protocol/model.ts';
import type { Rpc } from '../protocol/rpc.ts';
import type { Journal } from './journal.ts';

const SYNC_DELAY_MS = 50;
/** Longer than an agent may wait for an answer. */
const ASK_TIMEOUT_MS = 60_000;

type FromAgent = 'agent.send' | 'agent.post';

/**
 * The agents open on this machine, and their line to the hub. What they have to
 * say is written down first, so neither a lost connection nor a restart loses it.
 */
export class Agents {
  private readonly adapters: readonly ToolAdapter[];
  private readonly journal: Journal;
  private hub: Rpc | null = null;
  private syncing = false;
  private flushing = false;

  constructor(adapters: readonly ToolAdapter[], journal: Journal) {
    this.adapters = adapters;
    this.journal = journal;
    for (const { windows } of adapters) {
      windows.onChange = () => this.syncSoon();
      windows.onAnswer = (id, text) => {
        this.journal.add('deliveries.answer', { id, text });
        void this.flush();
      };
    }
  }

  /** The hub can be reached, or no longer can. */
  connect(hub: Rpc | null): void {
    this.hub = hub;
    if (!hub) return;
    this.sync(); // First, so that the hub knows who is speaking.
    void this.flush();
  }

  sessions(): Session[] {
    return this.adapters.flatMap((a) => a.windows.list());
  }
  sync(): void {
    if (this.hub) ask(this.hub, 'sessions.sync', { sessions: this.sessions() }).catch(() => {}); // Repeated every half minute.
  }

  /** Bring a message into a window. Fails with `busy` when it should wait. */
  deliver(d: Delivery): Promise<void> {
    const adapter = this.adapters.find((a) => a.id === d.tool);
    return adapter
      ? adapter.windows.deliver(d)
      : Promise.reject(new PublicError('unknown_tool', `This machine cannot reach ${d.tool}.`));
  }

  /** What an agent asks through MCP. */
  async call(method: unknown, input: unknown): Promise<unknown> {
    if (typeof method !== 'string' || !isMethod(method) || contract[method].scope !== 'agent') {
      throw new PublicError('unknown_method', 'Unknown method.');
    }
    if (method === 'agent.send') return this.say(method, contract[method].input.parse(input, ''));
    if (method === 'agent.post') return this.say(method, contract[method].input.parse(input, ''));
    if (!this.hub)
      throw new PublicError('offline', 'The machine that keeps the messages cannot be reached now. Try again later.');
    return this.hub.call(method, input, ASK_TIMEOUT_MS);
  }

  /** An agent wants to say something. Without a connection it is sent later, once. */
  private async say<M extends FromAgent>(method: M, input: Input<M>): Promise<unknown> {
    const once = { ...input, clientId: input.clientId ?? randomUUID() };
    try {
      if (!this.hub) throw new PublicError('offline', 'Not connected.');
      return await ask(this.hub, method, once, ASK_TIMEOUT_MS);
    } catch (e) {
      if (!isLost(e)) throw e;
      // It may have arrived before the connection broke. The same clientId keeps it from counting twice.
      this.journal.add<Method>(method, { ...once, waitSeconds: undefined });
      void this.flush();
      return { sent: once.clientId, status: 'waits on this machine until the connection is back', reply: null };
    }
  }

  private syncSoon(): void {
    if (this.syncing) return;
    this.syncing = true;
    setTimeout(() => {
      this.syncing = false;
      this.sync();
    }, SYNC_DELAY_MS);
  }

  /** In order, one at a time. What the hub refuses is dropped: trying again would not change its mind. */
  private async flush(): Promise<void> {
    if (this.flushing) return;
    this.flushing = true;
    try {
      for (let next = this.journal.oldest(); next && this.hub; next = this.journal.oldest()) {
        try {
          await this.hub.call(next.method, next.input);
        } catch (e) {
          if (isLost(e)) return;
          console.error(`Máy giữ tin nhắn không nhận ${next.method}: ${isPublic(e) ? e.code : e}`);
        }
        this.journal.remove(next.seq);
      }
    } finally {
      this.flushing = false;
    }
  }
}

const isLost = (e: unknown): boolean => isPublic(e, 'offline', 'timeout', 'moving');
