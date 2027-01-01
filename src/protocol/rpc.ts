/** A connection that carries JSON messages, over a socket or within one process. */
export interface Link {
  send(message: unknown): void;
  close(): void;
  onMessage: (message: any) => void;
  onClose: () => void;
}

/** An error whose code and message are safe to show on another machine. */
export class PublicError extends Error {
  readonly code: string;
  constructor(code: string, message: string) {
    super(message);
    this.code = code;
  }
}

export type Handler = (method: string, params: any) => unknown;

/** Two connected links, so the hub's own machine runs the same code as any other. */
export function linkPair(): [Link, Link] {
  const make = (): Link => ({ send: () => {}, close: () => {}, onMessage: () => {}, onClose: () => {} });
  const [a, b] = [make(), make()];
  let open = true;
  const close = () => {
    if (!open) return;
    open = false;
    setImmediate(() => (a.onClose(), b.onClose()));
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
  private readonly waiting = new Map<number, { resolve: (v: any) => void; reject: (e: Error) => void; timer: NodeJS.Timeout }>();
  private next = 1;
  private closed = false;

  constructor(link: Link, handler: Handler) {
    this.link = link;
    link.onMessage = (m) => {
      this.lastHeard = Date.now();
      if (typeof m?.method === 'string') void this.serve(m, handler);
      else this.settle(m);
    };
    link.onClose = () => this.end();
  }

  call<T = any>(method: string, params: unknown = {}, timeoutMs = 15_000): Promise<T> {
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

  private async serve(m: { id?: number; method: string; params: unknown }, handler: Handler): Promise<void> {
    let reply: object;
    try {
      reply = { result: (await handler(m.method, m.params ?? {})) ?? null };
    } catch (e) {
      if (!(e instanceof PublicError)) console.error(e);
      reply = {
        error: e instanceof PublicError ? { code: e.code, message: e.message } : { code: 'internal', message: 'Internal error.' },
      };
    }
    if (m.id !== undefined && !this.closed) this.link.send({ id: m.id, ...reply });
  }

  private settle(m: any): void {
    const w = this.waiting.get(m?.id);
    if (!w) return;
    this.waiting.delete(m.id);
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
