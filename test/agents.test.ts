import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import type { ServerResponse } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import type { ToolAdapter, Windows } from '../src/adapters/adapter.ts';
import { ClaudeWindows } from '../src/adapters/claude/windows.ts';
import { marker } from '../src/adapters/prompt.ts';
import { Group } from '../src/hub/group.ts';
import { Hub } from '../src/hub/hub.ts';
import { Agents } from '../src/node/agents.ts';
import { Journal } from '../src/node/journal.ts';
import { deliverySchema } from '../src/protocol/contract.ts';
import type { Actor, Delivery, Session } from '../src/protocol/model.ts';
import { type Link, linkPair, Rpc } from '../src/protocol/rpc.ts';

const PERSON: Actor = { kind: 'member', id: 'owner', via: 'mac' };
const window = (id: string): Session => ({ tool: 'claude', id, cwd: `/w/${id}`, status: 'idle' });

async function until<T>(what: string, fn: () => T): Promise<NonNullable<T>> {
  for (const end = Date.now() + 5000; Date.now() < end; await sleep(5)) {
    const v = fn();
    if (v) return v;
  }
  throw new Error(`Timed out: ${what}`);
}

/** One machine and its hub, both of which can die at any moment. */
function setup() {
  const folder = mkdtempSync(join(tmpdir(), 'parley-agents-'));
  const received: Delivery[] = [];
  let sessions = [window('web')];
  let windows!: Windows;
  let journal!: Journal;
  let agents!: Agents;
  let group!: Group;
  let hub!: Hub;
  let wire: [Link, Link] | null = null;

  const startMachine = () => {
    windows = {
      onChange: () => {},
      onAnswer: () => {},
      start: () => {},
      stop: () => {},
      list: () => sessions,
      deliver: async (d) => void received.push(d),
    };
    journal = new Journal(join(folder, 'machine.db'));
    agents = new Agents([{ id: 'claude', name: 'Claude', windows, installer: null as never } satisfies ToolAdapter], journal);
  };
  const startHub = () => {
    group = new Group(join(folder, 'group.db'));
    group.membership.registerSelf('mac', 'Mac', 'macOS');
    hub = new Hub(group);
  };
  const connect = () => {
    wire = linkPair();
    const [mine, hubs] = wire;
    hub.attach('mac', new Rpc(hubs, (m, p) => hub.handle('mac', m, p)));
    const rpc = new Rpc(mine, (m, p) => (m === 'deliver' ? agents.deliver(deliverySchema.parse(p, '')) : undefined));
    rpc.onClose = () => agents.connect(null);
    agents.connect(rpc);
  };
  const cut = async () => {
    wire?.[0].close();
    await sleep(10);
  };
  startMachine();
  startHub();
  return {
    received,
    answer: (id: string, text: string) => windows.onAnswer(id, text),
    say: (text: string) =>
      agents.call('agent.send', { session: { tool: 'claude', id: 'web' }, to: 'human', text }) as Promise<{ status: string }>,
    ask: (text: string) =>
      group.messaging.send({ from: 'human', to: group.views.byHandle('web').id, text, expectsReply: true, by: PERSON }),
    talk: () => group.views.conversation(group.views.byHandle('web').id).map((m) => [m.text, m.delivery]),
    nudge: () => hub.changed(),
    known: () => until('the window', () => group.views.accounts()[0]?.status === 'idle'),
    close: (ids: Session[]) => (sessions = ids),
    connect,
    cut,
    /** As if the process was killed: nothing gets to finish. */
    restartMachine: async () => {
      await cut();
      journal.close();
      startMachine();
    },
    restartHub: async () => {
      await cut();
      hub.stop();
      startHub();
    },
    end: () => {
      hub.stop();
      journal.close();
    },
  };
}

test('an answer given while the hub is away survives a restart and arrives once', async () => {
  const s = setup();
  s.connect();
  await s.known();
  s.ask('port?');
  s.nudge();
  const d = await until('the delivery', () => s.received[0]);
  await until('it to count as delivered', () => s.talk()[0]![1] === 'delivered');
  await s.cut();
  s.answer(d.id, '4317');
  await s.restartMachine();
  s.connect();
  await until('the answer', () => s.talk().length === 2);
  await s.restartMachine();
  s.connect();
  await sleep(50);
  assert.deepEqual(s.talk(), [
    ['port?', 'answered'],
    ['4317', null],
  ]);
  s.end();
});

test('what an agent says without a connection is sent later, in order', async () => {
  const s = setup();
  s.connect();
  await s.known();
  await s.cut();
  assert.match((await s.say('một')).status, /waits on this machine/);
  await s.say('hai');
  await s.restartMachine();
  s.connect();
  await until('both', () => s.talk().length === 2);
  assert.deepEqual(
    s.talk().map(([t]) => t),
    ['một', 'hai'],
  );
  s.end();
});

test('a message whose receipt got lost is not sent twice', async () => {
  const s = setup();
  s.connect();
  await s.known();
  const saying = s.say('chỉ một lần');
  await until('it to arrive', () => s.talk().length === 1);
  await s.cut();
  await saying;
  s.connect();
  await sleep(100);
  assert.equal(s.talk().length, 1);
  s.end();
});

test('when the hub dies with a message on its way, it is delivered again and answered once', async () => {
  const s = setup();
  s.connect();
  await s.known();
  s.ask('đang gửi');
  s.nudge();
  await until('the delivery', () => s.received[0]);
  await s.restartHub();
  s.connect();
  await until('it to be finished or repeated', () => s.received.length > 1 || s.talk()[0]![1] === 'delivered');
  s.answer(s.received[0]!.id, 'xong');
  await until('the answer', () => s.talk().length === 2);
  s.answer(s.received[0]!.id, 'xong');
  await sleep(50);
  assert.deepEqual(s.talk(), [
    ['đang gửi', 'answered'],
    ['xong', null],
  ]);
  s.end();
});

test('claude: a restart in the middle of a turn does not lose its answer, and never takes another', () => {
  const journal = new Journal(':memory:');
  const res = () => ({ writeHead: () => {}, end: () => {}, once: () => {}, writableEnded: false }) as unknown as ServerResponse;
  const start = () => {
    const w = new ClaudeWindows(journal);
    const answers: [string, string][] = [];
    w.onAnswer = (id, text) => void answers.push([id, text]);
    const hook = (hook_event_name: string, more: object = {}) =>
      w.hook({ session_id: 's', cwd: '/w', hook_event_name, ...more }, res());
    return { answers, hook, end: () => hook('SessionEnd') };
  };
  start().hook('UserPromptSubmit', { prompt: `[${marker('d1')}] You are "web".` });
  const second = start();
  second.hook('Stop', { last_assistant_message: 'the answer' });
  assert.deepEqual(second.answers, [['d1', 'the answer']]);
  second.end();

  start().hook('UserPromptSubmit', { prompt: `[${marker('d2')}] You are "web".` });
  const closed = start();
  closed.hook('UserPromptSubmit', { prompt: 'something private' });
  closed.hook('Stop', { last_assistant_message: 'private answer' });
  assert.deepEqual(closed.answers, [['d2', '']], 'the person went on with something of their own');
  closed.end();
  journal.close();
});
