import { isPublic } from '../../protocol/errors.ts';
import { type Account, type Actor, HUMAN, type Message } from '../../protocol/model.ts';
import type { Db } from '../../storage/db.ts';
import { shorten } from '../policy/conversation.ts';
import { LIMITS } from '../policy/limits.ts';
import { mayWake, onlyFromPeople } from '../policy/waking.ts';
import { SYSTEM } from '../repos/events.ts';
import type { Repos } from '../repos/index.ts';
import type { RunRow } from '../repos/runs.ts';
import type { Messaging } from './messaging.ts';

export interface Taken {
  id: string;
  account: Account;
  message: Message;
}

/** Brings messages to agents one at a time, and their answers back. */
export class DeliveryService {
  private readonly db: Db;
  private readonly repos: Repos;
  private readonly messaging: Messaging;

  constructor(db: Db, repos: Repos, messaging: Messaging) {
    this.db = db;
    this.repos = repos;
    this.messaging = messaging;
  }

  /** Take the next message for an agent, if it may be woken now. */
  take(accountId: string): Taken | null {
    return this.db.transaction(() => {
      const account = this.repos.accounts.get(accountId);
      if (!mayWake(account, this.repos.settings) || this.isOccupied(accountId)) return null;
      const d = this.repos.deliveries.next(accountId, onlyFromPeople(account));
      if (!d) return null;
      this.repos.deliveries.startSending(d.id);
      return { id: d.id, account, message: this.repos.messages.get(d.message) };
    });
  }

  /** The agent has started on it. Its answer may already have overtaken this news. */
  delivered(id: string): void {
    this.db.transaction(() => {
      if (this.repos.deliveries.move(id, 'sending', 'delivered')) this.startRun(id);
    });
  }

  undelivered(id: string, busy: boolean): void {
    this.repos.deliveries.putBack(id, busy);
  }

  /**
   * An agent finished the turn a message started. Its words go back to whoever
   * asked, and never ask for an answer themselves: that ends "thank you" loops.
   * It may come late, even after the message was given up or queued once more,
   * when its machine was cut off. It counts once.
   */
  answer(id: string, nodeId: string, text: string, isAwaited: (messageId: string) => boolean = () => false): Message | null {
    return this.db.transaction(() => {
      const d = this.repos.deliveries.find(id);
      if (!d || !['queued', 'sending', 'delivered', 'failed'].includes(d.status)) return null;
      const account = this.repos.accounts.get(d.account);
      if (account.nodeId !== nodeId) return null;
      this.repos.deliveries.set(id, 'answered');
      const run = this.startRun(id);
      const started = this.repos.events.idOf('run.started', run.id);
      this.endRun(run, 'done');
      const asked = this.repos.messages.get(d.message);
      if (!asked.expectsReply || !text.trim()) return null;
      const by: Actor = { kind: 'agent', id: d.account, via: nodeId };
      if (asked.to === null) return this.messaging.answerPost(asked, d.account, shorten(text), by, started);
      try {
        return this.messaging.send({
          from: d.account,
          to: asked.from,
          text: shorten(text),
          expectsReply: false,
          replyTo: asked.id,
          consumed: isAwaited(asked.id),
          by,
          cause: started,
        });
      } catch (e) {
        if (isPublic(e)) return null; // Stopped by a person meanwhile.
        throw e;
      }
    });
  }

  /** Give up on what waited too long. */
  sweep(): void {
    const now = this.db.now();
    this.db.transaction(() => {
      this.repos.deliveries.expire(now - LIMITS.expireMs);
      for (const run of this.repos.runs.runningSince(now - LIMITS.stuckMs)) {
        this.repos.deliveries.move(run.delivery_id, 'delivered', 'failed');
        this.endRun(run, 'failed', 'no_answer');
      }
    });
  }

  /** After a restart no machine is connected and nothing is under way. */
  recover(): void {
    this.repos.accounts.closeAll();
    this.repos.deliveries.requeueUnfinished();
  }

  private isOccupied(accountId: string): boolean {
    const run = this.repos.runs.current(accountId);
    return this.repos.deliveries.isSending(accountId) || (!!run && run.started_at > this.db.now() - LIMITS.stuckMs);
  }
  private startRun(delivery: string): RunRow {
    const known = this.repos.runs.ofDelivery(delivery);
    if (known) return known;
    const d = this.repos.deliveries.find(delivery)!;
    const account = this.repos.accounts.get(d.account);
    const run = this.repos.runs.start({ delivery, account: d.account, session: account.sessionId });
    this.repos.events.add({
      type: 'run.started',
      actor: { kind: 'agent', id: account.id, via: account.nodeId },
      target: run.id,
      runId: run.id,
      cause: this.repos.events.idOf('message.sent', d.message),
      detail: { agent: account.handle, fromPerson: this.repos.messages.get(d.message).from === HUMAN },
    });
    return run;
  }
  private endRun(run: RunRow, status: 'done' | 'failed', error: string | null = null): void {
    this.repos.runs.end(run.id, status, error);
    this.repos.events.add({
      type: 'run.ended',
      actor: SYSTEM,
      target: run.id,
      runId: run.id,
      cause: this.repos.events.idOf('run.started', run.id),
      detail: { status, ...(error ? { error } : {}) },
    });
  }
}
