import { Db, type Now } from '../storage/db.ts';
import { migrate } from '../storage/migrate.ts';
import { MIGRATIONS } from './migrations/index.ts';
import { createRepos } from './repos/index.ts';
import { DeliveryService } from './services/delivery.ts';
import { Membership } from './services/membership.ts';
import { Messaging } from './services/messaging.ts';
import { Supervision } from './services/supervision.ts';
import { Views } from './services/views.ts';

/** Everything a group knows and may do, in one file on one machine. Knows nothing of the network. */
export class Group {
  readonly membership: Membership;
  readonly messaging: Messaging;
  readonly delivery: DeliveryService;
  readonly supervision: Supervision;
  readonly views: Views;
  /** Where the data was copied before it was brought up to date, if it was. */
  readonly backup: string | null;
  private readonly db: Db;

  constructor(path: string, now: Now = Date.now) {
    this.db = new Db(path, now);
    try {
      this.backup = migrate(this.db, path, MIGRATIONS);
    } catch (e) {
      this.db.close();
      throw e;
    }
    const repos = createRepos(this.db);
    this.membership = new Membership(this.db, repos);
    this.messaging = new Messaging(this.db, repos);
    this.delivery = new DeliveryService(this.db, repos, this.messaging);
    this.supervision = new Supervision(this.db, repos);
    this.views = new Views(this.db, repos);
    this.delivery.recover();
  }

  /** A consistent copy, even while the group is in use. The file must not exist yet. */
  copyTo(path: string): void {
    this.db.run('VACUUM INTO ?', path);
  }
  close(): void {
    this.db.close();
  }
}
