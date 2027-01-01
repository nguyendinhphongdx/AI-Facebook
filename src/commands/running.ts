import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { SystemState } from '../local/page.ts';
import type { Input, Method, Output } from '../protocol/contract.ts';
import { wait } from './wait.ts';

/** The Parley that runs on this machine now, in another process. */
export interface Running {
  url: string;
  /** Null when it is too old to say. */
  build: string | null;
  ask<M extends Method>(method: M, input: Input<M>): Promise<Output<M>>;
  /** What concerns that machine alone. */
  local<T>(method: string, input?: object): Promise<T>;
  quit(): Promise<void>;
}

const QUICK_MS = 2000;
/** Copying a large group takes a while. */
const SLOW_MS = 120_000;

export const localFile = (home: string) => join(home, 'local.json');

export async function findRunning(home: string): Promise<Running | null> {
  let port: number;
  let token: string;
  try {
    ({ port, token } = JSON.parse(readFileSync(localFile(home), 'utf8')));
  } catch {
    return null; // Never ran, or not any more.
  }
  const post = (method: string, input: object, timeoutMs: number) =>
    fetch(`http://127.0.0.1:${port}/api/${method}`, {
      method: 'POST',
      body: JSON.stringify(input),
      headers: { Cookie: `parley=${token}` },
      signal: AbortSignal.timeout(timeoutMs),
    });
  const local = async <T>(method: string, input: object = {}): Promise<T> => {
    const res = await post(method, input, SLOW_MS);
    const data = (await res.json()) as { result: T; error?: { message: string } };
    if (!res.ok) throw new Error(data.error?.message ?? 'Parley không trả lời được.');
    return data.result;
  };
  const first = await post('system', {}, QUICK_MS).catch(() => null);
  if (!first || first.status === 401 || first.status === 403) return null; // Something else has the port.
  const build = first.ok ? ((await first.json()) as { result: SystemState }).result.build : null;
  return {
    url: `http://127.0.0.1:${port}/?key=${token}`,
    build,
    ask: (method, input) => local(method, input),
    local,
    quit: async () => {
      if (!build) throw new Error('Đang có bản Parley cũ chạy ở cửa sổ terminal khác. Hãy tắt nó bằng Ctrl+C rồi chạy lại.');
      await post('system.quit', {}, QUICK_MS);
      for (let i = 0; i < 40; i++) {
        await wait(200);
        const answers = await post('system', {}, QUICK_MS).then(
          () => true,
          () => false,
        );
        if (!answers) return;
      }
      throw new Error('Bản Parley đang chạy không chịu tắt.');
    },
  };
}
