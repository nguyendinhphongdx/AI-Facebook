import { randomBytes, randomUUID } from 'node:crypto';
import { PublicError } from '../../protocol/errors.ts';
import type { Account, Actor, Machine, MachineGrants, Scope, Session, Status } from '../../protocol/model.ts';
import type { Db } from '../../storage/db.ts';
import { freeHandle } from '../policy/handles.ts';
import { LIMITS } from '../policy/limits.ts';
import { scopesOf } from '../policy/permissions.ts';
import type { Repos } from '../repos/index.ts';

/** There is only ever one. */
const INVITE = 'invite';

/** Which machines are in the group, what may be done from them, and which agents they have open. */
export class Membership {
  private readonly db: Db;
  private readonly repos: Repos;
  /** The machine that keeps the messages. Whoever sits there owns the data anyway. */
  private self = '';

  constructor(db: Db, repos: Repos) {
    this.db = db;
    this.repos = repos;
  }

  registerSelf(id: string, name: string, os: string): void {
    this.db.transaction(() => {
      this.self = id;
      this.repos.machines.putWaiting(id, name, os);
      this.repos.machines.letIn(id, null);
      this.repos.machines.grant(id, { canSend: true, canApprove: true, canManage: true });
    });
  }
  /** A machine that knows the password asks to join. It has no access until approved. */
  requestJoin(id: string, name: string, os: string): void {
    if (id === this.self) return;
    this.db.transaction(() => {
      const before = this.repos.machines.find(id);
      this.repos.machines.putWaiting(id, name, os);
      // It asks again every time it reconnects.
      if (before && !before.approved) return;
      this.repos.events.add({
        type: 'machine.asked',
        actor: { kind: 'system', id: 'hub', via: id },
        target: id,
        detail: { name },
      });
    });
  }
  /** Returns the key the machine connects with from now on. */
  approve(id: string, by: Actor): Buffer {
    return this.db.transaction(() => {
      const key = randomBytes(32);
      if (!this.repos.machines.letIn(id, key)) throw new PublicError('unknown_machine', 'Không có máy nào đang chờ với tên này.');
      this.record('machine.approved', id, by);
      return key;
    });
  }
  /** Ends the invitation before it, so that only the newest code works. */
  invite(key: Buffer, canManage: boolean, by: Actor): number {
    return this.db.transaction(() => {
      const expiresAt = this.db.now() + LIMITS.inviteMs;
      this.repos.invites.set(key, canManage, expiresAt);
      this.repos.events.add({ type: 'invite.created', actor: by, target: INVITE, detail: { canManage } });
      return expiresAt;
    });
  }
  inviteKey(): Buffer | null {
    return this.repos.invites.current()?.key ?? null;
  }
  /** A machine that proved it has the code. Returns its own key, or null when the code was used a moment ago. */
  joinInvited(id: string, name: string, os: string): Buffer | null {
    if (id === this.self) return null;
    return this.db.transaction(() => {
      const invite = this.repos.invites.current();
      if (!invite) return null;
      this.repos.invites.clear();
      const key = randomBytes(32);
      this.repos.machines.putWaiting(id, name, os);
      this.repos.machines.letIn(id, key);
      this.repos.machines.grant(id, { canSend: true, canApprove: invite.canManage, canManage: invite.canManage });
      this.repos.events.add({
        type: 'machine.joined',
        actor: { kind: 'system', id: 'hub', via: id },
        target: id,
        cause: this.repos.events.idOf('invite.created', INVITE),
        detail: { name, canManage: invite.canManage },
      });
      return key;
    });
  }
  /** Whether anyone can manage the group from a machine other than this one. */
  hasManagerElsewhere(): boolean {
    return this.repos.machines.list().some((m) => m.id !== this.self && m.canManage && !!this.repos.machines.key(m.id));
  }
  remove(id: string, by: Actor): void {
    if (id === by.via) throw new PublicError('self', 'Không thể gỡ chính máy này từ đây.');
    if (id === this.self) throw new PublicError('hub', 'Không thể gỡ máy đang giữ tin nhắn.');
    this.db.transaction(() => {
      this.record('machine.removed', id, by);
      for (const a of this.repos.accounts.openOn(id)) this.repos.accounts.close(a.id);
      this.repos.machines.remove(id);
    });
  }
  grant(id: string, change: Partial<MachineGrants>, by: Actor): void {
    if (id === this.self) throw new PublicError('hub', 'Máy giữ tin nhắn luôn có đủ quyền.');
    if (id === by.via) throw new PublicError('self', 'Không đổi được quyền của chính máy này. Làm việc đó từ một máy khác.');
    this.db.transaction(() => {
      const m = this.machine(id);
      if (!m.approved) throw new PublicError('unknown_machine', 'Hãy cho máy này vào nhóm trước.');
      const grants = { canSend: m.canSend, canApprove: m.canApprove, canManage: m.canManage, ...change };
      this.repos.machines.grant(id, grants);
      this.record('machine.granted', id, by, grants);
    });
  }

  keyOf(id: string): Buffer | null {
    return this.repos.machines.key(id);
  }
  scopes(id: string): Set<Scope> {
    const m = this.repos.machines.find(id);
    return m?.approved ? scopesOf(m) : new Set();
  }
  seen(id: string, name?: string): void {
    this.repos.machines.seen(id, name);
  }
  machines(): Machine[] {
    return this.repos.machines.list();
  }

  /**
   * Replace what a machine says is open on it. An account belongs to a tool in a
   * folder, so closing a window and opening another there keeps the same account.
   */
  syncSessions(nodeId: string, sessions: Session[]): void {
    const { accounts } = this.repos;
    this.db.transaction(() => {
      for (const a of accounts.openOn(nodeId)) {
        if (!sessions.some((s) => s.id === a.sessionId && s.tool === a.tool)) accounts.close(a.id);
      }
      for (const s of sessions) {
        const known = accounts.findBySession(nodeId, s.tool, s.id) ?? accounts.findClosed(nodeId, s.tool, s.cwd);
        const id = known?.id ?? this.createAccount(nodeId, s);
        accounts.open(id, s, s.status === 'ask' ? (s.asking ?? '').slice(0, LIMITS.askingLength) : '');
      }
    });
  }
  accountOf(nodeId: string, session: { tool: string; id: string }): Account {
    const a = this.repos.accounts.findBySession(nodeId, session.tool, session.id);
    if (!a) throw new PublicError('not_registered', 'Parley does not know this session yet. Try again in a few seconds.');
    return a;
  }

  /** What the hub knows before the machine reports it. */
  setStatus(accountId: string, status: Status): void {
    this.repos.accounts.setStatus(accountId, status);
  }

  private createAccount(nodeId: string, s: Session): string {
    const id = randomUUID();
    const handle = freeHandle(s.cwd, (h) => !!this.repos.accounts.findByHandle(h));
    this.repos.accounts.create({ id, handle, nodeId, tool: s.tool, cwd: s.cwd, cap: LIMITS.runsPerDay });
    return id;
  }
  private machine(id: string): Machine {
    const m = this.repos.machines.find(id);
    if (!m) throw new PublicError('unknown_machine', 'Không tìm thấy máy này.');
    return m;
  }
  private record(
    type: 'machine.approved' | 'machine.removed' | 'machine.granted',
    id: string,
    actor: Actor,
    detail: object = {},
  ): void {
    const cause = type === 'machine.approved' ? this.repos.events.idOf('machine.asked', id) : null;
    this.repos.events.add({ type, actor, target: id, cause, detail: { name: this.machine(id).name, ...detail } });
  }
}
