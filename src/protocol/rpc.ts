import { PublicError } from './errors.ts';

/** A connection that carries JSON messages, over a socket or within one process. */
export interface Link {
  send(message: unknown): void;
  close(): void;
  onMessage: (message: unknown) => void;
  onClose: () => void;
}

export type Handler = (method: string, params: unknown) => unknown;

/** What comes over a link, before anything about it is known to be true. */
interface Packet {
  id?: unknown;
  method?: unknown;
  params?: unknown;
  result?: unknown;
  error?: { code?: unknown; message?: unknown };
}

/** Two connected links, so the hub's own machine runs the same code as any other. */
export function linkPair(): [Link, Link] {
  const make = (): Link => ({ send: () => {}, close: () => {}, onMessage: () => {}, onClose: () => {} });
  const [a, b] = [make(), make()];
  let open = true;
  const close = () => {
    if (!open) return;
    open = false;
    setImmediate(() => {
      a.onClose();
      b.onClose();
    });
  };
  for (const [from, to] of [
    [a, b],
    [b, a],
  ] as const) {
    from.send = (m) => {
      const copy = JSON.stringify(m);
      setImmediate(() => open && to.onMessage(JSON.parse(copy)));
    };
    from.close = close;
  }
  return [a, b];
}

/** Requests and replies in both directions over one link. */
export class Rpc {
  onClose: () => void = () => {};
  lastHeard = Date.now();
  private readonly link: Link;
  private readonly waiting = new Map<
    number,
    { resolve: (v: unknown) => void; reject: (e: Error) => void; timer: NodeJS.Timeout }
  >();
  private next = 1;
  private closed = false;

  constructor(link: Link, handler: Handler) {
    this.link = link;
    link.onMessage = (raw) => {
      this.lastHeard = Date.now();
      if (typeof raw !== 'object' || raw === null) return;
      const m: Packet = raw;
      if (typeof m.method === 'string') void this.serve(m.id, m.method, m.params ?? {}, handler);
      else this.settle(m);
    };
    link.onClose = () => this.end();
  }

  call(method: string, params: unknown = {}, timeoutMs = 15_000): Promise<unknown> {
    if (this.closed) return Promise.reject(new PublicError('offline', 'Not connected.'));
    const id = this.next++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.waiting.delete(id);
        reject(new PublicError('timeout', 'The other machine did not answer in time.'));
      }, timeoutMs);
      this.waiting.set(id, { resolve, reject, timer });
      this.link.send({ id, method, params });
    });
  }

  notify(method: string, params: unknown = {}): void {
    if (!this.closed) this.link.send({ method, params });
  }

  close(): void {
    this.link.close();
    this.end();
  }

  private async serve(id: unknown, method: string, params: unknown, handler: Handler): Promise<void> {
    let reply: object;
    try {
      reply = { result: (await handler(method, params)) ?? null };
    } catch (e) {
      if (!(e instanceof PublicError)) console.error(e);
      reply = {
        error: e instanceof PublicError ? { code: e.code, message: e.message } : { code: 'internal', message: 'Internal error.' },
      };
    }
    if (id !== undefined && !this.closed) this.link.send({ id, ...reply });
  }

  private settle(m: Packet): void {
    const id = Number(m.id);
    const w = this.waiting.get(id);
    if (!w) return;
    this.waiting.delete(id);
    clearTimeout(w.timer);
    if (m.error) w.reject(new PublicError(String(m.error.code), String(m.error.message)));
    else w.resolve(m.result);
  }

  private end(): void {
    if (this.closed) return;
    this.closed = true;
    for (const w of this.waiting.values()) {
      clearTimeout(w.timer);
      w.reject(new PublicError('offline', 'The connection closed.'));
    }
    this.waiting.clear();
    this.onClose();
  }
}
