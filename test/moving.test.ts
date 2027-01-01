import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { restore } from '../src/commands/hub.ts';
import { DailyBackups, exportGroup, importGroup } from '../src/hub/backup.ts';
import { Group } from '../src/hub/group.ts';
import { loadConfig, saveConfig } from '../src/node/config.ts';
import { Daemon } from '../src/node/daemon.ts';
import { PublicError } from '../src/protocol/errors.ts';
import { dial, groupKey, listen, PAIR } from '../src/protocol/secure.ts';

const PASSWORD = 'mat khau thu nghiem';
const cleanup: (() => unknown)[] = [];
after(async () => {
  for (const f of cleanup.reverse()) await f();
});

const folder = () => {
  const path = mkdtempSync(join(tmpdir(), 'parley-move-'));
  cleanup.push(() => rmSync(path, { recursive: true, force: true, maxRetries: 10 }));
  return path;
};
const code = (c: string) => (e: unknown) => e instanceof PublicError && e.code === c;

async function until<T>(what: string, fn: () => T | Promise<T>, ms = 15_000): Promise<NonNullable<T>> {
  for (const end = Date.now() + ms; Date.now() < end; await sleep(25)) {
    const v = await fn();
    if (v) return v;
  }
  throw new Error(`Timed out: ${what}`);
}

async function start(home = folder(), server = false) {
  if (server) {
    const config = loadConfig(home);
    saveConfig(home, { ...config, name: 'Server', hub: { id: config.id, name: 'Server' } });
  }
  const d = new Daemon({ home, peerPort: 0, udpPort: null, watchWindows: false, withTools: !server });
  let running = true;
  const stop = () => {
    if (running) d.stop();
    running = false;
  };
  cleanup.push(stop);
  await d.start();
  return { d, home, stop, at: () => `127.0.0.1:${d.peerPort}`, join: () => d.status().join, group: () => d.groupState() };
}
type M = Awaited<ReturnType<typeof start>>;

const invite = (m: M, canManage = false) => m.d.ask('invites.create', { canManage });
const connected = (m: M) => until('the connection', () => m.join() === 'connected');
const names = async (m: M) => (await m.group())!.nodes.map((n) => [n.name, n.online]).sort();

test('an invitation lets one machine in at once, and only one', async () => {
  const server = await start(undefined, true);
  const { code: word } = await invite(server, true);
  const mac = await start();
  await mac.d.joinInvited({ name: 'Mac', address: server.at(), code: word.toLowerCase().replace('-', ' ') });
  await connected(mac);
  assert.deepEqual((await mac.group())!.can.sort(), ['agent', 'approve', 'manage', 'node', 'send', 'view']);

  const pc = await start();
  await assert.rejects(pc.d.joinInvited({ name: 'PC', address: server.at(), code: word }), code('no_invite'));
  const second = await invite(mac);
  await assert.rejects(pc.d.joinInvited({ name: 'PC', address: server.at(), code: 'AAAA-AAAA' }), code('wrong_code'));
  await assert.rejects(pc.d.joinInvited({ name: 'PC', address: '127.0.0.1:1', code: second.code }), code('unreachable'));
  await pc.d.joinInvited({ name: 'PC', address: server.at(), code: second.code });
  await connected(pc);
  assert.ok(!(await pc.group())!.can.includes('manage'), 'a code made on the page gives no power over the group');
});

test('a server learns the password of the first machine, and then others can ask to join with it', async () => {
  const server = await start(undefined, true);
  const early = await start();
  await early.d.setGroup('Sớm', PASSWORD);
  early.d.chooseHub({ address: server.at() });
  await until('to be told', () => early.join() === 'noPassword');

  const mac = await start();
  await mac.d.setGroup('Mac', PASSWORD);
  await mac.d.joinInvited({ address: server.at(), code: (await invite(server, true)).code });
  await connected(mac);
  const pc = await start();
  await pc.d.setGroup('PC', PASSWORD);
  pc.d.chooseHub({ address: server.at() });
  await until('it to wait', () => pc.join() === 'waiting');
  await mac.d.ask('nodes.approve', { id: pc.d.config.id });
  await connected(pc);
});

test('moving to another machine takes everything along, and the others follow', async () => {
  const mac = await start();
  await mac.d.setGroup('Mac', PASSWORD);
  mac.d.keepMessages();
  const [pc, away] = [await start(), await start()];
  for (const [m, name] of [
    [pc, 'PC'],
    [away, 'Away'],
  ] as const) {
    await m.d.joinInvited({ name, address: mac.at(), code: (await invite(mac)).code });
    await connected(m);
  }
  await mac.d.ask('sessions.sync', { sessions: [{ tool: 'claude', id: 's', cwd: '/w/web', status: 'busy' }] });
  const before = (await mac.group())!.accounts[0]!;
  await pc.d.ask('messages.send', { account: before.id, text: 'trước khi chuyển' });
  away.stop();

  await assert.rejects(mac.d.joinInvited({ address: '127.0.0.1:1', code: 'X' }), code('has_machines'));
  const file = join(folder(), 'x.backup');
  mac.d.exportTo(file, true);
  await assert.rejects(pc.d.ask('messages.send', { account: before.id, text: 'sẽ bị mất' }), code('moving'));
  assert.equal((await pc.group())!.accounts.length, 1, 'looking still works');

  const home = folder();
  await restore(home, file, false);
  const server = await start(home, true);
  await mac.d.joinInvited({ address: server.at(), code: (await invite(server, true)).code });
  await connected(mac);
  await until('the other machine to follow', async () => pc.join() === 'connected' && pc.d.config.hub?.id === server.d.config.id);

  const state = (await pc.group())!;
  assert.equal(state.accounts[0]!.id, before.id, 'agents stay who they are');
  assert.equal((await pc.d.ask('conversations.get', { account: before.id }))[0]!.text, 'trước khi chuyển');
  assert.deepEqual(await names(pc), [
    ['Away', false],
    ['Mac', true],
    ['PC', true],
    ['Server', true],
  ]);
  await pc.d.ask('messages.send', { account: before.id, text: 'sau khi chuyển' });
  assert.ok(!existsSync(join(mac.home, 'group.db')) && readdirSync(mac.home).some((f) => f.startsWith('group.db.moved-')));

  // The machine that was off needs only the new address. Nobody has to let it in again.
  const back = await start(away.home);
  back.d.config.groupKey = groupKey(PASSWORD).toString('hex');
  back.d.chooseHub({ address: server.at() });
  await connected(back);
  assert.equal((await names(back)).filter(([, online]) => online).length, 4);
});

test('a move can be called off', async () => {
  const mac = await start();
  await mac.d.setGroup('Mac', PASSWORD);
  mac.d.keepMessages();
  mac.d.exportTo(join(folder(), 'x.backup'), true);
  await assert.rejects(mac.d.ask('posts.create', { text: 'x' }), code('moving'));
  mac.stop();
  const again = await start(mac.home);
  await assert.rejects(again.d.ask('posts.create', { text: 'x' }), code('moving'), 'a restart does not forget it');
  again.d.cancelMove();
  await again.d.ask('posts.create', { text: 'x' });
});

test('a machine that was removed is told so', async () => {
  const mac = await start();
  await mac.d.setGroup('Mac', PASSWORD);
  mac.d.keepMessages();
  const pc = await start();
  await pc.d.joinInvited({ name: 'PC', address: mac.at(), code: (await invite(mac)).code });
  await connected(pc);
  await mac.d.ask('nodes.remove', { id: pc.d.config.id });
  await until('the news', () => pc.join() === 'removed');
});

test('restoring checks the file first and never throws away what was there', async () => {
  const home = folder();
  const bad = join(folder(), 'bad');
  writeFileSync(bad, 'not a database at all, but long enough to look like one'.repeat(20));
  await assert.rejects(restore(home, bad, false), code('not_a_backup'));
  await assert.rejects(restore(home, join(home, 'nothing'), false), code('missing'));
  const g = new Group(join(home, 'group.db'));
  const file = join(folder(), 'good');
  exportGroup(g, 'ab'.repeat(32), file);
  assert.throws(() => exportGroup(g, '', file), code('exists'));
  g.close();
  await assert.rejects(restore(home, file, false), code('exists'));
  await restore(home, file, true);
  assert.ok(readdirSync(home).some((f) => f.startsWith('group.db.replaced-')));
  assert.equal(loadConfig(home).groupKey, 'ab'.repeat(32));
  assert.equal(importGroup(join(home, 'group.db'), join(home, 'copy')).groupKey, '', 'the key does not stay in the data');
});

test('copies are made once a day, and the last seven are kept', () => {
  const home = folder();
  const clock = { now: 1_800_000_000_000 };
  const g = new Group(join(home, 'group.db'));
  const backups = new DailyBackups(home, () => clock.now);
  for (let hour = 0; hour < 24 * 10; hour += 6) {
    backups.run(g, '');
    clock.now += 6 * 3_600_000;
  }
  assert.equal(readdirSync(join(home, 'backups')).length, 7);
  assert.ok(clock.now - backups.last()! < 86_400_000 + 6 * 3_600_000);
  g.close();
});

test('guessing the password locks out guessing, but not the machines behind the same address', async () => {
  const [pair, own] = [groupKey('a'.repeat(10)), Buffer.alloc(32, 7)];
  const s = await listen(
    0,
    '127.0.0.1',
    (id) => (id === PAIR ? pair : id === 'pc' ? own : null),
    () => {},
  );
  cleanup.push(() => s.close());
  for (let i = 0; i < 10; i++) await assert.rejects(dial('127.0.0.1', s.port, PAIR, Buffer.alloc(32, i)));
  await assert.rejects(dial('127.0.0.1', s.port, PAIR, pair), 'even the right one has to wait now');
  (await dial('127.0.0.1', s.port, 'pc', own)).close();
});
