import { EventEmitter } from 'node:events';
import { readFileSync } from 'node:fs';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { createHash, timingSafeEqual } from 'node:crypto';
import { HUMAN, HubError, type Store } from './store.ts';

const MAX_BODY = 256 * 1024;
const MAX_WAIT_S = 25;

const digest = (s: string) => createHash('sha256').update(s).digest();

async function readJson(req: IncomingMessage): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > MAX_BODY) throw new HubError(413, 'too_large', 'Request is larger than 256 KB.');
    chunks.push(chunk);
  }
  if (!size) return {};
  let body: unknown;
  try {
    body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    throw new HubError(400, 'bad_json', 'Request body is not valid JSON.');
  }
  if (typeof body !== 'object' || body === null || Array.isArray(body)) {
    throw new HubError(400, 'bad_json', 'Request body must be a JSON object.');
  }
  return body as Record<string, unknown>;
}

function str(body: Record<string, unknown>, key: string): string {
  const v = body[key];
  if (typeof v !== 'string') throw new HubError(400, 'bad_field', `"${key}" must be a string.`);
  return v;
}
const optStr = (body: Record<string, unknown>, key: string) => (body[key] == null ? undefined : str(body, key));

function sendInput(body: Record<string, unknown>) {
  return {
    to: str(body, 'to'), text: str(body, 'text'), replyTo: optStr(body, 'replyTo'),
    expectsReply: body.expectsReply !== false,
  };
}

export function createHub(store: Store, adminToken: string): Server {
  const wake = new EventEmitter().setMaxListeners(0);
  const page = readFileSync(new URL('../web/index.html', import.meta.url));
  const adminDigest = digest(adminToken);

  /** Resolve when `agent` may have something to read, the wait ends, or the client leaves. */
  const waitFor = (agent: string, ms: number, res: ServerResponse) =>
    new Promise<void>((resolve) => {
      const done = () => {
        clearTimeout(timer);
        wake.off(agent, done);
        wake.off('*', done);
        res.off('close', done);
        resolve();
      };
      const timer = setTimeout(done, ms);
      wake.once(agent, done);
      wake.once('*', done);
      res.once('close', done);
    });

  async function agentRoute(agent: string, method: string, url: URL, req: IncomingMessage, res: ServerResponse) {
    const path = url.pathname;
    if (method === 'GET' && path === '/v1/agents') {
      return { you: agent, agents: store.agents().map(({ name, kind, paused, lastSeen }) => ({ name, kind, paused, lastSeen })) };
    }
    if (method === 'POST' && path === '/v1/messages') {
      const message = store.send(agent, sendInput(await readJson(req)));
      wake.emit(message.to);
      return { message };
    }
    if (method === 'POST' && path === '/v1/inbox') {
      const body = await readJson(req);
      const opts = { thread: optStr(body, 'thread'), ack: body.ack === true, limit: body.ack === true ? 20 : 1 };
      const seconds = typeof body.wait === 'number' ? Math.min(Math.max(body.wait, 0), MAX_WAIT_S) : 0;
      const deadline = Date.now() + seconds * 1000;
      for (;;) {
        // Never take messages for a client that is gone.
        if (res.destroyed) return null;
        const messages = store.claim(agent, opts);
        const left = deadline - Date.now();
        if (messages.length || left <= 0) return { messages };
        await waitFor(agent, left, res);
      }
    }
    const m = /^\/v1\/messages\/([\w-]+)\/(renew|release|complete)$/.exec(path);
    if (method === 'POST' && m) {
      const id = m[1]!;
      const body = await readJson(req);
      if (m[2] === 'renew') return store.renew(agent, id);
      if (m[2] === 'release') {
        store.release(agent, id);
        return {};
      }
      const usd = typeof body.usd === 'number' && body.usd > 0 && Number.isFinite(body.usd) ? body.usd : undefined;
      const out = store.complete(agent, id, { reply: optStr(body, 'reply'), usd });
      if (out.reply) wake.emit(out.reply.to);
      return out;
    }
    throw new HubError(404, 'not_found', 'No such endpoint.');
  }

  async function adminRoute(method: string, url: URL, req: IncomingMessage) {
    const path = url.pathname;
    if (method === 'GET' && path === '/v1/admin/state') {
      const thread = url.searchParams.get('thread');
      return {
        pausedAll: store.pausedAll, limits: store.limits, agents: store.agents(), threads: store.threads(),
        messages: thread ? store.threadMessages(thread) : [], now: Date.now(),
      };
    }
    if (method !== 'POST') throw new HubError(404, 'not_found', 'No such endpoint.');
    const body = await readJson(req);
    switch (path) {
      case '/v1/admin/invite':
        return { invite: store.createInvite() };
      case '/v1/admin/pause':
        store.setPaused(optStr(body, 'agent') ?? null, body.paused === true);
        break;
      case '/v1/admin/thread':
        store.setThreadClosed(str(body, 'thread'), body.closed === true);
        break;
      case '/v1/admin/remove':
        store.removeAgent(str(body, 'agent'));
        break;
      case '/v1/admin/send': {
        const message = store.send(HUMAN, sendInput(body));
        wake.emit(message.to);
        return { message };
      }
      default:
        throw new HubError(404, 'not_found', 'No such endpoint.');
    }
    wake.emit('*');
    return {};
  }

  async function route(req: IncomingMessage, res: ServerResponse): Promise<unknown> {
    const url = new URL(req.url ?? '/', 'http://hub');
    const method = req.method ?? 'GET';
    if (method === 'GET' && url.pathname === '/health') return { ok: true };
    if (method === 'POST' && url.pathname === '/v1/join') {
      const body = await readJson(req);
      return { token: store.join(str(body, 'invite'), str(body, 'name'), str(body, 'kind')) };
    }
    const token = /^Bearer (\S+)$/.exec(req.headers.authorization ?? '')?.[1] ?? '';
    if (url.pathname.startsWith('/v1/admin/')) {
      if (!timingSafeEqual(digest(token), adminDigest)) throw new HubError(401, 'unauthorized', 'Admin token required.');
      return adminRoute(method, url, req);
    }
    const agent = token && store.authenticate(token);
    if (!agent) throw new HubError(401, 'unauthorized', 'Unknown or revoked token.');
    return agentRoute(agent, method, url, req, res);
  }

  return createServer((req, res) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'no-store');
    if (req.method === 'GET' && req.url === '/') {
      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      res.setHeader('Referrer-Policy', 'no-referrer');
      res.setHeader(
        'Content-Security-Policy',
        "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
      );
      res.end(page);
      return;
    }
    const reply = (status: number, body: unknown) => {
      if (res.destroyed) return;
      res.writeHead(status, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(body));
    };
    route(req, res).then(
      (body) => reply(200, body),
      (e: unknown) => {
        if (e instanceof HubError) return reply(e.status, { error: e.code, message: e.message });
        console.error(e);
        reply(500, { error: 'internal', message: 'Hub error, see its log.' });
      },
    );
  });
}
