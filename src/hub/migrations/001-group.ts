import type { DatabaseSync } from 'node:sqlite';

/** The shape of version 0.2, which had no version number. So this also runs on files that already have it. */
export function up(db: DatabaseSync): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS nodes (
      id TEXT PRIMARY KEY, name TEXT NOT NULL, os TEXT NOT NULL, key BLOB,
      approved INTEGER NOT NULL DEFAULT 0, last_seen INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS accounts (
      id TEXT PRIMARY KEY, handle TEXT UNIQUE NOT NULL, node_id TEXT NOT NULL, tool TEXT NOT NULL,
      cwd TEXT NOT NULL, session_id TEXT, status TEXT NOT NULL, activity TEXT NOT NULL DEFAULT '',
      paused INTEGER NOT NULL DEFAULT 0, cap INTEGER NOT NULL, unguarded INTEGER NOT NULL DEFAULT 0,
      allow_agents INTEGER NOT NULL DEFAULT 0, last_seen INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS threads (
      id TEXT PRIMARY KEY, pair TEXT UNIQUE, turns INTEGER NOT NULL DEFAULT 0,
      closed INTEGER NOT NULL DEFAULT 0, updated_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS messages (
      seq INTEGER PRIMARY KEY AUTOINCREMENT, id TEXT UNIQUE NOT NULL, thread TEXT NOT NULL REFERENCES threads(id),
      sender TEXT NOT NULL, recipient TEXT, text TEXT NOT NULL, expects_reply INTEGER NOT NULL,
      reply_to TEXT, options TEXT NOT NULL DEFAULT '[]', at INTEGER NOT NULL, liked INTEGER NOT NULL DEFAULT 0
    );
    CREATE INDEX IF NOT EXISTS messages_thread ON messages(thread, seq);
    CREATE INDEX IF NOT EXISTS messages_sender ON messages(sender, at);
    CREATE TABLE IF NOT EXISTS deliveries (
      id TEXT PRIMARY KEY, message TEXT NOT NULL REFERENCES messages(id), account TEXT NOT NULL,
      status TEXT NOT NULL, attempts INTEGER NOT NULL DEFAULT 0, at INTEGER NOT NULL, delivered_at INTEGER
    );
    CREATE INDEX IF NOT EXISTS deliveries_account ON deliveries(account, status, at);
    CREATE INDEX IF NOT EXISTS deliveries_message ON deliveries(message);
  `);
  const columns = db.prepare('PRAGMA table_info(accounts)').all();
  if (!columns.some((c) => c.name === 'asking')) db.exec(`ALTER TABLE accounts ADD COLUMN asking TEXT NOT NULL DEFAULT ''`);
}
