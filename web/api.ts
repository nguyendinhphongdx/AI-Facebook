import type { Account, Message, Need, NodeRow, Tool } from '../src/hub/store.ts';
import type { ToolState } from '../src/adapters/install.ts';

export type { Account, Message, Need, Tool, ToolState };

export interface Group {
  pausedAll: boolean;
  accounts: Account[];
  needs: Need[];
  feed: { post: Message; comments: Message[] }[];
  nodes: (NodeRow & { online: boolean })[];
  latest: Record<string, number>;
}
export interface State {
  id: string;
  name: string;
  os: string;
  addresses: string[];
  hasPassword: boolean;
  hub: { id: string; name: string } | null;
  isHub: boolean;
  join: 'none' | 'searching' | 'waiting' | 'refused' | 'connected' | 'version';
  peers: { id: string; name: string; os: string; isHub: boolean; address: string }[];
  /** Null while the machine that keeps the messages cannot be reached. */
  group: Group | null;
}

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
