import type { DatabaseSync } from 'node:sqlite';
import { PublicError } from '../protocol/errors.ts';
import type { Db } from './db.ts';

/** One step forward. There is no way back: the copy made before is that. */
export type Migration = (db: DatabaseSync) => void;

/**
 * Bring a file up to date, one all-or-nothing step at a time. A file with
 * something in it is copied first. Returns where the copy is.
 *
 * @param steps Only ever added to. The position is the version, which SQLite keeps in `user_version`.
 */
export function migrate(db: Db, path: string, steps: readonly Migration[]): string | null {
  const from = db.get<{ user_version: number }>('PRAGMA user_version')!.user_version;
  if (from > steps.length) {
    throw new PublicError('newer_data', `${path} do bản Parley mới hơn tạo ra. Hãy cập nhật Parley trên máy này.`);
  }
  if (from === steps.length) return null;
  let copy: string | null = null;
  if (path !== ':memory:' && db.get(`SELECT 1 FROM sqlite_master WHERE type = 'table'`)) {
    copy = `${path}.v${from}-${db.now()}.backup`;
    db.run('VACUUM INTO ?', copy);
  }
  for (let version = from; version < steps.length; version++) {
    db.transaction(() => {
      steps[version]!(db.raw);
      db.raw.exec(`PRAGMA user_version = ${version + 1}`);
    });
  }
  return copy;
}
