import { Fragment, type ReactNode, useState } from 'react';
import { toolName } from '../src/protocol/model.ts';
import type { Account, Group, Message, Scope, State } from './api.ts';
import { cn } from './ui/cn.ts';

/** Runs one action at a time and shows what went wrong beside it. */
export function useAct() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  return {
    busy,
    error: error ? (
      <p className="text-destructive text-sm" role="alert">
        {error}
      </p>
    ) : null,
    on: (fn: () => Promise<unknown>) => async (e?: { preventDefault(): void }) => {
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

export { toolName };
export const STATUS = { idle: 'Rảnh', busy: 'Đang làm', ask: 'Cần bạn', stopped: 'Bạn vừa ngắt', offline: 'Đã đóng' } as const;
export const statusOf = (a: Account) => (a.paused ? 'Đang nghỉ' : a.runs >= a.cap ? 'Hết lượt hôm nay' : STATUS[a.status]);

export function ago(at: number): string {
  const m = Math.floor((Date.now() - at) / 60_000);
  if (m < 1) return 'vừa xong';
  if (m < 60) return `${m} phút trước`;
  if (m < 1440) return `${Math.floor(m / 60)} giờ trước`;
  return `${Math.floor(m / 1440)} ngày trước`;
}

export interface Ctx {
  state: State;
  group: Group;
  who: (id: string) => Account | undefined;
  machine: (id: string) => string;
  /** Whether the person may do this from here. The hub decides in the end; this only spares them a refusal. */
  can: (scope: Scope) => boolean;
}
/** What has been read, kept in this browser. */
const KEY = 'parley-read';
export function readMarks(): Record<string, number> | null {
  try {
    return JSON.parse(localStorage.getItem(KEY) ?? 'null');
  } catch {
    return null;
  }
}
export function saveMarks(marks: Record<string, number>): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(marks));
  } catch {
    // Private windows may refuse. Then nothing is marked as unread.
  }
}

export const nameOf = (c: Ctx, id: string) => (id === 'human' ? 'Bạn' : (c.who(id)?.handle ?? 'agent đã gỡ'));

/** Where a message is now, in words a person would use. */
export function whereIs(c: Ctx, m: Message): string {
  const a = m.to ? c.who(m.to) : undefined;
  switch (m.delivery) {
    case 'queued':
      if (c.group.pausedAll || a?.paused) return 'Đang nghỉ, tin sẽ chờ';
      if (a && a.runs >= a.cap) return 'Hết lượt hôm nay, tin sẽ chờ';
      if (a?.unguarded && !a.allowAgents && m.from !== 'human') return 'Chờ bạn cho phép';
      if (a?.status === 'stopped') return 'Sẽ tới sau khi bạn gõ tiếp trong cửa sổ đó';
      return a?.status === 'offline' ? 'Sẽ tới khi cửa sổ mở lại' : 'Sẽ tới khi xong việc đang làm';
    case 'sending':
      return 'Đang gửi';
    case 'delivered':
      return 'Đã nhận, đang trả lời';
    case 'held':
      return 'Chờ bạn cho nói tiếp';
    case 'stopped':
      return 'Đã dừng, không gửi';
    case 'failed':
      return 'Không có trả lời';
    case 'expired':
      return 'Quá 7 ngày, không gửi nữa';
    default:
      return '';
  }
}

const DOT = {
  idle: 'bg-idle',
  busy: 'bg-busy',
  ask: 'bg-ask',
  stopped: 'bg-muted-foreground',
  offline: 'bg-background border-2 border-muted-foreground/50',
} as const;

/** Colour is never the only sign: the same status is always written nearby. */
export function Dot({ status, className }: { status: Account['status']; className?: string }) {
  return (
    <span aria-hidden="true" className={cn('relative inline-flex size-2.5 shrink-0', className)}>
      {status === 'busy' && <span className="bg-busy absolute inset-0 rounded-full opacity-60 motion-safe:animate-ping" />}
      <span className={cn('relative size-full rounded-full', DOT[status])} />
    </span>
  );
}

const initials = (handle: string) => {
  const parts = handle.split(/[-_]+/).filter((p) => p && !/^\d+$/.test(p));
  return (parts.length > 1 ? parts[0]![0]! + parts[1]![0]! : handle.slice(0, 2)).toUpperCase();
};

export function AgentAvatar({ a, large }: { a: Account | undefined; large?: boolean }) {
  return (
    <span className="relative h-fit shrink-0" aria-hidden="true">
      <span
        className={cn(
          'bg-secondary text-secondary-foreground flex items-center justify-center rounded-lg font-semibold',
          large ? 'size-10 text-sm' : 'size-8 text-xs',
          a?.status === 'offline' && 'text-muted-foreground',
        )}
      >
        {a ? initials(a.handle) : '?'}
      </span>
      {a && <Dot status={a.status} className="ring-background absolute -right-0.5 -bottom-0.5 rounded-full ring-2" />}
    </span>
  );
}
export const MyAvatar = () => (
  <span
    aria-hidden="true"
    className="bg-primary text-primary-foreground flex size-8 shrink-0 items-center justify-center rounded-full text-xs font-semibold"
  >
    B
  </span>
);

// ---- agent text ----

function inline(c: Ctx, text: string): ReactNode[] {
  return text
    .split(/(`[^`\n]+`|\*\*[^*\n]+\*\*|https?:\/\/[^\s<>()]+[^\s<>().,;:!?]|(?<![\w@])@[a-z0-9_-]+)/gi)
    .map((part, i) => {
      if (part.length > 2 && part.startsWith('`') && part.endsWith('`'))
        return (
          <code key={i} className="bg-muted rounded px-1 py-0.5 font-mono text-[0.9em]">
            {part.slice(1, -1)}
          </code>
        );
      if (part.length > 4 && part.startsWith('**') && part.endsWith('**'))
        return (
          <strong key={i} className="font-semibold">
            {inline(c, part.slice(2, -2))}
          </strong>
        );
      if (/^https?:\/\//i.test(part))
        return (
          <a key={i} href={part} target="_blank" rel="noreferrer noopener" className="underline underline-offset-3">
            {part}
          </a>
        );
      const a = part.startsWith('@') ? c.group.accounts.find((x) => x.handle === part.slice(1).toLowerCase()) : null;
      return a ? (
        <a key={i} href={`#/agent/${a.id}`} className="font-semibold hover:underline">
          {part}
        </a>
      ) : (
        <Fragment key={i}>{part}</Fragment>
      );
    });
}

/** The little Markdown agents write, as elements. Never as HTML: the text is not trusted. */
export function Rich({ c, text }: { c: Ctx; text: string }) {
  const blocks: ReactNode[] = [];
  const lines = text.split('\n');
  for (let i = 0; i < lines.length; ) {
    const line = lines[i]!;
    const key = i;
    const fence = /^\s*```/.test(line);
    const item = /^\s*(?:([-*])|\d+[.)])\s+/;
    if (fence) {
      const body: string[] = [];
      for (i++; i < lines.length && !/^\s*```/.test(lines[i]!); i++) body.push(lines[i]!);
      i++;
      blocks.push(
        <pre key={key} className="bg-muted overflow-x-auto rounded-md p-3 font-mono text-xs leading-relaxed">
          {body.join('\n')}
        </pre>,
      );
    } else if (item.test(line)) {
      const Tag = item.exec(line)![1] ? 'ul' : 'ol';
      const items: ReactNode[] = [];
      for (; i < lines.length && item.test(lines[i]!); i++) items.push(<li key={i}>{inline(c, lines[i]!.replace(item, ''))}</li>);
      blocks.push(
        <Tag key={key} className={cn('flex flex-col gap-1 pl-5', Tag === 'ul' ? 'list-disc' : 'list-decimal')}>
          {items}
        </Tag>,
      );
    } else if (/^#{1,6}\s/.test(line)) {
      blocks.push(
        <p key={key} className="font-semibold">
          {inline(c, line.replace(/^#+\s+/, ''))}
        </p>,
      );
      i++;
    } else if (!line.trim()) i++;
    else {
      const body: ReactNode[] = [];
      for (; i < lines.length && lines[i]!.trim() && !/^\s*```|^#{1,6}\s/.test(lines[i]!) && !item.test(lines[i]!); i++)
        body.push(
          <Fragment key={i}>
            {body.length > 0 && <br />}
            {inline(c, lines[i]!)}
          </Fragment>,
        );
      blocks.push(<p key={key}>{body}</p>);
    }
  }
  return <div className="flex min-w-0 flex-col gap-2.5 leading-relaxed wrap-anywhere">{blocks}</div>;
}
