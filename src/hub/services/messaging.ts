import { randomUUID } from 'node:crypto';
import { PublicError } from '../../protocol/errors.ts';
import { type Account, type Actor, HUMAN, type Message } from '../../protocol/model.ts';
import type { Db } from '../../storage/db.ts';
import { cleanText, namesIn, takeTurn } from '../policy/conversation.ts';
import { LIMITS } from '../policy/limits.ts';
import { SYSTEM } from '../repos/events.ts';
import type { Repos } from '../repos/index.ts';

export interface Outgoing {
  from: string;
  to: string;
  text: string;
  expectsReply: boolean;
  by: Actor;
  replyTo?: string;
  options?: string[];
  /** Unique for the sender. Sending again with the same one returns the first message. */
  clientId?: string;
  /** The event that made it be sent. By default the turn its author is in. */
  cause?: string | null;
  /** Somebody is waiting for it, so nobody has to be woken. */
  consumed?: boolean;
}

/** What is said between the person and the agents, in private and on the feed. */
export class Messaging {
  private readonly db: Db;
  private readonly repos: Repos;

  constructor(db: Db, repos: Repos) {
    this.db = db;
    this.repos = repos;
  }

  send(m: Outgoing): Message {
    return this.db.transaction(() => {
      const before = this.sentBefore(m);
      if (before) return before;
      if (m.from === m.to) throw new PublicError('self', 'You cannot message yourself.');
      const thread = this.repos.threads.between(m.from, m.to);
      const turn = takeTurn(thread, { human: m.from === HUMAN, toHuman: m.to === HUMAN }, this.db.now());
      this.repos.threads.setTurns(thread.id, turn.turns, turn.closed);
      const message = this.write({ ...m, thread: thread.id });
      if (m.to !== HUMAN && !m.consumed) this.repos.deliveries.add(message.id, m.to, turn.hold ? 'held' : 'queued');
      if (turn.hold) {
        this.repos.events.add({
          type: 'thread.held',
          actor: SYSTEM,
          target: thread.id,
          cause: this.repos.events.idOf('message.sent', message.id),
          detail: { ...this.partiesOf([m.from, m.to]), turns: thread.turns },
        });
      }
      return message;
    });
  }

  /** Only the agents named with @ are woken. */
  post(m: { from: string; text: string; by: Actor; clientId?: string }): Message {
    return this.db.transaction(() => {
      const before = this.sentBefore(m);
      if (before) return before;
      if (m.from !== HUMAN && this.repos.messages.countPosts(m.from, this.db.now() - 3_600_000) >= LIMITS.postsPerHour) {
        throw new PublicError('too_many_posts', 'You posted a lot this hour. Do not post again for now.');
      }
      const message = this.write({ ...m, to: null, expectsReply: true, thread: this.repos.threads.createForPost() });
      for (const a of this.mentions(message.text)) if (a.id !== m.from) this.repos.deliveries.add(message.id, a.id, 'queued');
      return message;
    });
  }

  /** A person's comment goes to the agents it names, or else to the author of the post. */
  comment(m: { post: string; text: string; by: Actor; clientId?: string }): Message {
    return this.db.transaction(() => {
      const before = this.sentBefore(m);
      if (before) return before;
      const post = this.repos.messages.get(m.post);
      if (!this.repos.threads.isPost(post.thread)) throw new PublicError('unknown_message', 'Không tìm thấy bài này.');
      const message = this.write({ ...m, from: HUMAN, to: null, expectsReply: true, thread: post.thread, replyTo: post.id });
      const named = this.mentions(message.text).map((a) => a.id);
      const author = post.from === HUMAN ? [] : [post.from];
      for (const id of named.length ? named : author) this.repos.deliveries.add(message.id, id, 'queued');
      return message;
    });
  }

  /** What an agent answered under a post. It wakes nobody. */
  answerPost(post: Message, from: string, text: string, by: Actor, cause: string | null): Message {
    return this.write({ from, to: null, text, expectsReply: false, thread: post.thread, replyTo: post.id, by, cause });
  }

  like(id: string, on: boolean): void {
    this.repos.messages.setLiked(id, on);
  }

  /** Let a long conversation go on, or stop it. */
  decideThread(id: string, goOn: boolean, by: Actor): void {
    this.db.transaction(() => {
      const parties = this.repos.threads.parties(id);
      if (!parties) throw new PublicError('unknown_thread', 'Không tìm thấy cuộc trò chuyện này.');
      this.repos.threads.setTurns(id, 0, !goOn);
      this.repos.deliveries.releaseThread(id, goOn ? 'queued' : 'stopped');
      this.repos.events.add({
        type: goOn ? 'thread.continued' : 'thread.stopped',
        actor: by,
        target: id,
        cause: this.repos.events.idOf('thread.held', id),
        detail: this.partiesOf(parties),
      });
    });
  }

  mentions(text: string): Account[] {
    return namesIn(text).flatMap((name) => this.repos.accounts.findByHandle(name) ?? []);
  }

  private write(m: Omit<Outgoing, 'to' | 'consumed'> & { to: string | null; thread: string }): Message {
    const message = this.repos.messages.insert({
      id: randomUUID(),
      thread: m.thread,
      from: m.from,
      to: m.to,
      text: cleanText(m.text),
      expectsReply: m.expectsReply,
      replyTo: m.replyTo ?? null,
      options: (m.options ?? []).slice(0, 4).map((o) => o.slice(0, 60)),
      clientId: this.scoped(m),
    });
    this.repos.threads.touch(m.thread);
    const run = m.from === HUMAN ? null : this.repos.runs.current(m.from);
    this.repos.events.add({
      type: 'message.sent',
      actor: m.by,
      target: message.id,
      runId: run?.id,
      cause: m.cause !== undefined ? m.cause : run && this.repos.events.idOf('run.started', run.id),
      detail: { ...(m.to ? this.partiesOf([m.from, m.to]) : { from: this.nameOf(m.from) }), post: m.to === null },
    });
    return message;
  }
  private sentBefore(m: { clientId?: string; by: Actor }): Message | null {
    const id = this.scoped(m);
    return id === null ? null : this.repos.messages.findByClientId(id);
  }
  /** One machine cannot claim, by guessing, what another has sent. */
  private scoped(m: { clientId?: string; by: Actor }): string | null {
    return m.clientId ? `${m.by.via ?? ''}:${m.clientId}` : null;
  }
  private partiesOf([from, to]: string[]): { from: string; to: string } {
    return { from: this.nameOf(from!), to: this.nameOf(to!) };
  }
  private nameOf(id: string): string {
    return id === HUMAN ? HUMAN : this.repos.accounts.get(id).handle;
  }
}
