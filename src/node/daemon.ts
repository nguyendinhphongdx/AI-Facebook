import { join } from 'node:path';
import { ClaudeAdapter } from '../adapters/claude.ts';
import { CodexAdapter } from '../adapters/codex.ts';
import { Installer } from '../adapters/install.ts';
import type { Delivery } from '../adapters/prompt.ts';
import { Hub } from '../hub/hub.ts';
import { Store } from '../hub/store.ts';
import { ipv4, osName } from '../platform.ts';
import { type Link, linkPair, PublicError, Rpc } from '../protocol/rpc.ts';
import { dial, groupKey, listen, PAIR } from '../protocol/secure.ts';
import { type Config, loadConfig, saveConfig } from './config.ts';
import { Discovery } from './discovery.ts';

export const PROTOCOL = 2;
export const PEER_PORT = 8791;

interface Hello {
  v: number;
  id: string;
  name: string;
  os: string;
  isHub: boolean;
}

export interface Options {
  home: string;
  peerPort?: number;
  /** Null turns discovery off. */
  udpPort?: number | null;
  /** Tests bring their own agents. */
  watchCodex?: boolean;
}

type Join = 'none' | 'searching' | 'waiting' | 'refused' | 'connected' | 'version';

/** Everything Parley does on one machine. */
export class Daemon {
  readonly home: string;
  readonly config: Config;
  readonly claude = new ClaudeAdapter();
  readonly codex = new CodexAdapter();
  readonly installer: Installer;
  onChange: () => void = () => {};
  private readonly options: Options;
  private hub: Hub | null = null;
  /** The way to the hub, wherever it is. */
  private up: Rpc | null = null;
  private join: Join = 'none';
  private discovery: Discovery | null = null;
  private listener: { port: number; close: () => void } | null = null;
  private readonly asking = new Map<string, Rpc>();
  private readonly dialing = new Set<string>();
  private readonly answers: { id: string; text: string }[] = [];
  private timers: NodeJS.Timeout[] = [];
  private syncing = false;
  private stopped = false;

  constructor(options: Options) {
    this.options = options;
    this.home = options.home;
    this.config = loadConfig(options.home);
    this.installer = new Installer(options.home);
    for (const a of [this.claude, this.codex]) {
      a.onChange = () => this.syncSoon();
      a.onAnswer = (id, text) => {
        this.answers.push({ id, text });
        void this.flushAnswers();
      };
    }
  }

  get peerPort(): number {
    return this.listener?.port ?? 0;
  }
  get isHub(): boolean {
    return this.config.hub?.id === this.config.id;
  }

  async start(): Promise<void> {
    if (this.options.watchCodex !== false) this.codex.start();
    if (this.config.groupKey) await this.network();
    if (this.isHub) this.startHub();
    this.timers.push(
      setInterval(() => this.tick(), 3000),
      setInterval(() => this.sync(), 30_000),
    );
    this.tick();
  }

  stop(): void {
    this.stopped = true;
    this.timers.forEach(clearInterval);
    this.codex.stop();
    this.discovery?.stop();
    this.listener?.close();
    this.up?.close();
    for (const rpc of this.asking.values()) rpc.close();
    this.hub?.stop();
  }

  // ---- setting up ----

  async setGroup(name: string, password: string): Promise<void> {
    if (!name.trim()) throw new PublicError('name', 'Hãy đặt tên cho máy này.');
    if (password.length < 10) throw new PublicError('password', 'Mật khẩu cần ít nhất 10 ký tự.');
    this.config.name = name.trim().slice(0, 60);
    this.config.groupKey = groupKey(password).toString('hex');
    this.save();
    await this.network();
  }

  /** Choose which machine keeps the messages: this one, one that was found, or an address. */
  chooseHub(choice: { self?: boolean; id?: string; address?: string }): void {
    if (!this.config.groupKey) throw new PublicError('password', 'Hãy đặt mật khẩu chung trước.');
    if (this.isHub && !choice.self && this.hub!.store.nodes().length > 1) {
      throw new PublicError('has_machines', 'Máy này đang giữ tin nhắn cho máy khác nên chưa đổi được.');
    }
    this.up?.close();
    this.up = null;
    this.hub?.stop();
    this.hub = null;
    this.config.deviceKey = '';
    if (choice.self) {
      this.config.hub = { id: this.config.id, name: this.config.name };
      this.startHub();
    } else {
      const peer = this.discovery?.peers().find((p) => p.id === choice.id);
      const address = choice.address?.trim();
      if (address && !/^[\w.-]+(:\d{1,5})?$/.test(address))
        throw new PublicError('address', 'Địa chỉ không hợp lệ, ví dụ 192.168.1.10');
      if (!peer && !address) throw new PublicError('machine', 'Không còn thấy máy này. Hãy mở Parley trên máy đó.');
      this.config.hub = peer
        ? { id: peer.id, name: peer.name, address: `${peer.address}:${peer.port}` }
        : { id: '', name: address!, address: address! };
      this.join = 'searching';
    }
    this.save();
    this.tick();
    this.onChange();
  }

  /** An address to try from this side, when the other side cannot reach us. */
  addPeer(address: string): void {
    const a = address.trim();
    if (!/^[\w.-]+(:\d{1,5})?$/.test(a)) throw new PublicError('address', 'Địa chỉ không hợp lệ, ví dụ 192.168.1.10');
    if (!this.config.peers.includes(a)) this.config.peers = [...this.config.peers, a].slice(-20);
    this.save();
    this.tick();
  }

  status() {
    return {
      id: this.config.id,
      name: this.config.name,
      os: osName(),
      addresses: ipv4().map((i) => i.address),
      hasPassword: !!this.config.groupKey,
      hub: this.config.hub,
      isHub: this.isHub,
      join: this.join,
      port: this.peerPort,
      peers: (this.discovery?.peers() ?? []).map(({ id, name, os, isHub, address }) => ({ id, name, os, isHub, address })),
    };
  }

  /** Ask the hub, for the page and for agents. */
  async ask(method: string, params: unknown): Promise<any> {
    if (!this.up)
      throw new PublicError(
        'offline',
        `Mất nối với ${this.config.hub?.name ?? 'máy giữ tin nhắn'}. Kiểm tra Parley đang mở trên máy đó.`,
      );
    return this.up.call(method, params, 60_000);
  }

  // ---- network ----

  private save(): void {
    saveConfig(this.home, this.config);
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
    if (identity === PAIR) return this.config.groupKey ? Buffer.from(this.config.groupKey, 'hex') : null;
    if (this.hub) return this.hub.store.nodeKey(identity);
    return identity === this.config.id && this.config.deviceKey ? Buffer.from(this.config.deviceKey, 'hex') : null;
  }

  private startHub(): void {
    const store = new Store(join(this.home, 'group.db'));
    store.registerSelf(this.config.id, this.config.name, osName());
    this.hub = new Hub(store);
    this.hub.onApprove = (id, key) => {
      const rpc = this.asking.get(id);
      if (!rpc) return;
      this.asking.delete(id);
      // Closing right away could cut the message off.
      void rpc
        .call('joined', { key: key?.toString('hex') ?? null }, 5000)
        .catch(() => {})
        .finally(() => rpc.close());
    };
    const [mine, hubs] = linkPair();
    const local = new Rpc(hubs, (m, p) => this.hub!.handle(this.config.id, m, p));
    this.hub.attach(this.config.id, local, this.config.name);
    this.connected(new Rpc(mine, (m, p) => this.fromHub(m, p)));
  }

  private tick(): void {
    if (this.stopped || !this.config.groupKey) return;
    if (this.up && !this.isHub) {
      // A machine that went to sleep leaves a connection that looks open.
      if (Date.now() - this.up.lastHeard > 12_000) this.up.close();
      else this.up.call('ping', {}, 8000).catch(() => {});
    }
    const peers = this.discovery?.peers() ?? [];
    if (this.hub) {
      const known = new Map(this.hub.store.nodes().map((n) => [n.id, n]));
      for (const p of peers) {
        if (p.hubId !== this.config.id || this.hub.isConnected(p.id) || this.asking.has(p.id)) continue;
        this.reach(`${p.address}:${p.port}`, known.get(p.id)?.approved ? [p.id, PAIR] : [PAIR]);
      }
      const waiting = [...known.values()]
        .filter((n) => n.approved && n.id !== this.config.id && !this.hub!.isConnected(n.id))
        .map((n) => n.id);
      for (const address of this.config.peers) this.reach(address, [...waiting, PAIR]);
      return;
    }
    const { hub } = this.config;
    if (!hub || this.up || this.join === 'refused' || this.join === 'waiting' || this.join === 'version') return;
    const addresses = [
      ...peers.filter((p) => p.id === hub.id).map((p) => `${p.address}:${p.port}`),
      hub.address,
      ...this.config.peers,
    ];
    for (const a of new Set(addresses)) if (a) this.reach(a, [this.config.deviceKey ? this.config.id : PAIR]);
  }

  private reach(address: string, identities: string[]): void {
    if (this.dialing.has(address)) return;
    this.dialing.add(address);
    void (async () => {
      const [host, port] = address.split(':');
      for (const identity of identities) {
        const key = this.keyFor(identity);
        if (!key) continue;
        try {
          await this.greet(await dial(host!, Number(port ?? PEER_PORT), identity, key), identity);
          return;
        } catch {
          // Off, blocked, or not that machine. Another way or another try may work.
        }
      }
    })().finally(() => setTimeout(() => this.dialing.delete(address), 2000));
  }

  /** Both sides say who they are, then the hub decides what the connection is for. */
  private async greet(link: Link, identity: string): Promise<void> {
    const mine: Hello = { v: PROTOCOL, id: this.config.id, name: this.config.name, os: osName(), isHub: this.isHub };
    // What follows the greeting can arrive in the same packet, before anyone listens.
    const early: unknown[] = [];
    let closed = false;
    const hello = await new Promise<Hello | null>((resolve) => {
      const timer = setTimeout(() => resolve(null), 5000);
      link.onClose = () => (clearTimeout(timer), (closed = true), resolve(null));
      link.onMessage = (m) => {
        clearTimeout(timer);
        link.onMessage = (next) => void early.push(next);
        resolve(m?.hello ?? null);
      };
      link.send({ hello: mine });
    });
    const valid =
      hello &&
      typeof hello.id === 'string' &&
      typeof hello.name === 'string' &&
      hello.id !== this.config.id &&
      hello.isHub !== this.isHub;
    if (!valid || this.stopped) return link.close();
    if (hello.v !== PROTOCOL) {
      if (!this.isHub && hello.id === this.config.hub?.id) this.setJoin('version');
      return link.close();
    }
    if (this.hub) this.greetNode(link, identity, hello);
    else this.greetHub(link, identity, hello);
    for (const m of early) link.onMessage(m);
    if (closed) link.onClose();
  }

  private greetNode(link: Link, identity: string, hello: Hello): void {
    const hub = this.hub!;
    const name = hello.name.slice(0, 60);
    if (identity === PAIR) {
      this.asking.get(hello.id)?.close();
      const rpc = new Rpc(link, () => {
        throw new PublicError('not_approved', 'This machine is not in the group yet.');
      });
      rpc.onClose = () => this.asking.get(hello.id) === rpc && this.asking.delete(hello.id);
      this.asking.set(hello.id, rpc);
      hub.store.requestJoin(hello.id, name, String(hello.os).slice(0, 20));
      hub.changed();
      return;
    }
    if (identity !== hello.id) return link.close();
    hub.attach(hello.id, new Rpc(link, (m, p) => hub.handle(hello.id, m, p)), name);
  }

  private greetHub(link: Link, identity: string, hello: Hello): void {
    const { hub } = this.config;
    if (!hub || (hub.id && hub.id !== hello.id) || this.up) return link.close();
    if (!hub.id || hub.name !== hello.name) {
      this.config.hub = { ...hub, id: hello.id, name: hello.name.slice(0, 60) };
      this.save();
    }
    if (identity === PAIR) {
      if (this.config.deviceKey) return link.close();
      this.setJoin('waiting');
      const rpc = new Rpc(link, (method, p) => {
        if (method !== 'joined') return;
        if (typeof p.key === 'string' && /^[0-9a-f]{64}$/.test(p.key)) {
          this.config.deviceKey = p.key;
          this.save();
          this.setJoin('searching');
        } else this.setJoin('refused');
      });
      rpc.onClose = () => {
        if (this.join === 'waiting') this.setJoin('searching');
        setTimeout(() => this.tick(), 200);
      };
      return;
    }
    this.connected(new Rpc(link, (m, p) => this.fromHub(m, p)));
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
      if (!this.stopped) this.setJoin('searching');
    };
    this.setJoin('connected');
    this.sync();
    void this.flushAnswers();
  }

  // ---- agents ----

  private fromHub(method: string, p: any): unknown {
    if (method === 'changed') return this.onChange();
    if (method === 'deliver') return this.deliver(p);
    throw new PublicError('unknown_method', 'Unknown method.');
  }

  /** Overridden in tests. */
  deliver(d: Delivery): Promise<void> {
    return d.tool === 'claude' ? this.claude.deliver(d) : this.codex.deliver(d);
  }

  private syncSoon(): void {
    if (this.syncing) return;
    this.syncing = true;
    setTimeout(() => {
      this.syncing = false;
      this.sync();
    }, 50);
  }
  sync(): void {
    const sessions = [...this.claude.sessions(), ...this.codex.sessions()];
    this.up?.call('sessions', { sessions }).catch(() => {});
  }

  /** Answers wait here while the hub cannot be reached. */
  async flushAnswers(): Promise<void> {
    while (this.up && this.answers.length) {
      const next = this.answers[0]!;
      try {
        await this.up.call('answer', next);
      } catch (e) {
        if (e instanceof PublicError && (e.code === 'offline' || e.code === 'timeout')) return;
      }
      if (this.answers[0] === next) this.answers.shift();
    }
  }
}
