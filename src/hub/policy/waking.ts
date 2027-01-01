import type { Account } from '../../protocol/model.ts';

type Wakeable = Pick<Account, 'status' | 'paused' | 'runs' | 'cap' | 'unguarded' | 'allowAgents'>;

/** Each turn costs money and attention, so an agent is only woken when it is free and allowed. */
export const mayWake = (a: Wakeable, group: { paused: boolean }): boolean =>
  a.status === 'idle' && !a.paused && !group.paused && a.runs < a.cap;

/** A window that never asks its user would act on another agent's words right away. */
export const onlyFromPeople = (a: Pick<Account, 'unguarded' | 'allowAgents'>): boolean => a.unguarded && !a.allowAgents;
