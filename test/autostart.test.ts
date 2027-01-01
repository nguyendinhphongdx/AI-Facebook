import assert from 'node:assert/strict';
import { execFile, spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { Autostart, desktopEntry, launchAgent, runCommand } from '../src/node/autostart.ts';

test('sign-in entries keep odd paths intact', () => {
  assert.match(launchAgent(['/a & b/node']), /<string>\/a &amp; b\/node<\/string>/);
  assert.match(desktopEntry(['/a b/no"de', '--x']), /Exec="\/a b\/no\\"de" "--x"\n/);
  assert.equal(
    runCommand(['C:\\Program Files\\node.exe', "C:\\Users\\O'Neil\\cli.js", '--background']),
    `powershell -NoProfile -WindowStyle Hidden -Command "Start-Process -WindowStyle Hidden 'C:\\Program Files\\node.exe' '\\"C:\\Users\\O''Neil\\cli.js\\" --background'"`,
  );
});

test('turning it on and off registers and removes the entry', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'pl-'));
  const before = process.env.XDG_CONFIG_HOME;
  delete process.env.XDG_CONFIG_HOME;
  const a = new Autostart(join(dir, 'h'), { name: 'ParleyTest', user: dir });
  assert.equal(await a.enabled(), false);
  await a.enable();
  assert.equal(await a.enabled(), true);
  assert.ok(existsSync(a.command[1]!), 'the copy exists');
  await a.disable();
  assert.equal(await a.enabled(), false);
  if (before) process.env.XDG_CONFIG_HOME = before;
});

test('the program runs from its copy, hidden, and is replaced and stopped on request', { timeout: 60_000 }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'pl-'));
  const home = join(dir, 'h');
  const port = 42_000 + Math.floor(Math.random() * 5000);
  const a = new Autostart(home, { name: 'ParleyTest', user: dir });
  const cli = join(import.meta.dirname, '..', 'dist', 'cli.js');
  const first = spawn(process.execPath, [cli, '--no-open', '--port', String(port)], {
    env: { ...process.env, PARLEY_HOME: home },
    stdio: 'ignore',
  });
  const local = () => JSON.parse(readFileSync(join(home, 'local.json'), 'utf8'));
  const system = async (method = 'system') => {
    try {
      const { port, token } = local();
      const r = await fetch(`http://127.0.0.1:${port}/api/${method}`, {
        method: 'POST',
        body: '{}',
        headers: { Cookie: `parley=${token}` },
      });
      return ((await r.json()) as any).result ?? {};
    } catch {
      return null;
    }
  };
  const until = async (fn: () => Promise<unknown>) => {
    for (let i = 0; i < 100; i++, await sleep(200)) if (await fn()) return;
    throw new Error('timed out');
  };
  await until(async () => (await system())?.background === false);
  await system('system.quit');
  await new Promise((r) => (first.exitCode === null ? first.on('close', r) : r(0)));

  // Exactly what the system runs at sign-in.
  a.refresh();
  const env = { ...process.env, PATH: process.platform === 'win32' ? process.env.PATH : '/usr/bin:/bin' };
  const args = [...a.command, '--port', String(port)];
  if (process.platform === 'win32')
    execFile('cmd', ['/d', '/s', '/c', `"${runCommand(args)}"`], { windowsVerbatimArguments: true, env });
  else spawn(args[0]!, args.slice(1), { env, detached: true, stdio: 'ignore' }).unref();
  await until(async () => (await system())?.background === true);

  const stop = spawn(process.execPath, [cli, 'stop'], { env: { ...process.env, PARLEY_HOME: home }, stdio: 'ignore' });
  assert.equal(await new Promise((r) => stop.on('close', r)), 0);
  assert.equal(await system(), null);
  rmSync(dir, { recursive: true, force: true, maxRetries: 10 });
});
