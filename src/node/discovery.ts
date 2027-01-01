import { createSocket, type Socket } from 'node:dgram';
import { ipv4 } from '../platform.ts';
import { boolean, type Infer, integer, object, optional, string } from '../protocol/schema.ts';

/** A hint that a machine is at an address. Nothing in it is trusted: identity is proven when connecting. */
export interface Peer {
  id: string;
  name: string;
  os: string;
  port: number;
  isHub: boolean;
  hubId: string | null;
  address: string;
  seen: number;
}

export type Beacon = Omit<Peer, 'address' | 'seen'>;

const APP = 'parley/2';
const EVERY_MS = 3000;
const FRESH_MS = 15_000;
const MAX_PEERS = 200;

const beacon = object({
  app: string(),
  id: string({ min: 1, max: 64 }),
  name: string(),
  os: string(),
  port: integer(1, 65_535),
  isHub: boolean,
  hubId: optional(string({ max: 64 })),
  reply: optional(boolean),
});

export class Discovery {
  private readonly found = new Map<string, Peer>();
  private readonly describe: () => Beacon;
  private readonly port: number;
  private socket: Socket | null = null;
  private timer: NodeJS.Timeout | undefined;

  constructor(port: number, describe: () => Beacon) {
    this.port = port;
    this.describe = describe;
  }

  start(): Promise<boolean> {
    return new Promise((resolve) => {
      const socket = createSocket({ type: 'udp4', reuseAddr: true });
      socket.on('error', () => {
        this.stop();
        resolve(false); // Typing an address still works.
      });
      socket.on('message', (raw, from) => this.hear(raw, from.address, from.port));
      socket.bind(this.port, () => {
        socket.setBroadcast(true);
        this.socket = socket;
        this.shout();
        this.timer = setInterval(() => this.shout(), EVERY_MS);
        resolve(true);
      });
    });
  }

  stop(): void {
    clearInterval(this.timer);
    this.socket?.close();
    this.socket = null;
  }

  peers(): Peer[] {
    for (const [id, p] of this.found) if (Date.now() - p.seen > FRESH_MS) this.found.delete(id);
    return [...this.found.values()];
  }

  private send(address: string, port: number, reply: boolean): void {
    this.socket?.send(JSON.stringify({ app: APP, ...this.describe(), reply }), port, address, () => {});
  }

  private shout(): void {
    // macOS often needs each card's own broadcast address, not just the general one.
    for (const address of new Set(['255.255.255.255', ...ipv4().map((i) => i.broadcast)])) this.send(address, this.port, false);
  }

  private hear(raw: Buffer, address: string, port: number): void {
    let b: Infer<typeof beacon>;
    try {
      b = beacon.parse(JSON.parse(raw.toString('utf8')), '');
    } catch {
      return; // Another program, or another version.
    }
    if (b.app !== APP || b.id === this.describe().id) return;
    if (this.found.size >= MAX_PEERS && !this.found.has(b.id)) return;
    this.found.set(b.id, {
      id: b.id,
      name: b.name.slice(0, 60),
      os: b.os.slice(0, 20),
      port: b.port,
      isHub: b.isHub,
      hubId: b.hubId ?? null,
      address,
      seen: Date.now(),
    });
    // Answer directly: firewalls usually let a reply in where they block a broadcast.
    if (!b.reply) this.send(address, port, true);
  }
}
