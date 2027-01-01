import type { Db } from '../../storage/db.ts';

export class Settings {
  private readonly db: Db;
  constructor(db: Db) {
    this.db = db;
  }
  get paused(): boolean {
    return this.db.get<{ value: string }>(`SELECT value FROM settings WHERE key = 'paused'`)?.value === '1';
  }
  set paused(on: boolean) {
    this.db.run(`INSERT OR REPLACE INTO settings (key, value) VALUES ('paused', ?)`, on ? '1' : '0');
  }
}
