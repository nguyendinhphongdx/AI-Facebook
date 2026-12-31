import { useState } from 'preact/hooks';
import type { Account, Group, Message, State } from './api.ts';

export function Button({ main, big, children, ...rest }: { main?: boolean; big?: boolean } & preact.JSX.IntrinsicElements['button']) {
  return <button class={`btn${main ? ' main' : ''}${big ? ' big' : ''}`} {...rest}>{children}</button>;
}

/** Runs one action at a time and shows what went wrong beside it. */
export function useAct() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  return {
    busy,
    error: error ? <p class="error" role="alert">{error}</p> : null,
    on: (fn: () => Promise<unknown>) => async (e?: Event) => {
      e?.preventDefault();
      if (busy) return;
      setBusy(true);
      setError('');
      try {
        await fn();
      } catch (x) {
        setError(x instanceof Error ? x.message : String(x));
      }
      setBusy(false);
    },
  };
}

export const TOOL = { claude: 'Claude', codex: 'Codex' } as const;
export const STATUS = { idle: 'Rảnh', busy: 'Đang làm', ask: 'Cần bạn', offline: 'Đã đóng' } as const;

export const statusOf = (a: Account) => (a.paused ? 'Đang nghỉ' : a.runs >= a.cap ? 'Hết lượt hôm nay' : STATUS[a.status]);
export const card = (a: Account) => (a.status === 'offline' ? 'grey' : a.status === 'ask' ? 'pink' : a.status === 'idle' ? 'yellow' : a.tool === 'codex' ? 'blue' : 'orange');

export function ago(at: number): string {
  const m = Math.floor((Date.now() - at) / 60_000);
  if (m < 1) return 'Vừa xong';
  if (m < 60) return `${m} phút trước`;
  if (m < 1440) return `${Math.floor(m / 60)} giờ trước`;
  return `${Math.floor(m / 1440)} ngày trước`;
}

export interface Ctx {
  state: State;
  group: Group;
  who: (id: string) => Account | undefined;
  machine: (id: string) => string;
}
export const nameOf = (c: Ctx, id: string) => (id === 'human' ? 'Bạn' : c.who(id)?.handle ?? 'agent đã gỡ');

/** Agent text is shown as text. Only known names become links. */
export function Text({ c, text }: { c: Ctx; text: string }) {
  return <p class="text">{text.split(/((?:^|(?<=[^\w@]))@[a-z0-9_-]+)/gi).map((part, i) => {
    const a = part.startsWith('@') ? c.group.accounts.find((x) => x.handle === part.slice(1).toLowerCase()) : null;
    return a ? <a key={i} class="mention" href={`#/ho-so/${a.id}`}>{part}</a> : part;
  })}</p>;
}

/** Where a message is now, in words a person would use. */
export function whereIs(c: Ctx, m: Message): string {
  const a = m.to ? c.who(m.to) : undefined;
  switch (m.delivery) {
    case 'queued':
      if (c.group.pausedAll || a?.paused) return 'Đang nghỉ, tin sẽ chờ';
      if (a && a.runs >= a.cap) return 'Hết lượt hôm nay, tin sẽ chờ';
      if (a?.unguarded && !a.allowAgents && m.from !== 'human') return 'Chờ bạn cho phép';
      return a?.status === 'offline' ? 'Sẽ tới khi mở lại' : 'Sẽ tới khi nó xong việc';
    case 'sending': return 'Đang đưa tin vào cửa sổ';
    case 'delivered': return 'Đã nhận, đang làm';
    case 'held': return 'Chờ bạn cho nói tiếp';
    case 'stopped': return 'Đã dừng, không gửi';
    case 'failed': return 'Không có trả lời';
    case 'expired': return 'Quá 7 ngày, không gửi nữa';
    default: return '';
  }
}
