import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { Scripts } from '../src/adapters/scripts.ts';
import { createLocalServer } from '../src/local/server.ts';
import { Daemon } from '../src/node/daemon.ts';

const cleanup: (() => unknown)[] = [];
after(async () => {
  for (const f of cleanup.reverse()) await f();
});

async function until<T>(what: string, fn: () => T | Promise<T>, ms = 15_000): Promise<NonNullable<T>> {
  for (const end = Date.now() + ms; Date.now() < end; await sleep(40)) {
    const v = await fn();
    if (v) return v;
  }
  throw new Error(`Timed out: ${what}`);
}

/** How Claude Code 2.1.358 passes on what a hook said when it woke the window. */
const asShown = (said: string) =>
  `<task-notification>\n<summary>Stop hook feedback</summary>\n</task-notification>\n<system-reminder>\nStop hook blocking error from command "Stop": ${said}\n</system-reminder>`;

async function machine(udpPort: number | null = null, home = mkdtempSync(join(tmpdir(), 'parley-'))) {
  const daemon = new Daemon({ home, peerPort: 0, udpPort, watchWindows: false });
  new Scripts(home).refresh();
  const server = createLocalServer(daemon);
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const port = (server.address() as AddressInfo).port;
  writeFileSync(join(home, 'local.json'), JSON.stringify({ port, token: daemon.config.token }));
  await daemon.start();
  let running = true;
  const stop = () => {
    if (!running) return;
    running = false;
    daemon.stop();
    server.closeAllConnections();
    server.close();
  };
  cleanup.push(() => {
    stop();
    rmSync(home, { recursive: true, force: true, maxRetries: 10 });
  });
  const api = async (method: string, params: object = {}) => {
    const res = await fetch(`http://127.0.0.1:${port}/api/${method}`, {
      method: 'POST',
      body: JSON.stringify(params),
      headers: { Cookie: `parley=${daemon.config.token}` },
    });
    const data: any = await res.json();
    if (!res.ok) throw new Error(data.error?.code ?? res.status);
    return data.result;
  };
  /** Run the real hook the way Claude Code does. */
  const hook = (event: string, session: string, more: object = {}, env: object = {}) => {
    const child = spawn(process.execPath, [join(home, 'bin', 'hook.cjs')], {
      env: { ...process.env, CLAUDE_CODE_ENTRYPOINT: 'cli', ...env },
    });
    let err = '';
    child.stderr.setEncoding('utf8').on('data', (d) => (err += d));
    child.stdin.end(JSON.stringify({ session_id: session, cwd: `/work/${session}`, hook_event_name: event, ...more }));
    cleanup.push(() => child.kill());
    return {
      child,
      done: new Promise<{ code: number | null; err: string }>((r) => child.on('close', (c) => r({ code: c, err }))),
    };
  };
  /** A pretend Claude window that answers every message with `reply`. */
  const window = (session: string, reply: (prompt: string) => string | Promise<string>) => {
    void (async () => {
      let waiter = hook('SessionStart', session);
      for (;;) {
        const { code, err } = await waiter.done;
        if (code !== 2) return;
        await hook('UserPromptSubmit', session, { prompt: asShown(err) }).done;
        waiter = hook('Stop', session, { last_assistant_message: await reply(err) });
      }
    })();
  };
  return { daemon, home, port, api, hook, window, stop };
}
type M = Awaited<ReturnType<typeof machine>>;

const PASSWORD = 'mat khau thu nghiem';
async function group(udp: number | null = null) {
  const hub = await machine(udp);
  await hub.api('setup.group', { name: 'Mac', password: PASSWORD });
  await hub.api('setup.hub', { self: true });
  const pc = await machine(udp);
  await pc.api('setup.group', { name: 'PC', password: PASSWORD });
  return { hub, pc };
}
async function letIn(hub: M, pc: M) {
  const need = await until('a machine asking to join', async () =>
    (await hub.api('state')).group.needs.find((n: any) => n.kind === 'machine'),
  );
  assert.equal(need.node.name, 'PC');
  assert.equal((await pc.api('state')).join, 'waiting');
  await hub.api('nodes.approve', { id: need.node.id });
  await until('the machine to connect', async () => (await pc.api('state')).join === 'connected');
}
const account = (m: M, handle: string) =>
  until(handle, async () => (await m.api('state')).group?.accounts.find((a: any) => a.handle === handle && a.status === 'idle'));

test('two machines join, and an agent on one asks an agent on the other through MCP', async () => {
  const { hub, pc } = await group();
  await pc.api('setup.hub', { address: `127.0.0.1:${hub.daemon.peerPort}` });
  await letIn(hub, pc);

  hub.window('api-server', () => 'done');
  pc.window('web-app', (p) => (p.includes('Đổi API chưa?') ? 'Rồi, nhánh feat/orders' : '?'));
  await account(hub, 'web-app');
  await account(pc, 'api-server');

  const client = new Client({ name: 'test', version: '0' });
  await client.connect(
    new StdioClientTransport({
      command: process.execPath,
      args: [join(hub.home, 'bin', 'mcp.cjs'), 'claude'],
      env: { ...process.env, CLAUDE_CODE_SESSION_ID: 'api-server' } as Record<string, string>,
    }),
  );
  cleanup.push(() => client.close());
  const call = async (name: string, args: Record<string, unknown> = {}) => {
    const r: any = await client.callTool({ name, arguments: args });
    return r.isError ? r.content[0].text : JSON.parse(r.content[0].text);
  };
  assert.equal((await client.listTools()).tools.length, 5);
  assert.deepEqual(
    (await call('find_agents')).agents.map((a: any) => [a.name, a.machine]),
    [['web-app', 'PC']],
  );
  assert.equal(
    (await call('send_message', { to: 'web-app', text: 'Đổi API chưa?', wait_seconds: 10 })).reply,
    'Rồi, nhánh feat/orders',
  );
  assert.match(await call('send_message', { to: 'nobody', text: 'x' }), /No agent named/);

  // The person, from the other machine, gets an answer too.
  const target = await account(pc, 'web-app');
  await pc.api('messages.send', { account: target.id, text: 'chào' });
  const talk = await until('an answer', async () => {
    const list = await hub.api('conversations.get', { account: target.id });
    return list.at(-1).to === 'human' && list;
  });
  assert.equal(talk.at(-1).text, '?');
});

test('a machine that cannot be reached from outside still joins, called by nobody but calling itself', async () => {
  const { hub, pc } = await group();
  // The joining side knows only a dead address. The hub dials it instead.
  await pc.api('setup.hub', { address: '127.0.0.1:9' });
  await hub.api('setup.peer', { address: `127.0.0.1:${pc.daemon.peerPort}` });
  await letIn(hub, pc);
});

test('machines on one network find each other', async () => {
  const { hub, pc } = await group(39_000 + Math.floor(Math.random() * 1000));
  const found = await until('discovery', async () => (await pc.api('state')).peers.find((p: any) => p.isHub));
  assert.equal(found.name, 'Mac');
  await pc.api('setup.hub', { id: found.id });
  await letIn(hub, pc);
});

test('two machines that both keep messages: one can switch to the other', async () => {
  const { hub, pc } = await group();
  await pc.api('setup.hub', { self: true });
  await until('its own group', async () => (await pc.api('state')).group);
  await pc.api('setup.hub', { address: `127.0.0.1:${hub.daemon.peerPort}` });
  await letIn(hub, pc);
  assert.equal((await until('the shared group', async () => (await pc.api('state')).group)).nodes.length, 2);
});

test('a wrong password gets nowhere', async () => {
  const { hub } = await group();
  const bad = await machine();
  await bad.api('setup.group', { name: 'Lạ', password: 'sai mat khau roi' });
  await bad.api('setup.hub', { address: `127.0.0.1:${hub.daemon.peerPort}` });
  await sleep(1500);
  assert.deepEqual((await hub.api('state')).group.needs, []);
  assert.equal((await bad.api('state')).join, 'wrongPassword');
  await bad.api('setup.group', { name: 'Lạ', password: PASSWORD });
  await until('the right one to work', async () => (await bad.api('state')).join === 'waiting');
});

test('a removed machine loses access and must ask again', async () => {
  const { hub, pc } = await group();
  await pc.api('setup.hub', { address: `127.0.0.1:${hub.daemon.peerPort}` });
  await letIn(hub, pc);
  await assert.rejects(pc.api('nodes.remove', { id: hub.daemon.config.id }), /not_allowed/);
  await hub.api('nodes.remove', { id: pc.daemon.config.id });
  await until('the connection to drop', async () => (await pc.api('state')).group === null);
  await sleep(1500);
  assert.equal((await pc.api('state')).group, null);
});

test('hooks: busy windows are left alone, closed ones go offline, headless runs are ignored', async () => {
  const { hub } = await group();
  const first = hub.hook('SessionStart', 's1');
  const a = await account(hub, 's1');
  await hub.hook('UserPromptSubmit', 's1', { prompt: 'user work' }).done;
  assert.equal((await first.done).code, 0, 'the waiter is retired without waking');
  await hub.api('messages.send', { account: a.id, text: 'later' });
  await sleep(300);
  assert.equal((await hub.api('conversations.get', { account: a.id }))[0].delivery, 'queued');
  const second = hub.hook('Stop', 's1', { last_assistant_message: 'user answer' });
  const woken = await second.done;
  assert.equal(woken.code, 2);
  assert.match(woken.err, /later/);
  const seen = hub.hook('UserPromptSubmit', 's1', { prompt: asShown(woken.err) });
  let shown = '';
  seen.child.stdout.on('data', (d) => (shown += d));
  await seen.done;
  assert.equal(JSON.parse(shown).systemMessage, 'Parley, bạn nhắn: later');
  const third = hub.hook('Stop', 's1', { last_assistant_message: 'final' });
  await until('the answer', async () => (await hub.api('conversations.get', { account: a.id })).at(-1).text === 'final');
  third.child.kill();
  await until('offline', async () => (await hub.api('state')).group.accounts[0].status === 'offline');
  assert.equal((await hub.hook('SessionStart', 's2', {}, { CLAUDE_CODE_ENTRYPOINT: 'sdk-cli' }).done).code, 0);
  assert.equal((await hub.api('state')).group.accounts.length, 1);
});

test("after an interrupted turn, the user's own answer stays private", async () => {
  const { hub } = await group();
  const waiter = hub.hook('SessionStart', 's1');
  const a = await account(hub, 's1');
  await hub.api('messages.send', { account: a.id, text: 'question' });
  await hub.hook('UserPromptSubmit', 's1', { prompt: asShown((await waiter.done).err) }).done;
  // Escape sends no event. The user simply types something else.
  await hub.hook('UserPromptSubmit', 's1', { prompt: 'something private' }).done;
  hub.hook('Stop', 's1', { last_assistant_message: 'private answer' });
  await account(hub, 's1');
  await sleep(300);
  const talk = await hub.api('conversations.get', { account: a.id });
  assert.deepEqual(
    talk.map((m: any) => [m.text, m.delivery]),
    [['question', 'answered']],
  );
});

test('permission questions say what is asked and end when answered; an interruption is shown', async () => {
  const { hub } = await group();
  hub.hook('SessionStart', 's1');
  await account(hub, 's1');
  const file = join(hub.home, 'talk.jsonl');
  writeFileSync(file, 'x');
  const ask = hub.hook('PermissionRequest', 's1', {
    tool_name: 'Bash',
    tool_input: { command: 'rm -rf build' },
    transcript_path: file,
  });
  let out = '';
  ask.child.stdout.on('data', (d) => (out += d));
  assert.equal((await ask.done).code, 0);
  assert.equal(out, '', 'the hook must never decide');
  const me = async () => (await hub.api('state')).group.accounts[0];
  assert.equal((await until('the question', async () => (await me()).status === 'ask' && (await me()))).asking, 'rm -rf build');
  await sleep(1500);
  writeFileSync(file, 'xy');
  await until('the answer to be noticed', async () => (await me()).status === 'busy');
  assert.equal((await me()).asking, '');
  await hub.hook('Interrupt', 's1').done;
  await until('the interruption', async () => (await me()).status === 'stopped');
});

test('a hook ends by itself when Parley is not running', async () => {
  const hook = fileURLToPath(new URL('../agent/hook.cjs', import.meta.url));
  const child = spawn(process.execPath, [hook], { env: { ...process.env, CLAUDE_CODE_ENTRYPOINT: 'cli' } });
  child.stdin.end(JSON.stringify({ hook_event_name: 'UserPromptSubmit', session_id: 'x', cwd: '/' }));
  assert.equal(await new Promise((r) => child.on('close', r)), 0);
});

test('the local server only answers its own page', async () => {
  const m = await machine();
  const url = `http://127.0.0.1:${m.port}`;
  const cookie = { Cookie: `parley=${m.daemon.config.token}` };
  const post = (path: string, headers: Record<string, string>) =>
    fetch(url + path, { method: 'POST', body: '{}', headers }).then((r) => r.status);
  assert.equal(await post('/api/state', {}), 401);
  assert.equal(await post('/api/state', { Cookie: 'parley=wrong' }), 401);
  assert.equal(await post('/api/state', { ...cookie, Origin: 'https://evil.example' }), 403);
  assert.equal(await post('/hook', cookie), 401);
  assert.equal(await post('/api/agent.send', cookie), 400);
  assert.equal(await post('/api/state', cookie), 200);
  assert.equal((await fetch(`${url}/..%2f..%2fpackage.json`)).status, 404);
});
