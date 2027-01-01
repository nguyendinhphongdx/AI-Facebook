import type { MachineGrants, Scope } from '../../protocol/model.ts';

/** What may be asked from a machine. Being in the group is enough to look and to speak for its own agents. */
export function scopesOf(grants: MachineGrants): Set<Scope> {
  const scopes = new Set<Scope>(['node', 'agent', 'view']);
  if (grants.canSend) scopes.add('send');
  if (grants.canApprove) scopes.add('approve');
  if (grants.canManage) scopes.add('manage');
  return scopes;
}
