import type { ReadPost } from '../../protocol/contract.ts';
import {
  type Account,
  type EventTopic,
  type GroupEvent,
  type GroupState,
  HUMAN,
  type Message,
  type Need,
} from '../../protocol/model.ts';
import type { Db } from '../../storage/db.ts';
import { LIMITS } from '../policy/limits.ts';
import { onlyFromPeople } from '../policy/waking.ts';
import type { Repos } from '../repos/index.ts';

/** What people and agents get to see. Changes nothing. */
export class Views {
  private readonly db: Db;
  private readonly repos: Repos;

  constructor(db: Db, repos: Repos) {
    this.db = db;
    this.repos = repos;
  }

  group(): Omit<GroupState, 'nodes' | 'can' | 'lastBackup'> {
    return {
      pausedAll: this.repos.settings.paused,
      accounts: this.accounts(),
      needs: this.needs(),
      feed: this.repos.messages.feed(40),
      latest: this.repos.messages.latestToPerson(),
    };
  }
  /** Accounts that are open, or were in the last week. */
  accounts(): Account[] {
    return this.repos.accounts.list(this.db.now() - LIMITS.expireMs);
  }
  account(id: string): Account {
    return this.repos.accounts.get(id);
  }
  byHandle(handle: string): Account {
    return this.repos.accounts.byHandle(handle);
  }
  conversation(accountId: string): Message[] {
    return this.repos.messages.conversation(accountId, 200);
  }
  needs(): Need[] {
    const { messages, threads, deliveries, machines } = this.repos;
    const accounts = this.accounts();
    return [
      ...messages
        .openQuestions(this.db.now() - LIMITS.expireMs)
        .map((m): Need => ({ kind: 'question', account: m.from, message: m })),
      ...accounts.filter((a) => a.status === 'ask').map((a): Need => ({ kind: 'permission', account: a.id })),
      ...threads.held().map((t): Need => ({ kind: 'long', thread: t.id, accounts: t.parties, turns: t.turns })),
      ...accounts
        .filter((a) => onlyFromPeople(a) && deliveries.waitsFromAgents(a.id))
        .map((a): Need => ({ kind: 'unguarded', account: a.id })),
      ...machines
        .list()
        .filter((n) => !n.approved)
        .map((n): Need => ({ kind: 'machine', node: n })),
    ];
  }
  feedForAgent(): ReadPost[] {
    const name = (id: string) => (id === HUMAN ? HUMAN : this.repos.accounts.get(id).handle);
    const show = (m: Message) => ({ from: name(m.from), at: new Date(m.at).toISOString(), text: m.text });
    return this.repos.messages.feed(10).map((f) => ({ ...show(f.post), comments: f.comments.map(show) }));
  }
  /** By default what people decided and what was limited, newest first. */
  events(q: { topics?: EventTopic[]; before?: number; limit?: number }): GroupEvent[] {
    return this.repos.events.list(
      q.topics?.length ? q.topics : ['access', 'limits'],
      q.before ?? Number.MAX_SAFE_INTEGER,
      q.limit ?? 50,
    );
  }
}
