import { chmodSync, existsSync, mkdirSync, readdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { PublicError } from '../protocol/errors.ts';
import type { Group } from './group.ts';
import { MIGRATIONS } from './migrations/index.ts';

const DAY = 86_400_000;
const KEEP = 7;
const NAME = /^group-(\d+)\.db$/;
const GROUP_KEY = 'group_key';

/**
 * One file with everything that another machine needs to take over. Whoever has
 * it can read every message and let machines in, so only its owner may read it.
 */
export function exportGroup(group: Group, groupKey: string, file: string): void {
  if (existsSync(file)) throw new PublicError('exists', `Đã có file ${file}. Hãy chọn tên khác.`);
  group.copyTo(file);
  chmodSync(file, 0o600);
  const db = new DatabaseSync(file);
  db.prepare('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)').run(GROUP_KEY, groupKey);
  db.exec('DELETE FROM invites');
  db.close();
}

/** Checks the file before anything is replaced, and takes out the key that only travels with it. */
export function importGroup(file: string, target: string): { groupKey: string; messages: number } {
  if (!existsSync(file)) throw new PublicError('missing', `Không thấy file ${file}.`);
  const source = new DatabaseSync(file, { readOnly: true });
  try {
    const version = source.prepare('PRAGMA user_version').get()!.user_version as number;
    if (version > MIGRATIONS.length)
      throw new PublicError('newer_data', 'File này do bản Parley mới hơn tạo ra. Hãy cập nhật Parley.');
    const whole = source.prepare('PRAGMA integrity_check').get()!.integrity_check === 'ok';
    if (!whole || !source.prepare(`SELECT 1 FROM sqlite_master WHERE name = 'deliveries'`).get()) throw notOurs(file);
    source.prepare('VACUUM INTO ?').run(target);
  } catch (e) {
    throw e instanceof PublicError ? e : notOurs(file);
  } finally {
    source.close();
  }
  chmodSync(target, 0o600);
  const db = new DatabaseSync(target);
  const groupKey = (db.prepare('SELECT value FROM settings WHERE key = ?').get(GROUP_KEY)?.value as string | undefined) ?? '';
  db.prepare('DELETE FROM settings WHERE key = ?').run(GROUP_KEY);
  const messages = db.prepare('SELECT count(*) AS n FROM messages').get()!.n as number;
  db.close();
  return { groupKey, messages };
}

const notOurs = (file: string) => new PublicError('not_a_backup', `${file} không phải bản sao lưu của Parley, hoặc đã hỏng.`);

/** A copy every day, the last seven kept. */
export class DailyBackups {
  private readonly folder: string;
  private readonly now: () => number;

  constructor(home: string, now: () => number = Date.now) {
    this.folder = join(home, 'backups');
    this.now = now;
  }

  last(): number | null {
    return this.times().at(-1) ?? null;
  }
  /** Does nothing until a day has passed. */
  run(group: Group, groupKey: string): void {
    const last = this.last();
    if (last !== null && this.now() - last < DAY) return;
    mkdirSync(this.folder, { recursive: true, mode: 0o700 });
    exportGroup(group, groupKey, this.path(this.now()));
    for (const old of this.times().slice(0, -KEEP)) rmSync(this.path(old), { force: true });
  }

  private path(time: number): string {
    return join(this.folder, `group-${time}.db`);
  }
  private times(): number[] {
    if (!existsSync(this.folder)) return [];
    return readdirSync(this.folder)
      .flatMap((f) => Number(NAME.exec(f)?.[1] ?? []) || [])
      .sort((a, b) => a - b);
  }
}
