import { createHash, timingSafeEqual } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { fileURLToPath } from 'node:url';
import type { Daemon } from '../node/daemon.ts';
import { PublicError } from '../protocol/rpc.ts';

const MAX_BODY = 2 << 20;
const PAGE = new URL('../../dist-web/', import.meta.url);
const TYPES: Record<string, string> = {
  html: 'text/html; charset=utf-8',
  js: 'text/javascript',
  css: 'text/css',
  woff2: 'font/woff2',
};
const CSP =
  "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; font-src 'self'; connect-src 'self'; img-src 'self' data:; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";

const digest = (s: string) => createHash('sha256').update(s).digest();

async function body(req: IncomingMessage): Promise<any> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const c of req) {
    size += c.length;
    if (size > MAX_BODY) throw new PublicError('too_large', 'Request is too large.');
    chunks.push(c);
  }
  try {
    const v = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
    if (v && typeof v === 'object') return v;
  } catch {
    // Answered below.
  }
  throw new PublicError('bad_json', 'Request is not valid JSON.');
}

/** What only the running program can do for itself. */
export interface System {
  state(): Promise<{ build: string; background: boolean; autostart: boolean }>;
  setAutostart(on: boolean): Promise<void>;
  quit(): void;
}

/** The page, the hooks and MCP of this machine. Only ever listens on 127.0.0.1. */
export function createLocalServer(daemon: Daemon, system?: System): Server {
  const token = digest(daemon.config.token);
  const matches = (given: string | undefined) => timingSafeEqual(digest(given ?? ''), token);
  const pages = new Set<ServerResponse>();
  let nudged = false;
  daemon.onChange = () => {
    if (nudged) return;
    nudged = true;
    setTimeout(() => {
      nudged = false;
      for (const res of pages) res.write('data: changed\n\n');
    }, 60);
  };

  async function api(method: string, p: any): Promise<unknown> {
    switch (method) {
      case 'state': {
        const status = daemon.status();
        const group = await daemon.ask('ui.state', {}).catch((e) => {
          if (e instanceof PublicError && e.code === 'offline') return null;
          throw e;
        });
        return { ...status, group };
      }
      case 'tools':
        return daemon.installer.state();
      case 'setup.group':
        return daemon.setGroup(String(p.name ?? ''), String(p.password ?? ''));
      case 'setup.hub':
        return daemon.chooseHub({ self: p.self === true, id: p.id, address: p.address });
      case 'setup.peer':
        return daemon.addPeer(String(p.address ?? ''));
      case 'setup.tool':
        if (p.tool !== 'claude' && p.tool !== 'codex') throw new PublicError('tool', 'Unknown tool.');
        return p.on ? daemon.installer.connect(p.tool) : daemon.installer.disconnect(p.tool);
      case 'system':
        return system?.state();
      case 'system.autostart':
        return system?.setAutostart(p.on === true);
      case 'system.quit':
        return system?.quit();
      default:
        // Agent calls carry a session, and must come through /mcp.
        if (!method.startsWith('ui.')) throw new PublicError('unknown_method', 'Unknown method.');
        return daemon.ask(method, p);
    }
  }

  return createServer((req, res) => {
    const reply = (status: number, data: unknown) => {
      if (res.headersSent || res.destroyed) return;
      res.writeHead(status, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(data));
    };
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Referrer-Policy', 'no-referrer');
    void (async () => {
      const port = (req.socket.localPort ?? 0).toString();
      const host = req.headers.host ?? '';
      // Stops other sites from reaching this server under a name of their own.
      if (host !== `127.0.0.1:${port}` && host !== `localhost:${port}`) return reply(403, {});
      const url = new URL(req.url ?? '/', `http://${host}`);
      const path = url.pathname;

      if (path === '/hook' || path === '/mcp') {
        if (req.method !== 'POST' || !matches(/^Bearer (\S+)$/.exec(req.headers.authorization ?? '')?.[1])) return reply(401, {});
        const data = await body(req);
        if (path === '/hook') return daemon.claude.hook(data, res);
        if (!String(data.method).startsWith('agent.')) throw new PublicError('unknown_method', 'Unknown method.');
        return reply(200, { result: await daemon.ask(data.method, data.params) });
      }

      if (req.method === 'GET' && url.searchParams.has('key')) {
        if (!matches(url.searchParams.get('key')!)) return reply(401, {});
        res.setHeader('Set-Cookie', `parley=${daemon.config.token}; HttpOnly; SameSite=Strict; Path=/; Max-Age=31536000`);
        res.writeHead(302, { Location: '/' });
        return res.end();
      }
      if (req.method === 'GET' && !path.startsWith('/api/')) {
        const name = path === '/' ? 'index.html' : path.slice(1);
        const type = TYPES[name.split('.').at(-1)!];
        if (!/^[\w-]+\.\w+$/.test(name) || !type) return reply(404, {});
        let file: Buffer;
        try {
          file = readFileSync(fileURLToPath(new URL(name, PAGE)));
        } catch {
          return reply(404, {});
        }
        res.setHeader('Content-Security-Policy', CSP);
        res.writeHead(200, { 'Content-Type': type });
        return res.end(file);
      }

      const cookie = /(?:^|;\s*)parley=([\w-]+)/.exec(req.headers.cookie ?? '')?.[1];
      if (!matches(cookie)) throw new PublicError('unauthorized', 'Hãy mở lại Parley từ terminal: npx parley-hub');
      if (req.method === 'GET' && path === '/api/events') {
        res.writeHead(200, { 'Content-Type': 'text/event-stream' });
        res.write('data: changed\n\n');
        pages.add(res);
        const beat = setInterval(() => res.write(': \n\n'), 20_000);
        res.on('close', () => (clearInterval(beat), pages.delete(res)));
        return;
      }
      if (req.method !== 'POST') return reply(404, {});
      const origin = req.headers.origin;
      if (origin && origin !== `http://${host}`) return reply(403, {});
      reply(200, { result: (await api(path.slice('/api/'.length), await body(req))) ?? null });
    })().catch((e: unknown) => {
      if (e instanceof PublicError)
        return reply(e.code === 'unauthorized' ? 401 : 400, { error: { code: e.code, message: e.message } });
      console.error(e);
      reply(500, { error: { code: 'internal', message: 'Parley gặp lỗi. Xem chi tiết trong terminal.' } });
    });
  });
}
