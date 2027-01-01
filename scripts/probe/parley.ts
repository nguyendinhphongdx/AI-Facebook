import { spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { until } from './terminal.ts';
import type { Check, Workspace } from './workspace.ts';

/** Parley itself, as a person would use it: connect a tool, open its window, write to it and read the answer. */
export async function probeParley(
  w: Workspace,
  tool: string,
  openWindow: () => ReturnType<Workspace['window']>,
): Promise<Check[]> {
  const home = join(w.home, 'parley');
  const port = await freePort();
  const cli = fileURLToPath(new URL('../../src/cli.ts', import.meta.url));
  const parley = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', cli, '--no-open', '--port', String(port)], {
    env: { ...w.env, PARLEY_HOME: home },
    stdio: 'ignore',
  });
  try {
    const token = await until(() => tokenIn(home), 10_000);
    const api = async (method: string, input: object = {}) => {
      const res = await fetch(`http://127.0.0.1:${port}/api/${method}`, {
        method: 'POST',
        body: JSON.stringify(input),
        headers: { Cookie: `parley=${token}` },
      });
      const data = (await res.json()) as any;
      if (!res.ok) throw new Error(data.error.message);
      return data.result;
    };
    await api('setup.group', { name: 'Probe', password: 'mat khau thu nghiem' });
    await api('setup.hub', { self: true });
    await api('setup.tool', { tool, on: true });
    const t = openWindow();
    try {
      const account = await eventually(async () => (await api('state')).group.accounts.find((a: any) => a.status === 'idle'));
      if (account) await api('messages.send', { account: account.id, text: 'SAY: through-parley' });
      const answered = await eventually(
        async () =>
          account &&
          (await api('conversations.get', { account: account.id })).some((m: any) => m.text.includes('ANSWER(through-parley)')),
      );
      return [
        { name: 'Parley thấy cửa sổ vừa mở', ok: !!account },
        { name: 'Nhắn từ trang Parley, câu trả lời về đúng chỗ', ok: !!answered },
      ];
    } finally {
      await t.close();
    }
  } finally {
    parley.kill();
  }
}

function tokenIn(home: string): string | null {
  try {
    return JSON.parse(readFileSync(join(home, 'local.json'), 'utf8')).token;
  } catch {
    return null; // Still starting.
  }
}

async function eventually<T>(fn: () => Promise<T>, ms = 15_000): Promise<T | null> {
  for (const end = Date.now() + ms; Date.now() < end; await sleep(150)) {
    const v = await fn();
    if (v) return v;
  }
  return null;
}

/** One that was free a moment ago. The port between machines stays the usual one, which only one Parley can have. */
const freePort = (): Promise<number> =>
  new Promise((resolve) => {
    const s = createServer().listen(0, '127.0.0.1', () => {
      const { port } = s.address() as { port: number };
      s.close(() => resolve(port));
    });
  });
