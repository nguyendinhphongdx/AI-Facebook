import { renameSync } from 'node:fs';
import { join } from 'node:path';
import type { ToolAdapter } from '../adapters/adapter.ts';
import { createAdapters } from '../adapters/registry.ts';
import { Scripts } from '../adapters/scripts.ts';
import { ipv4, osName } from '../platform.ts';
import { ask } from '../protocol/client.ts';
import { deliverySchema, type Hello, type Input, type Method, movedSchema, type Output } from '../protocol/contract.ts';
import { isPublic, PublicError } from '../protocol/errors.ts';
import type { GroupState } from '../protocol/model.ts';
import { type Link, Rpc } from '../protocol/rpc.ts';
import { object, optional, string } from '../protocol/schema.ts';
import { dial, groupKey, INVITED, inviteKey, listen, PAIR, Rejected } from '../protocol/secure.ts';
import { Agents } from './agents.ts';
import { type Config, loadConfig, saveConfig } from './config.ts';
import { Discovery } from './discovery.ts';
import { introduce } from './greeting.ts';
import { databaseOf, Host, keyOf } from './host.ts';
import { Journal } from './journal.ts';

export const PROTOCOL = 3;
export const PEER_PORT = 8791;
const TICK_MS = 3000;
const SYNC_MS = 30_000;
const RETRY_MS = 2000;
/** After a refusal. Well below what the other side takes for guessing. */
const REFUSED_RETRY_MS = 20_000;
/** A machine that went to sleep leaves a connection that looks open. */
const SILENT_MS = 12_000;
const JOIN_MS = 15_000;

/** The answer to asking to join. No key means no. */
const joinedSchema = object({ key: optional(string({ pattern: /^[0-9a-f]{64}$/ })) });

export interface Options {
  home: string;
  peerPort?: number;
  /** Null turns discovery off. */
  udpPort?: number | null;
  /** Tests bring their own agents. */
  watchWindows?: boolean;
  /** A server that only keeps the messages has no tools to watch. */
  withTools?: boolean;
  /** Where others reach this machine, when it cannot tell by itself, as inside a container. */
  address?: string;
}

/**
 * `wrongPassword`, `noPassword`: the other machine is there, but has another password or none.
 * `removed`: it no longer knows this machine.
 */
type Join = 'none' | 'searching' | 'waiting' | 'refused' | 'connected' | 'version' | 'wrongPassword' | 'noPassword' | 'removed';
/** Nothing changes until the person, here or there, does something. */
const SETTLED: ReadonlySet<Join> = new Set(['refused', 'waiting', 'version']);

/** Everything Parley does on one machine. */
export class Daemon {
  readonly home: string;
  readonly config: Config;
  readonly adapters: readonly ToolAdapter[];
  readonly agents: Agents;
  onChange: () => void = () => {};
  private readonly options: Options;
  private readonly journal: Journal;
  /** Only on the machine that keeps the messages. */
  private host: Host | null = null;
  /** The way to the hub, wherever it is. */
  private up: Rpc | null = null;
  private join: Join = 'none';
  private discovery: Discovery | null = null;
  private listener: { port: number; close: () => void } | null = null;
  private readonly dialing = new Set<string>();
  private timers: NodeJS.Timeout[] = [];
  private stopped = false;

  constructor(options: Options) {
    this.options = options;
    this.home = options.home;
    this.config = loadConfig(options.home);
    this.journal = new Journal(join(options.home, 'machine.db'));
    this.adapters = options.withTools === false ? [] : createAdapters(new Scripts(options.home), this.journal);
    this.agents = new Agents(this.adapters, this.journal);
  }

  get peerPort(): number {
    return this.listener?.port ?? 0;
  }
  get isHub(): boolean {
    return this.config.hub?.id === this.config.id;
  }

  async start(): Promise<void> {
    if (this.options.watchWindows !== false) for (const a of this.adapters) a.windows.start();
    if (this.config.groupKey || this.config.hub) await this.network();
    if (this.isHub) this.startHost();
    this.timers.push(
      setInterval(() => this.tick(), TICK_MS),
      setInterval(() => this.agents.sync(), SYNC_MS),
    );
    this.tick();
  }

  stop(): void {
    this.stopped = true;
    this.timers.forEach(clearInterval);
    for (const a of this.adapters) a.windows.stop();
    this.discovery?.stop();
    this.listener?.close();
    this.leave();
    this.journal.close();
  }

  // ---- setting up ----

  async setGroup(name: string, password: string): Promise<void> {
    if (password.length < 10) throw new PublicError('password', 'Mật khẩu cần ít nhất 10 ký tự.');
    this.setName(name);
    this.config.groupKey = groupKey(password).toString('hex');
    this.save();
    await this.network();
    if (!this.isHub && this.config.hub) this.search();
  }

  /** Choose which machine keeps the messages: this one, one that was found, or an address. */
  chooseHub(choice: { self?: boolean; id?: string; address?: string }): void {
    if (!this.config.groupKey) throw new PublicError('password', 'Hãy đặt mật khẩu chung trước.');
    if (choice.self) {
      this.keepMessages();
      return;
    }
    const peer = this.discovery?.peers().find((p) => p.id === choice.id);
    const address = choice.address && checkAddress(choice.address);
    if (!peer && !address) throw new PublicError('machine', 'Không còn thấy máy này. Hãy mở Parley trên máy đó.');
    if (this.config.moving) {
      throw new PublicError(
        'moving',
        'Máy này đang chuyển tin nhắn đi. Hãy vào máy mới bằng mã mời, để các máy khác biết chỗ mới.',
      );
    }
    this.mustNotLeaveOthers();
    this.leave();
    this.config.hub = peer
      ? { id: peer.id, name: peer.name, address: `${peer.address}:${peer.port}`, joined: false }
      : { id: '', name: address!, address: address!, joined: false };
    this.save();
    this.search();
  }

  /** Be the one that keeps the messages. */
  keepMessages(): void {
    this.leave();
    this.config.deviceKey = '';
    this.config.hub = { id: this.config.id, name: this.config.name };
    this.save();
    this.startHost();
    this.onChange();
  }

  /** Join with a code from the machine that keeps the messages. Nobody has to answer there. */
  async joinInvited(p: { name?: string; address: string; code: string }): Promise<void> {
    const address = checkAddress(p.address);
    if (!this.config.moving) this.mustNotLeaveOthers();
    if (p.name !== undefined) this.setName(p.name);
    const { key, hub } = await this.takeKey(address, p.code);
    const place = { id: hub.id, name: hub.name.slice(0, 60), address, joined: true };
    if (this.config.moving) await this.host?.hub.announceMove(place, this.config.id);
    this.leave();
    if (this.config.moving) {
      // Kept, but out of the way: opened again by mistake it would be a second truth.
      renameSync(databaseOf(this.home), `${databaseOf(this.home)}.moved-${Date.now()}`);
    }
    this.config.hub = place;
    this.config.deviceKey = key;
    this.config.moving = false;
    this.save();
    await this.network();
    this.search();
  }

  /** An address to try from this side, when the other side cannot reach us. */
  addPeer(address: string): void {
    const a = checkAddress(address);
    if (!this.config.peers.includes(a)) this.config.peers = [...this.config.peers, a].slice(-20);
    this.save();
    this.tick();
  }

  // ---- keeping the messages ----

  /** Copy everything into one file. With `move`, this machine takes nothing new from then on. */
  exportTo(file: string, move = false): void {
    if (!this.host)
      throw new PublicError(
        'not_hub',
        `Tin nhắn không nằm trên máy này${this.config.hub ? `, mà trên ${this.config.hub.name}` : ''}.`,
      );
    this.host.hub.frozen = move || this.config.moving;
    try {
      this.host.export(file);
    } catch (e) {
      this.host.hub.frozen = this.config.moving;
      throw e;
    }
    if (!move) return;
    this.config.moving = true;
    this.save();
    this.onChange();
  }
  cancelMove(): void {
    if (!this.host || !this.config.moving) throw new PublicError('not_moving', 'Máy này không đang chuyển tin nhắn đi.');
    this.config.moving = false;
    this.save();
    this.host.hub.frozen = false;
    this.host.hub.changed();
    this.agents.connect(this.up); // What agents said meanwhile waited here.
  }
  /** Whether someone can manage this group without sitting at this machine. */
  hasManagerElsewhere(): boolean {
    return this.host?.group.membership.hasManagerElsewhere() ?? false;
  }

  status() {
    return {
      id: this.config.id,
      name: this.config.name,
      os: osName(),
      addresses: this.addresses(),
      isSetUp: !!this.config.groupKey || !!this.config.hub,
      hub: this.config.hub && { id: this.config.hub.id, name: this.config.hub.name, address: this.config.hub.address },
      isHub: this.isHub,
      moving: this.config.moving,
      join: this.join,
      port: this.peerPort,
      peers: (this.discovery?.peers() ?? []).map(({ id, name, os, isHub, address }) => ({ id, name, os, isHub, address })),
    };
  }

  /** Ask the hub, for the page and for agents. */
  ask<M extends Method>(method: M, input: Input<M>): Promise<Output<M>> {
    if (this.up) return ask(this.up, method, input, 60_000);
    const hub = this.config.hub?.name ?? 'máy giữ tin nhắn';
    return Promise.reject(new PublicError('offline', `Mất nối với ${hub}. Kiểm tra Parley đang mở trên máy đó.`));
  }
  /** Null while the hub cannot be reached. */
  async groupState(): Promise<GroupState | null> {
    try {
      return await this.ask('state.get', {});
    } catch (e) {
      if (isPublic(e, 'offline')) return null;
      throw e;
    }
  }

  // ---- network ----

  private save(): void {
    saveConfig(this.home, this.config);
  }
  private setName(name: string): void {
    if (!name.trim()) throw new PublicError('name', 'Hãy đặt tên cho máy này.');
    this.config.name = name.trim().slice(0, 60);
  }
  private addresses(): string[] {
    if (this.options.address) return [this.options.address];
    const port = this.peerPort === PEER_PORT || !this.peerPort ? '' : `:${this.peerPort}`;
    return ipv4().map((i) => `${i.address}${port}`);
  }

  private async network(): Promise<void> {
    if (!this.listener) {
      this.listener = await listen(
        this.options.peerPort ?? PEER_PORT,
        '0.0.0.0',
        (identity) => this.keyFor(identity),
        (link, identity) => void this.greet(link, identity),
      );
    }
    if (!this.discovery && this.options.udpPort !== null) {
      this.discovery = new Discovery(this.options.udpPort ?? PEER_PORT, () => ({
        id: this.config.id,
        name: this.config.name,
        os: osName(),
        port: this.peerPort,
        isHub: this.isHub,
        hubId: this.config.hub?.id || null,
      }));
      await this.discovery.start();
    }
  }

  /** Whichever side dials, both prove the same key: the group's to ask, the machine's own once let in. */
  private keyFor(identity: string): Buffer | null {
    if (this.host) return this.host.keyFor(identity);
    if (identity === PAIR) return keyOf(this.config.groupKey);
    return identity === this.config.id ? keyOf(this.config.deviceKey) : null;
  }

  private startHost(): void {
    this.host = new Host({
      home: this.home,
      id: this.config.id,
      name: this.config.name,
      os: osName(),
      moving: this.config.moving,
      addresses: () => this.addresses(),
      groupKey: () => this.config.groupKey,
      adoptGroupKey: (key) => {
        this.config.groupKey = key;
        this.save();
      },
    });
    this.connected(new Rpc(this.host.attachSelf(), (m, p) => this.fromHub(m, p)));
  }

  /** Leave the group this machine is in, if any. What agents say waits for the next one. */
  private leave(): void {
    this.up?.close();
    this.up = null;
    this.agents.connect(null);
    this.host?.stop();
    this.host = null;
  }
  private mustNotLeaveOthers(): void {
    if (!this.host || this.host.group.membership.machines().length <= 1) return;
    throw new PublicError(
      'has_machines',
      'Máy này đang giữ tin nhắn cho máy khác. Muốn chuyển tin nhắn sang máy mới, chạy "parley hub move" trước.',
    );
  }

  /** Start looking for the hub anew, without waiting for the next round. */
  private search(): void {
    this.dialing.clear();
    this.setJoin('searching');
    this.tick();
  }

  private tick(): void {
    if (this.stopped) return;
    const peers = this.discovery?.peers() ?? [];
    if (this.host) {
      for (const { address, identities } of this.host.toCall(peers, this.config.peers)) void this.reach(address, identities);
      return;
    }
    if (this.up) {
      if (Date.now() - this.up.lastHeard > SILENT_MS) this.up.close();
      else this.up.call('ping', {}, 8000).catch(() => {});
      return;
    }
    const { hub } = this.config;
    if (!hub || SETTLED.has(this.join)) return;
    // A group that was restored elsewhere still knows this machine. Otherwise it has to ask.
    const own = this.config.deviceKey ? [this.config.id] : [];
    const identities = hub.joined === false || !own.length ? [...own, PAIR] : own;
    const places = [
      ...peers.filter((p) => p.id === hub.id).map((p) => `${p.address}:${p.port}`),
      ...(hub.address ? [hub.address] : []),
    ];
    for (const a of new Set(places)) void this.reach(a, identities, true);
    for (const a of this.config.peers) if (!places.includes(a)) void this.reach(a, identities);
  }

  /** @param isHub this is where the hub should be, so a refusal there means something. */
  private async reach(address: string, identities: string[], isHub = false): Promise<void> {
    if (this.dialing.has(address)) return;
    this.dialing.add(address);
    let refusal: Rejected | null = null;
    for (const identity of identities) {
      const key = this.keyFor(identity);
      if (!key) continue;
      try {
        await this.greet(await dialAt(address, identity, key), identity);
        refusal = null;
        break;
      } catch (e) {
        // Off, blocked, or not that machine. Another way or another try may work.
        if (e instanceof Rejected) refusal = e;
      }
    }
    if (refusal && isHub && !this.up && !this.host && !SETTLED.has(this.join)) {
      const asMember = !identities.includes(PAIR);
      this.setJoin(asMember ? 'removed' : refusal.reason === 'wrong' ? 'wrongPassword' : 'noPassword');
    }
    setTimeout(() => this.dialing.delete(address), refusal ? REFUSED_RETRY_MS : RETRY_MS);
  }

  private hello(): Hello {
    return { v: PROTOCOL, id: this.config.id, name: this.config.name, os: osName(), isHub: this.isHub };
  }

  /** Learn who is there, then let the side that keeps the messages decide what the connection is for. */
  private async greet(link: Link, identity: string): Promise<void> {
    const { hello, replay } = await introduce(link, this.hello());
    if (!hello || hello.id === this.config.id || hello.isHub === this.isHub || this.stopped) return link.close();
    if (hello.v !== PROTOCOL) {
      if (!this.isHub && hello.id === this.config.hub?.id) this.setJoin('version');
      return link.close();
    }
    if (this.host) this.host.greet(link, identity, hello);
    else this.greetHub(link, identity, hello);
    replay();
  }

  private greetHub(link: Link, identity: string, hello: Hello): void {
    const { hub } = this.config;
    if (!hub || (hub.id && hub.id !== hello.id) || this.up) return link.close();
    const member = identity !== PAIR;
    if (!hub.id || hub.name !== hello.name || (member && hub.joined === false)) {
      this.config.hub = { ...hub, id: hello.id, name: hello.name.slice(0, 60), joined: member || hub.joined };
      this.save();
    }
    if (member) return this.connected(new Rpc(link, (m, p) => this.fromHub(m, p)));
    this.setJoin('waiting');
    const rpc = new Rpc(link, (method, p) => {
      if (method !== 'joined') return;
      const { key } = joinedSchema.parse(p, '');
      if (!key) return this.setJoin('refused');
      this.config.deviceKey = key;
      this.save();
      this.setJoin('searching');
    });
    rpc.onClose = () => {
      if (this.join === 'waiting') this.setJoin('searching');
      setTimeout(() => this.tick(), 200);
    };
  }

  /** Use an invitation. Resolves with this machine's own key, and who gave it. */
  private async takeKey(address: string, code: string): Promise<{ key: string; hub: Hello }> {
    let link: Link;
    try {
      link = await dialAt(address, INVITED, inviteKey(code));
    } catch (e) {
      if (!(e instanceof Rejected)) {
        throw new PublicError(
          'unreachable',
          `Không gọi được ${address}. Kiểm tra địa chỉ, và cổng ${PEER_PORT} (TCP) có mở trên máy đó không.`,
        );
      }
      if (e.reason === 'wrong') throw new PublicError('wrong_code', 'Mã mời không đúng. Kiểm tra lại từng ký tự.');
      throw new PublicError('no_invite', 'Mã mời đã hết hạn hoặc đã được dùng. Tạo mã mới bằng "parley hub invite" trên máy đó.');
    }
    // Even if this machine keeps messages now, here it comes as one that wants to join.
    const { hello, replay } = await introduce(link, { ...this.hello(), isHub: false });
    try {
      if (!hello) throw new PublicError('unreachable', `Máy ở ${address} không trả lời. Thử lại sau ít phút.`);
      if (hello.v !== PROTOCOL)
        throw new PublicError('version', `${hello.name} đang chạy phiên bản Parley khác. Hãy cập nhật cả hai máy.`);
      const key = await new Promise<string>((resolve, reject) => {
        const fail = () => {
          clearTimeout(timer);
          reject(new PublicError('no_invite', 'Máy đó không nhận mã mời này. Tạo mã mới rồi thử lại.'));
        };
        const timer = setTimeout(fail, JOIN_MS);
        const rpc = new Rpc(link, (method, p) => {
          const given = method === 'joined' ? joinedSchema.parse(p, '').key : undefined;
          if (!given) return;
          clearTimeout(timer);
          // The other side closes once it has heard this.
          setImmediate(() => resolve(given));
          return { groupKey: this.config.groupKey || undefined };
        });
        rpc.onClose = fail;
        replay();
      });
      return { key, hub: hello };
    } catch (e) {
      link.close();
      throw e;
    }
  }

  private setJoin(join: Join): void {
    this.join = join;
    this.onChange();
  }

  private connected(rpc: Rpc): void {
    this.up = rpc;
    rpc.onClose = () => {
      if (this.up !== rpc) return;
      this.up = null;
      this.agents.connect(null);
      if (!this.stopped) this.setJoin('searching');
    };
    this.setJoin('connected');
    this.agents.connect(rpc);
  }

  private fromHub(method: string, params: unknown): unknown {
    if (method === 'changed') return this.onChange();
    if (method === 'deliver') return this.agents.deliver(deliverySchema.parse(params, ''));
    if (method === 'moved') return this.follow(movedSchema.parse(params, ''));
    throw new PublicError('unknown_method', 'Unknown method.');
  }

  /** The messages went to another machine, which knows this one from the data it was given. */
  private follow(place: { id: string; name: string; address: string }): void {
    if (this.host) return;
    this.config.hub = { ...place, joined: true };
    this.save();
    this.leave();
    this.search();
  }
}

/** `host` or `host:port`. */
function checkAddress(raw: string): string {
  const address = raw.trim();
  if (!/^[\w.-]+(:\d{1,5})?$/.test(address)) throw new PublicError('address', 'Địa chỉ không hợp lệ, ví dụ 192.168.1.10');
  return address;
}
function dialAt(address: string, identity: string, key: Buffer): Promise<Link> {
  const [host, port] = address.split(':');
  return dial(host!, Number(port ?? PEER_PORT), identity, key);
}
