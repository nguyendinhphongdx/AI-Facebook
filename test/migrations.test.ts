import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { Group } from '../src/hub/group.ts';
import { PublicError } from '../src/protocol/errors.ts';
import { HUMAN } from '../src/protocol/model.ts';

const NOW = 1_798_700_100_000;

/** A group that version 0.2 really wrote, in the middle of work. */
function oldGroup(): { path: string; folder: string } {
  const folder = mkdtempSync(join(tmpdir(), 'parley-old-'));
  const path = join(folder, 'group.db');
  const db = new DatabaseSync(path, { enableForeignKeyConstraints: false }); // The dump lists tables by name.
  db.exec(readFileSync(new URL('./fixtures/group-0.2.sql', import.meta.url), 'utf8'));
  db.close();
  return { path, folder };
}

test('a group from 0.2 keeps everything', () => {
  const { path, folder } = oldGroup();
  const g = new Group(path, () => NOW);
  const state = g.views.group();
  assert.deepEqual(
    state.accounts.map((a) => [a.handle, a.runs, a.cap, a.paused]),
    [
      ['api-server', 0, 50, true],
      ['docs', 1, 200, false],
      ['web-app', 1, 200, false],
    ],
  );
  const web = g.views.byHandle('web-app');
  assert.deepEqual(
    g.views.conversation(web.id).map((m) => [m.text, m.delivery]),
    [
      ['Đổi API chưa?', 'answered'],
      ['Rồi, nhánh feat/orders', null],
      ['Đang gửi dở', 'queued'],
      ['Chờ', 'queued'],
      ['Xóa 214 dòng?', null],
    ],
  );
  assert.equal(state.feed[0]!.post.liked, true);
  assert.equal(state.feed[0]!.comments[0]!.text, 'Tốt');
  assert.equal(state.pausedAll, true);
  assert.deepEqual(
    state.needs.map((n) => n.kind),
    ['question', 'unguarded', 'machine'],
  );
  assert.ok(g.membership.keyOf('pc'), 'machines need not join again');

  // What was under way goes on.
  const docs = g.views.conversation(g.views.byHandle('docs').id)[0]!;
  const delivery = new DatabaseSync(path).prepare('SELECT id FROM deliveries WHERE message = ?').get(docs.id) as { id: string };
  assert.equal(g.delivery.answer(delivery.id, 'pc', 'Xong')!.to, HUMAN);
  g.close();

  assert.ok(g.backup && readdirSync(folder).some((f) => g.backup!.endsWith(f)));
  const copy = new DatabaseSync(g.backup, { readOnly: true });
  assert.equal(copy.prepare('SELECT count(*) AS n FROM messages').get()!.n, 8);
  copy.close();
  const again = new Group(path, () => NOW);
  assert.equal(again.backup, null, 'nothing is left to do the second time');
  again.close();
});

test('a group from before 0.2 had permission questions opens too', () => {
  const { path } = oldGroup();
  const db = new DatabaseSync(path);
  db.exec('ALTER TABLE accounts DROP COLUMN asking');
  db.close();
  const g = new Group(path, () => NOW);
  assert.equal(g.views.byHandle('web-app').asking, '');
  g.close();
});

test('data from a newer version is left alone', () => {
  const { path } = oldGroup();
  const db = new DatabaseSync(path);
  db.exec('PRAGMA user_version = 99');
  const tables = () => new DatabaseSync(path).prepare('SELECT name, sql FROM sqlite_master ORDER BY name').all();
  db.close();
  const before = tables();
  assert.throws(
    () => new Group(path),
    (e) => e instanceof PublicError && e.code === 'newer_data',
  );
  assert.deepEqual(tables(), before);
});

test('the record of events refuses to be rewritten', () => {
  const path = join(mkdtempSync(join(tmpdir(), 'parley-')), 'group.db');
  const g = new Group(path);
  g.supervision.pauseGroup(true, { kind: 'member', id: 'owner', via: 'mac' });
  g.close();
  const db = new DatabaseSync(path);
  assert.throws(() => db.exec(`UPDATE events SET type = 'group.resumed'`), /never changed/);
  assert.throws(() => db.exec('DELETE FROM events'), /never deleted/);
  db.close();
});
