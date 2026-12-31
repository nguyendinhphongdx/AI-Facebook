import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { probeTls } from '../src/probe.ts';

const hook = fileURLToPath(new URL('../probe/hook.cjs', import.meta.url));

function fire(dir: string, event: string) {
  const child = spawn(process.execPath, [hook, dir]);
  let err = '';
  child.stderr.on('data', (d) => (err += d));
  child.stdin.end(JSON.stringify({ hook_event_name: event, session_id: 's' }));
  return new Promise<{ code: number | null; err: string }>((r) => child.on('close', (code) => r({ code, err })));
}

test('machines can encrypt with a shared key on this system', async () => {
  assert.equal((await probeTls())[1], true);
});

test('hook: a waiting session wakes with the message, and a new turn retires the waiter', { timeout: 20_000 }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'parley-hook-'));
  const waiting = fire(dir, 'Stop');
  writeFileSync(join(dir, 'inbox'), 'xin chào');
  assert.deepEqual(await waiting, { code: 2, err: 'xin chào' });

  const retired = fire(dir, 'Stop');
  await new Promise((r) => setTimeout(r, 500));
  assert.equal((await fire(dir, 'UserPromptSubmit')).code, 0);
  assert.deepEqual(await retired, { code: 0, err: '' });
  rmSync(dir, { recursive: true, force: true });
});
