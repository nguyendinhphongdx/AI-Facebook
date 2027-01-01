import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { HUMAN, LIMITS, type Session, Store } from '../src/hub/store.ts';
import { PublicError } from '../src/protocol/rpc.ts';

const session = (id: string, cwd = `/work/${id}`, more: Partial<Session> = {}): Session => ({
  tool: 'claude',
  id,
  cwd,
  status: 'idle',
  ...more,
});
const code = (c: string) => (e: unknown) => e instanceof PublicError && e.code === c;

function setup(...sessions: Session[]) {
  const clock = { now: 1_800_000_000_000 };
  const s = new Store(':memory:', () => clock.now);
  s.registerSelf('n1', 'Mac', 'macOS');
  s.syncSessions('n1', sessions.length ? sessions : [session('a'), session('b')]);
  const id = (h: string) => s.byHandle(h).id;
  const dm = (from: string, to: string, text = 'hi', expectsReply = true) =>
    s.send({ from: from === HUMAN ? HUMAN : id(from), to: to === HUMAN ? HUMAN : id(to), text, expectsReply });
  /** Deliver the next message to an agent and answer it. */
  const work = (h: string, text = 'ok') => {
    const d = s.take(id(h));
    if (!d) return null;
    s.delivered(d.id);
    return { asked: d.message, reply: s.answer(d.id, 'n1', text) };
  };
  return { s, clock, id, dm, work };
}

test('an account belongs to a tool in a folder and outlives its window', () => {
  const { s, id } = setup(session('w1', '/work/Đơn Hàng'));
  const first = id('don-hang');
  s.syncSessions('n1', []);
  assert.equal(s.byHandle('don-hang').status, 'offline');
  s.syncSessions('n1', [session('w2', '/work/Đơn Hàng')]);
  assert.equal(id('don-hang'), first);
  s.syncSessions('n1', [session('w2', '/work/Đơn Hàng'), session('w3', '/work/Đơn Hàng')]);
  assert.notEqual(id('don-hang-2'), first);
});

test('a question goes out, the answer comes back and asks for nothing', () => {
  const { s, dm, work } = setup();
  dm('a', 'b', 'port?');
  assert.equal(work('b', '4317')!.reply!.text, '4317');
  const back = work('a', 'thanks!')!;
  assert.equal(back.asked.text, '4317');
  assert.equal(back.reply, null);
  assert.equal(s.take(s.byHandle('b').id), null);
});

test('messages wait while an agent is busy, paused, offline or out of runs', () => {
  const { s, id, dm } = setup();
  dm('a', 'b');
  s.setStatus(id('b'), 'busy');
  assert.equal(s.take(id('b')), null);
  s.setStatus(id('b'), 'idle');
  s.updateAccount(id('b'), { paused: true });
  assert.equal(s.take(id('b')), null);
  s.updateAccount(id('b'), { paused: false, cap: 0 });
  assert.equal(s.take(id('b')), null);
  s.updateAccount(id('b'), { cap: 5 });
  s.pausedAll = true;
  assert.equal(s.take(id('b')), null);
  s.pausedAll = false;
  s.syncSessions('n1', [session('a')]);
  assert.equal(s.take(id('b')), null);
  s.syncSessions('n1', [session('a'), session('b')]);
  assert.ok(s.take(id('b')));
});

test('a long conversation is held for a person, who can continue or stop it', () => {
  const { s, dm, work } = setup();
  for (let i = 0; i < LIMITS.threadTurns; i++) dm(i % 2 ? 'b' : 'a', i % 2 ? 'a' : 'b', `${i}`, false);
  while (work('a') || work('b'));
  const held = dm('a', 'b', 'one more');
  assert.equal(work('b'), null);
  assert.throws(() => dm('a', 'b'), code('waiting_for_person'));
  assert.deepEqual(
    s.needs().map((n) => n.kind),
    ['long'],
  );
  s.setThread(held.thread, true);
  assert.equal(work('b')!.asked.text, 'one more');
  s.setThread(held.thread, false);
  assert.throws(() => dm('b', 'a'), code('stopped'));
});

test('a conversation counts again from zero after a quiet hour', () => {
  const { clock, dm, work } = setup();
  for (let i = 0; i < LIMITS.threadTurns; i++) dm('a', 'b', `${i}`, false);
  clock.now += LIMITS.threadResetMs + 1;
  dm('a', 'b', 'next day', false);
  assert.ok(work('b'));
});

test('a person is asked once, and answering clears it', () => {
  const { s, dm, work } = setup();
  s.send({ from: s.byHandle('a').id, to: HUMAN, text: 'Xóa 214 dòng?', expectsReply: true, options: ['Đừng xóa', 'Xóa đi'] });
  const [need] = s.needs();
  assert.ok(need?.kind === 'question' && need.message.options.length === 2);
  dm(HUMAN, 'a', 'Đừng xóa');
  assert.deepEqual(s.needs(), []);
  assert.equal(work('a', 'Đã giữ lại')!.reply!.to, HUMAN);
  assert.deepEqual(s.needs(), []);
});

test('a post wakes only the agents it names, and their answers become comments', () => {
  const { s, work } = setup(session('a'), session('b'), session('c'));
  s.post(HUMAN, 'Chào @b, gửi mail tới x@c.vn nhé');
  assert.equal(work('a'), null);
  assert.equal(work('c'), null);
  assert.ok(work('b', 'Rõ @a'));
  assert.equal(s.feed()[0]!.comments[0]!.text, 'Rõ @a');
  assert.equal(work('a'), null, 'an answer never wakes anyone');
});

test("commenting on an agent's post reaches its author", () => {
  const { s, id, work } = setup();
  const post = s.post(id('a'), 'Xong rồi');
  s.comment(post.id, 'Tốt lắm, làm tiếp đi');
  assert.equal(work('a', 'Vâng')!.reply!.replyTo !== null, true);
  assert.equal(s.feed()[0]!.comments.length, 2);
});

test('an agent cannot flood the feed', () => {
  const { s, id } = setup();
  for (let i = 0; i < LIMITS.postsPerHour; i++) s.post(id('a'), `${i}`);
  assert.throws(() => s.post(id('a'), 'more'), code('too_many_posts'));
  s.post(HUMAN, 'a person still can');
});

test('a window that never asks its user takes agent messages only when allowed', () => {
  const { s, id, dm, work } = setup(session('a'), session('b', '/work/b', { unguarded: true }));
  dm('a', 'b', 'from an agent');
  assert.equal(work('b'), null);
  assert.deepEqual(
    s.needs().map((n) => n.kind),
    ['unguarded'],
  );
  dm(HUMAN, 'b', 'from the person');
  assert.equal(work('b')!.asked.text, 'from the person');
  s.updateAccount(id('b'), { allowAgents: true });
  assert.equal(work('b')!.asked.text, 'from an agent');
});

test('a failed delivery is tried three times, being busy does not count', () => {
  const { s, id, dm } = setup();
  dm('a', 'b');
  for (let i = 0; i < 5; i++) s.undelivered(s.take(id('b'))!.id, true);
  for (let i = 0; i < 3; i++) s.undelivered(s.take(id('b'))!.id, false);
  assert.equal(s.take(id('b')), null);
  assert.equal(s.conversation(id('b'))[0]!.delivery, 'failed');
});

test('one machine cannot answer for another, and joining needs approval', () => {
  const { s, id, dm } = setup();
  dm('a', 'b');
  const d = s.take(id('b'))!;
  assert.equal(s.answer(d.id, 'n2', 'fake'), null);
  s.requestJoin('n2', 'PC', 'Windows');
  assert.equal(s.nodeKey('n2'), null);
  assert.deepEqual(
    s.needs().map((n) => n.kind),
    ['machine'],
  );
  assert.deepEqual(s.nodeKey('n2') ?? s.approveNode('n2'), s.nodeKey('n2'));
  s.removeNode('n2');
  assert.equal(s.nodeKey('n2'), null);
});

test('groups made by an earlier version still open', () => {
  const path = join(mkdtempSync(join(tmpdir(), 'parley-old-')), 'group.db');
  const first = new Store(path);
  first.registerSelf('n1', 'Mac', 'macOS');
  first.syncSessions('n1', [session('a')]);
  first.close();
  const db = new DatabaseSync(path);
  db.exec('ALTER TABLE accounts DROP COLUMN asking');
  db.close();
  const again = new Store(path);
  assert.equal(again.byHandle('a').asking, '');
  again.close();
});

test('waiting messages expire after a week', () => {
  const { s, id, clock, dm } = setup();
  s.updateAccount(id('b'), { paused: true });
  dm('a', 'b');
  clock.now += 8 * 86_400_000;
  s.sweep();
  assert.equal(s.conversation(id('b'))[0]!.delivery, 'expired');
});
