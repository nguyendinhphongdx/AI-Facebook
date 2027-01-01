import type { Db } from '../../storage/db.ts';
import { Accounts } from './accounts.ts';
import { Deliveries } from './deliveries.ts';
import { Events } from './events.ts';
import { Invites } from './invites.ts';
import { Machines } from './machines.ts';
import { Messages } from './messages.ts';
import { Runs } from './runs.ts';
import { Settings } from './settings.ts';
import { Threads } from './threads.ts';

/** All SQL is behind these. They store and find; what is allowed is decided elsewhere. */
export const createRepos = (db: Db) => ({
  accounts: new Accounts(db),
  deliveries: new Deliveries(db),
  events: new Events(db),
  invites: new Invites(db),
  machines: new Machines(db),
  messages: new Messages(db),
  runs: new Runs(db),
  settings: new Settings(db),
  threads: new Threads(db),
});
export type Repos = ReturnType<typeof createRepos>;
