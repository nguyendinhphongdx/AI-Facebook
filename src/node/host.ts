import { join } from 'node:path';
import { DailyBackups, exportGroup } from '../hub/backup.ts';
import { Group } from '../hub/group.ts';
import { Hub } from '../hub/hub.ts';
import type { Hello } from '../protocol/contract.ts';
import { isPublic, PublicError } from '../protocol/errors.ts';
import { type Link, linkPair, Rpc } from '../protocol/rpc.ts';
import { object, optional, string } from '../protocol/schema.ts';
import { INVITED, PAIR } from '../protocol/secure.ts';
import type { Peer } from './discovery.ts';

const BACKUP_CHECK_MS = 3_600_000;
const ANSWER_MS = 5000;

/** What a machine hands over when an invitation let it in: the group's password key, if it has one. */
const thanksSchema = object({ groupKey: optional(string({ pattern: /^[0-9a-f]{64}$/ })) });

export interface HostOptions {
  home: string;
  id: string;
  name: string;
  os: string;
  /** The data is on its way to another machine. */
  moving: boolean;
  addresses: () => string[];
  groupKey: () => string;
  /** The group had no password yet, and a machine that came by invitation brought one. */
  adoptGroupKey: (key: string) => void;
}

export const databaseOf = (home: string) => join(home, 'group.db');

/** What the machine that keeps the messages does besides what every machine does: it decides who comes in. */
export class Host {
  readonly hub: Hub;
  readonly group: Group;
  private readonly options: HostOptions;
  private readonly backups: DailyBackups;
  private readonly timer: NodeJS.Timeout;
  /** Machines at the door, by id. */
  private readonly asking = new Map<string, Rpc>();

  constructor(options: HostOptions) {
    this.options = options;
    this.group = new Group(databaseOf(options.home));
    if (this.group.backup) console.log(`Đã nâng cấp dữ liệu. Bản trước đó: ${this.group.backup}`);
    this.group.membership.registerSelf(options.id, options.name, options.os);
    this.backups = new DailyBackups(options.home);
    this.hub = new Hub(this.group, { addresses: options.addresses, lastBackup: () => this.backups.last() });
    this.hub.frozen = options.moving;
    this.hub.onDecided = (id, key) => {
      const rpc = this.asking.get(id);
      this.asking.delete(id);
      if (rpc) void this.handOver(rpc, key);
    };
    this.timer = setInterval(() => this.backUp(), BACKUP_CHECK_MS);
    this.backUp();
  }

  stop(): void {
    clearInterval(this.timer);
    for (const rpc of this.asking.values()) rpc.close();
    this.hub.stop();
  }

  /** This machine's own line to the hub, as if it were any other. */
  attachSelf(): Link {
    const [mine, hubs] = linkPair();
    this.hub.attach(this.options.id, new Rpc(hubs, (m, p) => this.hub.handle(this.options.id, m, p)), this.options.name);
    return mine;
  }

  keyFor(identity: string): Buffer | null {
    if (identity === PAIR) return keyOf(this.options.groupKey());
    if (identity === INVITED) return this.group.membership.inviteKey();
    return this.group.membership.keyOf(identity);
  }

  greet(link: Link, identity: string, hello: Hello): void {
    const name = hello.name.slice(0, 60);
    const os = hello.os.slice(0, 20);
    if (identity === PAIR) return this.letAsk(link, hello.id, name, os);
    if (identity === INVITED) {
      const key = this.group.membership.joinInvited(hello.id, name, os);
      if (!key) return link.close();
      void this.handOver(new Rpc(link, notYet), key);
      return;
    }
    if (identity !== hello.id) return link.close();
    this.hub.attach(hello.id, new Rpc(link, (m, p) => this.hub.handle(hello.id, m, p)), name);
  }

  /** Machines that may be unable to call in. They are called from here instead. */
  toCall(peers: Peer[], typed: string[]): { address: string; identities: string[] }[] {
    const machines = this.group.membership.machines();
    const known = new Map(machines.map((m) => [m.id, m]));
    const found = peers
      .filter((p) => p.hubId === this.options.id && !this.hub.isConnected(p.id) && !this.asking.has(p.id))
      .map((p) => ({ address: `${p.address}:${p.port}`, identities: known.get(p.id)?.approved ? [p.id, PAIR] : [PAIR] }));
    const away = machines.filter((m) => m.approved && m.id !== this.options.id && !this.hub.isConnected(m.id)).map((m) => m.id);
    return [...found, ...typed.map((address) => ({ address, identities: [...away, PAIR] }))];
  }

  export(file: string): void {
    exportGroup(this.group, this.options.groupKey(), file);
  }

  private letAsk(link: Link, id: string, name: string, os: string): void {
    this.asking.get(id)?.close();
    const rpc = new Rpc(link, notYet);
    rpc.onClose = () => {
      if (this.asking.get(id) === rpc) this.asking.delete(id);
    };
    this.asking.set(id, rpc);
    this.group.membership.requestJoin(id, name, os);
    this.hub.changed();
  }

  /** Give a machine its key, or none. Closing right away could cut the message off. */
  private async handOver(rpc: Rpc, key: Buffer | null): Promise<void> {
    try {
      const thanks = thanksSchema.parse((await rpc.call('joined', { key: key?.toString('hex') ?? null }, ANSWER_MS)) ?? {}, '');
      if (key && thanks.groupKey && !this.options.groupKey()) this.options.adoptGroupKey(thanks.groupKey);
    } catch (e) {
      if (!isPublic(e)) throw e;
      // It left before it heard. It has to ask again, or be invited again.
    } finally {
      rpc.close();
    }
    this.hub.changed();
  }

  private backUp(): void {
    if (this.hub.frozen) return;
    try {
      this.backups.run(this.group, this.options.groupKey());
    } catch (e) {
      console.error(`Không sao lưu được: ${e instanceof Error ? e.message : e}`);
    }
  }
}

const notYet = () => {
  throw new PublicError('not_approved', 'This machine is not in the group yet.');
};
export const keyOf = (hex: string): Buffer | null => (hex ? Buffer.from(hex, 'hex') : null);
