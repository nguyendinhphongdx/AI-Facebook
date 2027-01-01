import type { ToolState } from '../src/adapters/adapter.ts';
import type { PageState as State, SystemState } from '../src/local/page.ts';
import type { Input, Invite, Method, Output } from '../src/protocol/contract.ts';
import type {
  Account,
  EventTopic,
  GroupState as Group,
  GroupEvent,
  Machine,
  Message,
  Need,
  Scope,
} from '../src/protocol/model.ts';

export type { Account, EventTopic, Group, GroupEvent, Invite, Machine, Message, Need, Scope, State, SystemState, ToolState };

/** What concerns this machine alone. */
export async function api<T = unknown>(method: string, params: object = {}): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`/api/${method}`, { method: 'POST', body: JSON.stringify(params) });
  } catch {
    throw new Error('Parley đã tắt trên máy này. Mở lại từ terminal.');
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error?.message ?? 'Có lỗi, thử lại nhé.');
  return data.result;
}

/** What the whole group shares, with the types of the contract. */
export const hub = <M extends Method>(method: M, input: Input<M>): Promise<Output<M>> => api<Output<M>>(method, input);
