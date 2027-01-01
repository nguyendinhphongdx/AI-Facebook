import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Group } from '../src/hub/group.ts';
import { Hub } from '../src/hub/hub.ts';
import { contract, type Method } from '../src/protocol/contract.ts';
import { PublicError } from '../src/protocol/errors.ts';
import type { Actor, Session } from '../src/protocol/model.ts';
import { array, integer, object, oneOf, optional, string } from '../src/protocol/schema.ts';

const ME: Actor = { kind: 'member', id: 'owner', via: 'hub' };

/** A hub with one more machine, `pc`, that may do no more than any newcomer. */
function setup(t: { after: (fn: () => void) => void }) {
  const g = new Group(':memory:');
  g.membership.registerSelf('hub', 'Mac', 'macOS');
  g.membership.requestJoin('pc', 'PC', 'Windows');
  g.membership.approve('pc', ME);
  const window = (id: string): Session => ({ tool: 'claude', id, cwd: `/w/${id}`, status: 'busy' });
  g.membership.syncSessions('hub', [window('mine')]);
  g.membership.syncSessions('pc', [window('theirs')]);
  const hub = new Hub(g);
  t.after(() => hub.stop());
  const refused = async (node: string, method: string, input: object = {}) => {
    try {
      await hub.handle(node, method, input);
      return null;
    } catch (e) {
      if (e instanceof PublicError) return e.code;
      throw e;
    }
  };
  return { g, refused, account: (h: string) => g.views.byHandle(h).id };
}

/** Something that passes each command's schema, so that only the permission can stand in the way. */
const INPUT: Record<Method, object> = {
  ping: {},
  'sessions.sync': { sessions: [] },
  'deliveries.answer': { id: 'x', text: 'x' },
  'agent.find': { session: { tool: 'claude', id: 'theirs' } },
  'agent.send': { session: { tool: 'claude', id: 'theirs' }, to: 'human', text: 'x' },
  'agent.post': { session: { tool: 'claude', id: 'theirs' }, text: 'x' },
  'agent.feed': { session: { tool: 'claude', id: 'theirs' } },
  'agent.activity': { session: { tool: 'claude', id: 'theirs' }, text: 'x' },
  'state.get': {},
  'conversations.get': { account: 'x' },
  'events.list': {},
  'messages.send': { account: 'x', text: 'x' },
  'posts.create': { text: 'x' },
  'posts.comment': { post: 'x', text: 'x' },
  'posts.like': { id: 'x', on: true },
  'threads.continue': { id: 'x' },
  'threads.stop': { id: 'x' },
  'group.pause': { on: true },
  'accounts.pause': { id: 'x', on: true },
  'accounts.update': { id: 'x' },
  'invites.create': {},
  'nodes.approve': { id: 'x' },
  'nodes.remove': { id: 'x' },
  'nodes.grant': { id: 'x' },
};

test('a machine outside the group can do nothing at all', async (t) => {
  const { refused, account } = setup(t);
  for (const method of Object.keys(contract)) {
    const input = method === 'accounts.update' ? { id: account('mine') } : INPUT[method as Method];
    assert.equal(await refused('stranger', method, input), 'not_allowed', method);
  }
});

test('a newcomer can look and talk, but not manage', async (t) => {
  const { g, refused, account } = setup(t);
  assert.equal(await refused('pc', 'messages.send', { account: account('mine'), text: 'hi' }), null);
  assert.equal(await refused('pc', 'nodes.grant', { id: 'pc', canManage: true }), 'not_allowed');
  assert.equal(await refused('pc', 'nodes.remove', { id: 'hub' }), 'not_allowed');
  assert.equal(await refused('pc', 'accounts.update', { id: account('mine'), cap: 1 }), 'not_allowed');
  assert.equal(
    await refused('pc', 'accounts.update', { id: account('theirs'), cap: 1 }),
    null,
    'its own agents are its own business',
  );
  g.membership.grant('pc', { canSend: false }, ME);
  assert.equal(await refused('pc', 'messages.send', { account: account('mine'), text: 'hi' }), 'not_allowed');
  assert.equal(await refused('pc', 'group.pause', { on: true }), 'not_allowed');
  assert.equal(await refused('pc', 'state.get'), null);
  g.membership.remove('pc', ME);
  assert.equal(await refused('pc', 'state.get'), 'not_allowed');
});

test('an agent cannot speak as one on another machine', async (t) => {
  const { refused } = setup(t);
  assert.equal(
    await refused('pc', 'agent.send', { ...INPUT['agent.send'], session: { tool: 'claude', id: 'mine' } }),
    'not_registered',
  );
});

test('what does not fit the contract never reaches the hub', async (t) => {
  const { refused } = setup(t);
  assert.equal(await refused('hub', 'nodes.explode'), 'unknown_method');
  assert.equal(await refused('hub', 'constructor'), 'unknown_method');
  assert.equal(
    await refused('hub', 'sessions.sync', { sessions: [{ tool: 'claude', id: 'x', cwd: '/', status: 'hacked' }] }),
    'bad_request',
  );
  assert.equal(await refused('hub', 'group.pause', { on: 'yes' }), 'bad_request');
  assert.equal(await refused('hub', 'messages.send', { text: 'x' }), 'bad_request');
});

test('schemas say what is wrong, where, and drop what they do not know', () => {
  const s = object({ name: string({ max: 3 }), tags: optional(array(oneOf('a', 'b'), 2)), n: optional(integer(1, 5)) });
  assert.deepEqual(s.parse({ name: 'x', tags: ['a'], n: null, extra: 1 }, ''), { name: 'x', tags: ['a'] });
  const says = (v: unknown) => {
    try {
      s.parse(v, '');
      return '';
    } catch (e) {
      return (e as Error).message;
    }
  };
  assert.equal(says({ name: 'long' }), '"name" must be at most 3 characters.');
  assert.equal(says({ name: 'x', tags: ['a', 'c'] }), '"tags[1]" must be one of a, b.');
  assert.equal(says({ name: 'x', n: 1.5 }), '"n" must be a whole number from 1 to 5.');
  assert.match(says([]), /must be an object/);
});
