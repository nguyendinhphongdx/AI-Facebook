import type { Machine, MachineGrants } from '../../protocol/model.ts';
import type { Db } from '../../storage/db.ts';

interface Row {
  id: string;
  name: string;
  os: string;
  key: Uint8Array | null;
  approved: number;
  last_seen: number;
  can_send: number;
  can_approve: number;
  can_manage: number;
}

const toMachine = (r: Row): Machine => ({
  id: r.id,
  name: r.name,
  os: r.os,
  approved: !!r.approved,
  lastSeen: r.last_seen,
  canSend: !!r.can_send,
  canApprove: !!r.can_approve,
  canManage: !!r.can_manage,
});

export class Machines {
  private readonly db: Db;
  constructor(db: Db) {
    this.db = db;
  }

  list(): Machine[] {
    return this.db.all<Row>('SELECT * FROM nodes ORDER BY name').map(toMachine);
  }
  find(id: string): Machine | null {
    const r = this.db.get<Row>('SELECT * FROM nodes WHERE id = ?', id);
    return r ? toMachine(r) : null;
  }
  /** The key a let-in machine connects with. */
  key(id: string): Buffer | null {
    const key = this.db.get<Row>('SELECT * FROM nodes WHERE id = ? AND approved = 1', id)?.key;
    return key ? Buffer.from(key) : null;
  }
  /** Back to the door, whatever it was allowed before. */
  putWaiting(id: string, name: string, os: string): void {
    this.db.run(
      `INSERT INTO nodes (id, name, os, last_seen) VALUES (?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET name = excluded.name, os = excluded.os, last_seen = excluded.last_seen,
         approved = 0, key = NULL, can_send = 1, can_approve = 0, can_manage = 0`,
      id,
      name,
      os,
      this.db.now(),
    );
  }
  /** False when it is not waiting. */
  letIn(id: string, key: Buffer | null): boolean {
    return this.db.run('UPDATE nodes SET approved = 1, key = ? WHERE id = ? AND approved = 0', key, id) > 0;
  }
  grant(id: string, grants: MachineGrants): void {
    this.db.run(
      'UPDATE nodes SET can_send = ?, can_approve = ?, can_manage = ? WHERE id = ?',
      Number(grants.canSend),
      Number(grants.canApprove),
      Number(grants.canManage),
      id,
    );
  }
  seen(id: string, name?: string): void {
    this.db.run('UPDATE nodes SET last_seen = ?, name = coalesce(?, name) WHERE id = ?', this.db.now(), name ?? null, id);
  }
  remove(id: string): void {
    this.db.run('DELETE FROM nodes WHERE id = ?', id);
  }
}
