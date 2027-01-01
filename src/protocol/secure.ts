import { scryptSync } from 'node:crypto';
import type { Socket } from 'node:net';
import tls from 'node:tls';
import type { Link } from './rpc.ts';

// A fresh key exchange per connection, authenticated by a key both sides already hold.
const TLS = { ciphers: 'ECDHE-PSK-CHACHA20-POLY1305', minVersion: 'TLSv1.2', maxVersion: 'TLSv1.2' } as const;
const MAX_LINE = 1 << 20;
const MAX_FAILURES = 10;
const FAILURE_WINDOW_MS = 60_000;

export const PAIR = 'pair';

/** The password only proves a machine may ask to join. Deliberately slow to guess. */
export const groupKey = (password: string): Buffer =>
  scryptSync(password.normalize('NFC'), 'parley group v1', 32, { N: 2 ** 15, r: 8, p: 1, maxmem: 64 << 20 });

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
  onLink: (link: Link, identity: string, address: string) => void,
): Promise<{ port: number; close: () => void }> {
  const identities = new WeakMap<object, string>();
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
        identities.set(socket, identity);
        return keyFor(identity) as NodeJS.ArrayBufferView | null;
      },
    },
    (socket) => onLink(socketLink(socket), identities.get(socket) ?? '', plainIp(socket.remoteAddress)),
  );
  server.on('connection', (socket: Socket) => {
    if (blocked(plainIp(socket.remoteAddress))) socket.destroy();
  });
  server.on('tlsClientError', (_e, socket) => {
    const ip = plainIp(socket.remoteAddress);
    const f = failures.get(ip) ?? { count: 0, since: Date.now() };
    f.count++;
    failures.set(ip, f);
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
      reject(e);
    });
    socket.once('secureConnect', () => {
      clearTimeout(timer);
      resolve(socketLink(socket));
    });
  });
}
