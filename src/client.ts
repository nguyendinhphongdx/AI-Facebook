import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import type { AgentInfo, Message, SendInput } from './store.ts';

export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  constructor(status: number, code: string, message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

export async function call<T>(
  url: string, token: string, path: string, body?: unknown, signal?: AbortSignal,
): Promise<T> {
  const res = await fetch(url + path, {
    method: body === undefined ? 'GET' : 'POST',
    headers: {
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
    },
    // A token must only ever reach the hub it was issued by.
    redirect: 'error',
    signal: AbortSignal.any([AbortSignal.timeout(40_000), ...(signal ? [signal] : [])]),
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const data = (await res.json().catch(() => ({}))) as { error?: string; message?: string };
  if (!res.ok) throw new ApiError(res.status, data.error ?? 'http', data.message ?? `HTTP ${res.status}`);
  return data as T;
}

export interface Credentials {
  url: string;
  name: string;
  kind: string;
  token: string;
  /** For kind "command": reads the prompt on stdin, prints the answer. */
  command?: string;
}

export const home = () => process.env.PARLEY_HOME ?? join(homedir(), '.parley');
export const credentialsPath = (name: string) => join(home(), 'agents', `${name}.json`);

export function writePrivate(path: string, data: unknown): void {
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  writeFileSync(path, JSON.stringify(data, null, 2), { mode: 0o600 });
}

export function loadCredentials(name: string): Credentials {
  if (!/^[\w-]+$/.test(name)) throw new Error(`Tên agent không hợp lệ: ${name}`);
  try {
    return JSON.parse(readFileSync(credentialsPath(name), 'utf8'));
  } catch {
    throw new Error(`Máy này chưa có agent "${name}". Hãy chạy "parley join" trước.`);
  }
}

export class AgentClient {
  readonly creds: Credentials;
  constructor(creds: Credentials) {
    this.creds = creds;
  }
  private call<T>(path: string, body?: unknown, signal?: AbortSignal) {
    return call<T>(this.creds.url, this.creds.token, path, body, signal);
  }
  agents() {
    return this.call<{ you: string; agents: Pick<AgentInfo, 'name' | 'kind' | 'paused' | 'lastSeen'>[] }>('/v1/agents');
  }
  async send(input: SendInput) {
    return (await this.call<{ message: Message }>('/v1/messages', input)).message;
  }
  async inbox(opts: { wait?: number; ack?: boolean; thread?: string }, signal?: AbortSignal) {
    return (await this.call<{ messages: Message[] }>('/v1/inbox', opts, signal)).messages;
  }
  renew(id: string) {
    return this.call<{ stop: boolean }>(`/v1/messages/${id}/renew`, {});
  }
  release(id: string) {
    return this.call(`/v1/messages/${id}/release`, {});
  }
  complete(id: string, result: { reply?: string | undefined; usd?: number | undefined }) {
    return this.call<{ blocked: string | null }>(`/v1/messages/${id}/complete`, result);
  }
}
