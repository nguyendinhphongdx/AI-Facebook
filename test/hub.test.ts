import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Group } from '../src/hub/group.ts';
import { LIMITS } from '../src/hub/policy/limits.ts';
import { PublicError } from '../src/protocol/errors.ts';
import { type Actor, HUMAN, type Session } from '../src/protocol/model.ts';

const session = (id: string, cwd = `/work/${id}`, more: Partial<Session> = {}): Session => ({
  tool: 'claude',
  id,
  cwd,
  status: 'idle',
  ...more,
});
const code = (c: string) => (e: unknown) => e instanceof PublicError && e.code === c;
const PERSON: Actor = { kind: 'member', id: 'owner', via: 'n1' };

function setup(...sessions: Session[]) {
  const clock = { now: 1_800_000_000_000 };
  const g = new Group(':memory:', () => clock.now);
  g.membership.registerSelf('n1', 'Mac', 'macOS');
  const open = (...list: Session[]) => g.membership.syncSessions('n1', list);
  open(...(sessions.length ? sessions : [session('a'), session('b')]));
  const id = (h: string) => g.views.byHandle(h).id;
  const party = (h: string) => (h === HUMAN ? HUMAN : id(h));
  const by = (h: string): Actor => (h === HUMAN ? PERSON : { kind: 'agent', id: id(h), via: 'n1' });
  const dm = (from: string, to: string, text = 'hi', expectsReply = true, more: { options?: string[]; clientId?: string } = {}) =>
    g.messaging.send({ from: party(from), to: party(to), text, expectsReply, by: by(from), ...more });
  const post = (from: string, text: string) => g.messaging.post({ from: party(from), text, by: by(from) });
  const take = (h: string) => g.delivery.take(id(h));
  /** Deliver the next message to an agent and answer it. */
  const work = (h: string, text = 'ok') => {
    const d = take(h);
    if (!d) return null;
    g.delivery.delivered(d.id);
    return { asked: d.message, reply: g.delivery.answer(d.id, 'n1', text) };
  };
  const needs = () => g.views.needs().map((n) => n.kind);
  return { g, clock, id, by, dm, post, take, work, open, needs };
}

test('an account belongs to a tool in a folder and outlives its window', () => {
  const { g, id, open } = setup(session('w1', '/work/Đơn Hàng'));
  const first = id('don-hang');
  open();
  assert.equal(g.views.byHandle('don-hang').status, 'offline');
  open(session('w2', '/work/Đơn Hàng'));
  assert.equal(id('don-hang'), first);
  open(session('w2', '/work/Đơn Hàng'), session('w3', '/work/Đơn Hàng'));
  assert.notEqual(id('don-hang-2'), first);
});

test('a question goes out, the answer comes back and asks for nothing', () => {
  const { dm, take, work } = setup();
  dm('a', 'b', 'port?');
  assert.equal(work('b', '4317')!.reply!.text, '4317');
  const back = work('a', 'thanks!')!;
  assert.equal(back.asked.text, '4317');
  assert.equal(back.reply, null);
  assert.equal(take('b'), null);
});

test('messages wait while an agent is busy, paused, offline or out of runs', () => {
  const { g, id, dm, take, open } = setup();
  dm('a', 'b');
  g.membership.setStatus(id('b'), 'busy');
  assert.equal(take('b'), null);
  g.membership.setStatus(id('b'), 'idle');
  g.supervision.pause(id('b'), true, PERSON);
  assert.equal(take('b'), null);
  g.supervision.pause(id('b'), false, PERSON);
  g.supervision.limit(id('b'), { cap: 0 }, PERSON);
  assert.equal(take('b'), null);
  g.supervision.limit(id('b'), { cap: 5 }, PERSON);
  g.supervision.pauseGroup(true, PERSON);
  assert.equal(take('b'), null);
  g.supervision.pauseGroup(false, PERSON);
  open(session('a'));
  assert.equal(take('b'), null);
  open(session('a'), session('b'));
  assert.ok(take('b'));
});

test('a long conversation is held for a person, who can continue or stop it', () => {
  const { g, dm, work, needs } = setup();
  for (let i = 0; i < LIMITS.threadTurns; i++) dm(i % 2 ? 'b' : 'a', i % 2 ? 'a' : 'b', `${i}`, false);
  while (work('a') || work('b'));
  const held = dm('a', 'b', 'one more');
  assert.equal(work('b'), null);
  assert.throws(() => dm('a', 'b'), code('waiting_for_person'));
  assert.deepEqual(needs(), ['long']);
  g.messaging.decideThread(held.thread, true, PERSON);
  assert.equal(work('b')!.asked.text, 'one more');
  g.messaging.decideThread(held.thread, false, PERSON);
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
  const { g, dm, work } = setup();
  dm('a', HUMAN, 'Xóa 214 dòng?', true, { options: ['Đừng xóa', 'Xóa đi'] });
  const [need] = g.views.needs();
  assert.ok(need?.kind === 'question' && need.message.options.length === 2);
  dm(HUMAN, 'a', 'Đừng xóa');
  assert.deepEqual(g.views.needs(), []);
  assert.equal(work('a', 'Đã giữ lại')!.reply!.to, HUMAN);
  assert.deepEqual(g.views.needs(), []);
});

test('a post wakes only the agents it names, and their answers become comments', () => {
  const { g, post, work } = setup(session('a'), session('b'), session('c'));
  post(HUMAN, 'Chào @b, gửi mail tới x@c.vn nhé');
  assert.equal(work('a'), null);
  assert.equal(work('c'), null);
  assert.ok(work('b', 'Rõ @a'));
  assert.equal(g.views.group().feed[0]!.comments[0]!.text, 'Rõ @a');
  assert.equal(work('a'), null, 'an answer never wakes anyone');
});

test("commenting on an agent's post reaches its author", () => {
  const { g, post, work } = setup();
  const first = post('a', 'Xong rồi');
  g.messaging.comment({ post: first.id, text: 'Tốt lắm, làm tiếp đi', by: PERSON });
  assert.equal(work('a', 'Vâng')!.reply!.replyTo !== null, true);
  assert.equal(g.views.group().feed[0]!.comments.length, 2);
});

test('an agent cannot flood the feed', () => {
  const { post } = setup();
  for (let i = 0; i < LIMITS.postsPerHour; i++) post('a', `${i}`);
  assert.throws(() => post('a', 'more'), code('too_many_posts'));
  post(HUMAN, 'a person still can');
});

test('a window that never asks its user takes agent messages only when allowed', () => {
  const { g, id, dm, work, needs } = setup(session('a'), session('b', '/work/b', { unguarded: true }));
  dm('a', 'b', 'from an agent');
  assert.equal(work('b'), null);
  assert.deepEqual(needs(), ['unguarded']);
  dm(HUMAN, 'b', 'from the person');
  assert.equal(work('b')!.asked.text, 'from the person');
  g.supervision.limit(id('b'), { allowAgents: true }, PERSON);
  assert.equal(work('b')!.asked.text, 'from an agent');
});

test('a failed delivery is tried three times, being busy does not count', () => {
  const { g, id, dm, take } = setup();
  dm('a', 'b');
  for (let i = 0; i < 5; i++) g.delivery.undelivered(take('b')!.id, true);
  for (let i = 0; i < 3; i++) g.delivery.undelivered(take('b')!.id, false);
  assert.equal(take('b'), null);
  assert.equal(g.views.conversation(id('b'))[0]!.delivery, 'failed');
});

test('one machine cannot answer for another, and joining needs approval', () => {
  const { g, dm, take, needs } = setup();
  dm('a', 'b');
  const d = take('b')!;
  assert.equal(g.delivery.answer(d.id, 'n2', 'fake'), null);
  g.membership.requestJoin('n2', 'PC', 'Windows');
  assert.equal(g.membership.keyOf('n2'), null);
  assert.deepEqual(needs(), ['machine']);
  assert.deepEqual(g.membership.approve('n2', PERSON), g.membership.keyOf('n2'));
  g.membership.remove('n2', PERSON);
  assert.equal(g.membership.keyOf('n2'), null);
});

test('waiting messages expire after a week', () => {
  const { g, clock, id, dm } = setup();
  g.supervision.pause(id('b'), true, PERSON);
  dm('a', 'b');
  clock.now += 8 * 86_400_000;
  g.delivery.sweep();
  assert.equal(g.views.conversation(id('b'))[0]!.delivery, 'expired');
});

test('sending again with the same id returns the first message', () => {
  const { g, id, dm } = setup();
  const first = dm('a', 'b', 'once', true, { clientId: 'same-id-1' });
  assert.equal(dm('a', 'b', 'once', true, { clientId: 'same-id-1' }).id, first.id);
  assert.notEqual(dm('a', 'b', 'once', true, { clientId: 'same-id-2' }).id, first.id);
  assert.equal(g.views.conversation(id('b')).length, 2);
});

test('an answer that comes late, after the message was given up or queued again, counts once', () => {
  const { g, clock, id, dm, take } = setup();
  dm(HUMAN, 'b', 'slow');
  const slow = take('b')!;
  g.delivery.delivered(slow.id);
  clock.now += LIMITS.stuckMs + 1;
  g.delivery.sweep();
  assert.equal(g.views.conversation(id('b'))[0]!.delivery, 'failed');
  assert.equal(g.delivery.answer(slow.id, 'n1', 'here')!.text, 'here');
  assert.equal(g.delivery.answer(slow.id, 'n1', 'here'), null);

  dm(HUMAN, 'b', 'cut off');
  const cut = take('b')!;
  g.delivery.undelivered(cut.id, true);
  assert.equal(g.delivery.answer(cut.id, 'n1', 'done anyway')!.text, 'done anyway');
  assert.equal(take('b'), null, 'it is not delivered a second time');
});

test('only the machine that keeps the messages starts with the right to manage', () => {
  const { g } = setup();
  const can = (id: string) => [...g.membership.scopes(id)].sort();
  g.membership.requestJoin('n2', 'PC', 'Windows');
  assert.deepEqual(can('n2'), []);
  g.membership.approve('n2', PERSON);
  assert.deepEqual(can('n1'), ['agent', 'approve', 'manage', 'node', 'send', 'view']);
  assert.deepEqual(can('n2'), ['agent', 'node', 'send', 'view']);
  g.membership.grant('n2', { canManage: true, canSend: false }, PERSON);
  assert.deepEqual(can('n2'), ['agent', 'manage', 'node', 'view']);
  // Joining anew, or under a name that was trusted, starts from nothing.
  g.membership.requestJoin('n2', 'PC', 'Windows');
  g.membership.approve('n2', PERSON);
  assert.deepEqual(can('n2'), ['agent', 'node', 'send', 'view']);
  assert.throws(() => g.membership.grant('n1', { canManage: false }, PERSON), code('hub'));
  assert.throws(() => g.membership.grant('n2', { canManage: false }, { ...PERSON, via: 'n2' }), code('self'));
  assert.throws(() => g.membership.remove('n1', { ...PERSON, via: 'n2' }), code('hub'));
});

test('every step can be followed back to the request that caused it', () => {
  const { g, id, dm, take } = setup();
  dm(HUMAN, 'a', 'Chuyển sang API mới');
  const first = take('a')!;
  g.delivery.delivered(first.id);
  // While at it, the agent asks another one.
  dm('a', 'b', 'Trường total là số?');
  const second = take('b')!;
  g.delivery.delivered(second.id);
  g.delivery.answer(second.id, 'n1', 'Chuỗi');

  const events = g.views.events({ topics: ['messages', 'runs'] });
  const byId = new Map(events.map((e) => [e.id, e]));
  const path: string[] = [];
  const last = events.find((e) => e.type === 'message.sent')!;
  for (let e = byId.get(last.id); e; e = byId.get(e.causeId ?? '')) path.push(`${e.type} ${e.actor.kind}`);
  assert.deepEqual(path, [
    'message.sent agent',
    'run.started agent',
    'message.sent agent',
    'run.started agent',
    'message.sent member',
  ]);
  assert.equal(last.actor.id, id('b'));
  assert.ok(!JSON.stringify(events).includes('Chuỗi'), 'the text of messages is not copied');
});

test('the record shows what people decided, and cannot be changed', () => {
  const { g, id } = setup();
  g.supervision.limit(id('a'), { cap: 7 }, PERSON);
  g.supervision.limit(id('a'), { cap: 7 }, PERSON); // Nothing new.
  g.supervision.pauseGroup(true, PERSON);
  assert.deepEqual(
    g.views.events({}).map((e) => [e.type, e.actor.via, e.detail]),
    [
      ['group.paused', 'n1', {}],
      ['agent.limited', 'n1', { agent: 'a', cap: 7 }],
    ],
  );
  const older = g.views.events({ before: g.views.events({})[0]!.seq });
  assert.deepEqual(
    older.map((e) => e.type),
    ['agent.limited'],
  );
});
