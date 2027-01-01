import type { DatabaseSync } from 'node:sqlite';

/** At most one invitation at a time. Its key is useless after ten minutes, or after one use. */
export function up(db: DatabaseSync): void {
  db.exec(
    'CREATE TABLE invites (id INTEGER PRIMARY KEY CHECK (id = 1), key BLOB NOT NULL, can_manage INTEGER NOT NULL, expires_at INTEGER NOT NULL);',
  );
}
