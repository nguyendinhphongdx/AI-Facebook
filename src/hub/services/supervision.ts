import type { Account, Actor } from '../../protocol/model.ts';
import type { Db } from '../../storage/db.ts';
import { LIMITS } from '../policy/limits.ts';
import type { EventType } from '../repos/events.ts';
import type { Repos } from '../repos/index.ts';

/** How the person keeps agents within bounds. */
export class Supervision {
  private readonly db: Db;
  private readonly repos: Repos;

  constructor(db: Db, repos: Repos) {
    this.db = db;
    this.repos = repos;
  }

  get paused(): boolean {
    return this.repos.settings.paused;
  }
  pauseGroup(on: boolean, by: Actor): void {
    this.db.transaction(() => {
      if (this.repos.settings.paused === on) return;
      this.repos.settings.paused = on;
      this.repos.events.add({ type: on ? 'group.paused' : 'group.resumed', actor: by });
    });
  }
  pause(id: string, on: boolean, by: Actor): void {
    this.change(id, { paused: on }, on ? 'agent.paused' : 'agent.resumed', by);
  }
  limit(id: string, set: Partial<Pick<Account, 'cap' | 'allowAgents'>>, by: Actor): void {
    this.change(id, set, 'agent.limited', by);
  }
  setActivity(id: string, text: string): void {
    this.repos.accounts.setActivity(id, text.slice(0, LIMITS.activityLength));
  }

  private change(id: string, set: Partial<Pick<Account, 'paused' | 'cap' | 'allowAgents'>>, type: EventType, by: Actor): void {
    this.db.transaction(() => {
      const before = this.repos.accounts.get(id);
      const after = { paused: before.paused, cap: before.cap, allowAgents: before.allowAgents, ...set };
      if (after.paused === before.paused && after.cap === before.cap && after.allowAgents === before.allowAgents) return;
      this.repos.accounts.setLimits(id, after);
      this.repos.events.add({ type, actor: by, target: id, detail: { agent: before.handle, ...set } });
    });
  }
}
