import type { DatabaseSync } from 'node:sqlite';

/** Who may do what from which machine, and a record of what happened and why. */
export function up(db: DatabaseSync): void {
  db.exec(`
    CREATE TABLE members (id TEXT PRIMARY KEY, name TEXT NOT NULL);
    INSERT INTO members (id, name) VALUES ('owner', 'Bạn');

    ALTER TABLE nodes ADD COLUMN member_id TEXT NOT NULL DEFAULT 'owner';
    ALTER TABLE nodes ADD COLUMN can_send INTEGER NOT NULL DEFAULT 1;
    ALTER TABLE nodes ADD COLUMN can_approve INTEGER NOT NULL DEFAULT 0;
    ALTER TABLE nodes ADD COLUMN can_manage INTEGER NOT NULL DEFAULT 0;

    ALTER TABLE messages ADD COLUMN client_id TEXT;
    CREATE UNIQUE INDEX messages_client ON messages(client_id) WHERE client_id IS NOT NULL;

    -- One turn of an agent, started by a delivery. 'usd' is null when unknown, which is not the same as free.
    CREATE TABLE runs (
      id TEXT PRIMARY KEY, delivery_id TEXT UNIQUE NOT NULL REFERENCES deliveries(id), account_id TEXT NOT NULL,
      session_id TEXT, mode TEXT NOT NULL, status TEXT NOT NULL, started_at INTEGER NOT NULL, ended_at INTEGER,
      usd REAL, error TEXT
    );
    CREATE INDEX runs_account ON runs(account_id, started_at);
    INSERT INTO runs (id, delivery_id, account_id, mode, status, started_at)
      SELECT lower(hex(randomblob(16))), id, account, 'window',
        CASE status WHEN 'delivered' THEN 'running' WHEN 'answered' THEN 'done' ELSE 'failed' END, delivered_at
      FROM deliveries WHERE delivered_at IS NOT NULL;
    ALTER TABLE deliveries DROP COLUMN delivered_at;

    CREATE TABLE events (
      seq INTEGER PRIMARY KEY AUTOINCREMENT, id TEXT UNIQUE NOT NULL, at INTEGER NOT NULL, type TEXT NOT NULL,
      actor_kind TEXT NOT NULL, actor_id TEXT NOT NULL, via TEXT, run_id TEXT, cause_id TEXT, target TEXT,
      detail TEXT NOT NULL DEFAULT '{}'
    );
    CREATE INDEX events_type ON events(type, seq);
    CREATE INDEX events_target ON events(target);
    CREATE INDEX events_cause ON events(cause_id);
    CREATE TRIGGER events_keep_update BEFORE UPDATE ON events BEGIN SELECT RAISE(ABORT, 'events are never changed'); END;
    CREATE TRIGGER events_keep_delete BEFORE DELETE ON events BEGIN SELECT RAISE(ABORT, 'events are never deleted'); END;
  `);
}
