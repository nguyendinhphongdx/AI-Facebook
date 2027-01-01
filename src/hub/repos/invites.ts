import type { Db } from '../../storage/db.ts';

interface Row {
  key: Uint8Array;
  can_manage: number;
  expires_at: number;
}

export class Invites {
  private readonly db: Db;
  constructor(db: Db) {
    this.db = db;
  }

  set(key: Buffer, canManage: boolean, expiresAt: number): void {
    this.db.run(
      'INSERT OR REPLACE INTO invites (id, key, can_manage, expires_at) VALUES (1, ?, ?, ?)',
      key,
      Number(canManage),
      expiresAt,
    );
  }
  /** The one that can still be used. */
  current(): { key: Buffer; canManage: boolean } | null {
    const r = this.db.get<Row>('SELECT * FROM invites WHERE expires_at > ?', this.db.now());
    return r ? { key: Buffer.from(r.key), canManage: !!r.can_manage } : null;
  }
  clear(): void {
    this.db.run('DELETE FROM invites');
  }
}
