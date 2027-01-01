import { randomInt, scryptSync } from 'node:crypto';
import type { Socket } from 'node:net';
import tls from 'node:tls';
import type { Link } from './rpc.ts';

// A fresh key exchange per connection, authenticated by a key both sides already hold.
const TLS = { ciphers: 'ECDHE-PSK-CHACHA20-POLY1305', minVersion: 'TLSv1.2', maxVersion: 'TLSv1.2' } as const;
const MAX_LINE = 1 << 20;
const MAX_FAILURES = 10;
const FAILURE_WINDOW_MS = 60_000;

/** Who a connection says it is, apart from machines that are already in, which use their own id. */
export const PAIR = 'pair';
export const INVITED = 'invited';
/** What can be guessed: these stand for words that people type. A machine's own key is 256 random bits. */
const GUESSABLE = new Set([PAIR, INVITED]);

/** The password only proves a machine may ask to join. Deliberately slow to guess. */
export const groupKey = (password: string): Buffer => slowKey(password.normalize('NFC'), 'parley group v1');

/** No letters or digits that look alike. */
const CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTVWXYZ23456789';
/** Short enough to type, long enough that ten minutes of guessing get nowhere. */
export function newInviteCode(): string {
  const code = Array.from({ length: 8 }, () => CODE_ALPHABET[randomInt(CODE_ALPHABET.length)]).join('');
  return `${code.slice(0, 4)}-${code.slice(4)}`;
}
export const inviteKey = (code: string): Buffer => slowKey(code.toUpperCase().replace(/[^A-Z0-9]/g, ''), 'parley invite v1');

const slowKey = (secret: string, salt: string): Buffer =>
  scryptSync(secret, salt, 32, { N: 2 ** 15, r: 8, p: 1, maxmem: 64 << 20 });

/** The other side is there, but does not accept our key. */
export class Rejected extends Error {
  /** `unknown`: it has no key for who we say we are. `wrong`: it has another one. */
  readonly reason: 'unknown' | 'wrong';
  constructor(reason: 'unknown' | 'wrong') {
    super(`Rejected: ${reason}`);
    this.reason = reason;
  }
}

function socketLink(socket: Socket): Link {
  const link: Link = {
    send: (m) => void (socket.writable && socket.write(`${JSON.stringify(m)}\n`)),
    close: () => socket.destroy(),
    onMessage: () => {},
    onClose: () => {},
  };
  let buffer = '';
  socket.setEncoding('utf8').setNoDelay(true);
  socket.on('data', (chunk: string) => {
    buffer += chunk;
    for (let end = buffer.indexOf('\n'); end >= 0; end = buffer.indexOf('\n')) {
      const line = buffer.slice(0, end);
      buffer = buffer.slice(end + 1);
      try {
        link.onMessage(JSON.parse(line));
      } catch {
        return socket.destroy();
      }
    }
    if (buffer.length > MAX_LINE) socket.destroy();
  });
  socket.on('error', () => {}).on('close', () => link.onClose());
  return link;
}

export function listen(
  port: number,
  host: string,
  keyFor: (identity: string) => Buffer | null,
  onLink: (link: Link, identity: string) => void,
): Promise<{ port: number; close: () => void }> {
  const clients = new WeakMap<object, { identity: string; ip: string }>();
  const failures = new Map<string, { count: number; since: number }>();
  const blocked = (ip: string) => {
    const f = failures.get(ip);
    if (f && Date.now() - f.since > FAILURE_WINDOW_MS) failures.delete(ip);
    return (failures.get(ip)?.count ?? 0) >= MAX_FAILURES;
  };
  const server = tls.createServer(
    {
      ...TLS,
      handshakeTimeout: 8000,
      pskCallback: (socket, identity) => {
        const ip = plainIp(socket.remoteAddress);
        clients.set(socket, { identity, ip });
        // Machines that are already in must not suffer: many can share one address, as behind Docker or a router.
        if (GUESSABLE.has(identity) && blocked(ip)) return null;
        return keyFor(identity) as NodeJS.ArrayBufferView | null;
      },
    },
    (socket) => onLink(socketLink(socket), clients.get(socket)?.identity ?? ''),
  );
  server.on('tlsClientError', (_e, socket) => {
    const client = clients.get(socket);
    if (!client || !GUESSABLE.has(client.identity)) return;
    const f = failures.get(client.ip) ?? { count: 0, since: Date.now() };
    f.count++;
    failures.set(client.ip, f);
  });
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, host, () =>
      resolve({
        port: (server.address() as { port: number }).port,
        close: () => server.close(),
      }),
    );
  });
}

const plainIp = (ip: string | undefined) => (ip ?? '').replace(/^::ffff:/, '');

/** Fails with `Rejected` when the other side answers but does not know or accept the key. */
export function dial(host: string, port: number, identity: string, key: Buffer): Promise<Link> {
  return new Promise((resolve, reject) => {
    const socket = tls.connect({
      ...TLS,
      host,
      port,
      checkServerIdentity: () => undefined,
      pskCallback: () => ({ psk: key as NodeJS.ArrayBufferView, identity }),
    });
    const timer = setTimeout(() => socket.destroy(new Error('timeout')), 5000);
    socket.once('error', (e) => {
      clearTimeout(timer);
      const code = 'code' in e ? String(e.code) : '';
      reject(code.startsWith('ERR_SSL') ? new Rejected(code.includes('UNKNOWN_PSK') ? 'unknown' : 'wrong') : e);
    });
    socket.once('secureConnect', () => {
      clearTimeout(timer);
      resolve(socketLink(socket));
    });
  });
}
