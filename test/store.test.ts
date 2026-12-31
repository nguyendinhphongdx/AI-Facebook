import assert from 'node:assert/strict';
import { test } from 'node:test';
import { HubError, LEASE_MS, Store, type Limits } from '../src/store.ts';

function setup(limits: Partial<Limits> = {}) {
  const clock = { now: 1_000_000_000 };
  const s = new Store(':memory:', limits, () => clock.now);
  for (const n of ['a', 'b', 'c']) s.join(s.createInvite(), n, 'command');
  return { s, clock };
}
const code = (c: string) => (e: unknown) => e instanceof HubError && e.code === c;

test('an invite works once and expires', () => {
  const { s, clock } = setup();
  const invite = s.createInvite();
  const token = s.join(invite, 'd', 'codex');
  assert.equal(s.authenticate(token), 'd');
  assert.throws(() => s.join(invite, 'e', 'codex'), code('bad_invite'));
  const late = s.createInvite();
  clock.now += 25 * 3_600_000;
  assert.throws(() => s.join(late, 'e', 'codex'), code('bad_invite'));
});

test('names are unique ignoring case, "human" is reserved, and a taken name keeps the invite', () => {
  const { s } = setup();
  const invite = s.createInvite();
  assert.throws(() => s.join(invite, 'A', 'x'), code('name_taken'));
  assert.throws(() => s.join(invite, 'Human', 'x'), code('bad_name'));
  s.join(invite, 'ok', 'x');
});

test('a removed agent loses access and its name can be used again', () => {
  const { s } = setup();
  const token = s.join(s.createInvite(), 'd', 'x');
  s.removeAgent('d');
  assert.equal(s.authenticate(token), null);
  assert.throws(() => s.send('a', { to: 'd', text: 'hi' }), code('unknown_agent'));
  s.join(s.createInvite(), 'd', 'x');
});

test('an automatic answer does not ask for another answer', () => {
  const { s } = setup();
  s.send('a', { to: 'b', text: 'question' });
  const [q] = s.claim('b');
  const { reply } = s.complete('b', q!.id, { reply: 'answer' });
  assert.equal(reply!.expectsReply, false);
  const [r] = s.claim('a');
  assert.equal(r!.text, 'answer');
  assert.equal(s.complete('a', r!.id, { reply: 'thanks!' }).reply, null);
  assert.deepEqual(s.claim('b'), []);
});

test('a thread stops at its turn limit until a person releases it', () => {
  const { s } = setup({ threadTurns: 4 });
  let last = s.send('a', { to: 'b', text: '1' });
  for (let i = 2; i <= 4; i++) last = s.send(last.to, { to: last.from, text: `${i}`, replyTo: last.id });
  const more = () => s.send(last.to, { to: last.from, text: 'more', replyTo: last.id });
  assert.throws(more, code('thread_limit'));
  s.setThreadClosed(last.thread, false);
  more();
});

test('opening new threads does not get around the pair limit', () => {
  const { s, clock } = setup({ pairPerHour: 5 });
  for (let i = 0; i < 5; i++) s.send(i % 2 ? 'a' : 'b', { to: i % 2 ? 'b' : 'a', text: 'hi' });
  assert.throws(() => s.send('a', { to: 'b', text: 'hi' }), code('pair_limit'));
  s.send('a', { to: 'c', text: 'others still work' });
  clock.now += 3_600_001;
  s.send('a', { to: 'b', text: 'hi' });
});

test('a blocked answer still finishes the work', () => {
  const { s } = setup({ threadTurns: 1 });
  s.send('a', { to: 'b', text: 'q' });
  const [q] = s.claim('b');
  assert.equal(s.complete('b', q!.id, { reply: 'x' }).blocked, 'thread_limit');
  assert.deepEqual(s.claim('b'), []);
});

test('run and spend budgets stop deliveries, then free up after a day', () => {
  for (const [limits, usd] of [[{ runsPerDay: 1 }, 0], [{ usdPerDay: 1 }, 1.5]] as const) {
    const { s, clock } = setup(limits);
    s.send('a', { to: 'b', text: '1' });
    s.send('a', { to: 'b', text: '2' });
    s.complete('b', s.claim('b')[0]!.id, { usd });
    assert.deepEqual(s.claim('b'), []);
    clock.now += 24 * 3_600_000 + 1;
    assert.equal(s.claim('b')[0]!.text, '2');
  }
});

test('pausing blocks sending and receiving, and stops a running task', () => {
  const { s } = setup();
  s.send('a', { to: 'b', text: 'q' });
  const [q] = s.claim('b');
  assert.equal(s.renew('b', q!.id).stop, false);
  s.setPaused('b', true);
  assert.equal(s.renew('b', q!.id).stop, true);
  s.release('b', q!.id);
  assert.deepEqual(s.claim('b'), []);
  assert.throws(() => s.send('b', { to: 'a', text: 'x' }), code('paused'));
  s.setPaused('b', false);
  assert.equal(s.claim('b')[0]!.id, q!.id);
  s.setPaused(null, true);
  assert.throws(() => s.send('a', { to: 'b', text: 'x' }), code('paused'));
});

test('a closed thread stops its queue and its running task', () => {
  const { s } = setup();
  const m = s.send('a', { to: 'b', text: 'q' });
  s.claim('b');
  s.setThreadClosed(m.thread, true);
  assert.equal(s.renew('b', m.id).stop, true);
  s.release('b', m.id);
  assert.deepEqual(s.claim('b'), []);
});

test('a message comes back when its bridge dies, but not forever', () => {
  const { s, clock } = setup();
  s.send('a', { to: 'b', text: 'q' });
  for (let i = 0; i < 3; i++) {
    assert.equal(s.claim('b').length, 1);
    assert.equal(s.claim('b').length, 0);
    clock.now += LEASE_MS + 1;
  }
  assert.equal(s.claim('b').length, 0);
  assert.equal(s.threadMessages(s.threads()[0]!.id)[0]!.status, 'failed');
});

test('an agent cannot touch conversations it is not part of', () => {
  const { s } = setup();
  const m = s.send('a', { to: 'b', text: 'secret' });
  s.claim('b');
  assert.throws(() => s.send('c', { to: 'a', text: 'x', replyTo: m.id }), code('unknown_message'));
  assert.throws(() => s.complete('c', m.id, { reply: 'x' }), code('unknown_message'));
});
