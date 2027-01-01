import {
  CheckIcon,
  CircleStopIcon,
  GaugeIcon,
  HistoryIcon,
  KeyRoundIcon,
  LaptopIcon,
  PauseIcon,
  PlayIcon,
  XIcon,
} from 'lucide-react';
import { useEffect, useState } from 'react';
import { type EventTopic, type GroupEvent, hub } from './api.ts';
import { type Ctx, useAct } from './lib.tsx';
import { Page } from './page.tsx';
import { Button } from './ui/button.tsx';
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from './ui/empty.tsx';

const FILTERS: [string, EventTopic[]][] = [
  ['Tất cả', ['access', 'limits']],
  ['Máy', ['access']],
  ['Giới hạn', ['limits']],
];
const PAGE_SIZE = 50;

const grants = (d: GroupEvent['detail']): string =>
  [d.canSend && 'nhắn tin', d.canApprove && 'duyệt lệnh', d.canManage && 'quản lý nhóm'].filter(Boolean).join(', ') || 'chỉ xem';

function limits(d: GroupEvent['detail']): string {
  const parts = [
    d.cap !== undefined && `tự nghỉ sau ${d.cap} lần gọi một ngày`,
    d.allowAgents !== undefined && (d.allowAgents ? 'được nhận tin từ agent khác' : 'không nhận tin từ agent khác'),
  ];
  return parts.filter(Boolean).join(', ');
}

/** What happened, in one sentence. Kinds of events this page does not know yet are left out. */
function describe(e: GroupEvent): [typeof LaptopIcon, string] | null {
  const d = e.detail;
  switch (e.type) {
    case 'invite.created':
      return [KeyRoundIcon, d.canManage ? 'Bạn tạo mã mời có quyền quản lý nhóm' : 'Bạn tạo mã mời'];
    case 'machine.joined':
      return [CheckIcon, `${d.name} vào nhóm bằng mã mời${d.canManage ? ', được quản lý nhóm' : ''}`];
    case 'machine.asked':
      return [LaptopIcon, `Máy ${d.name} xin vào nhóm`];
    case 'machine.approved':
      return [CheckIcon, `Bạn cho ${d.name} vào nhóm`];
    case 'machine.removed':
      return [XIcon, `Bạn từ chối hoặc gỡ ${d.name}`];
    case 'machine.granted':
      return [KeyRoundIcon, `Bạn đổi quyền của ${d.name}: ${grants(d)}`];
    case 'agent.paused':
      return [PauseIcon, `Bạn cho ${d.agent} nghỉ`];
    case 'agent.resumed':
      return [PlayIcon, `Bạn cho ${d.agent} làm tiếp`];
    case 'agent.limited':
      return [GaugeIcon, `Bạn đổi giới hạn của ${d.agent}: ${limits(d)}`];
    case 'group.paused':
      return [PauseIcon, 'Bạn cho tất cả nghỉ'];
    case 'group.resumed':
      return [PlayIcon, 'Bạn cho tất cả làm tiếp'];
    case 'thread.held':
      return [PauseIcon, `${d.from} và ${d.to} tạm dừng sau ${d.turns} tin liên tục`];
    case 'thread.continued':
      return [PlayIcon, `Bạn cho ${d.from} và ${d.to} nói tiếp`];
    case 'thread.stopped':
      return [CircleStopIcon, `Bạn dừng cuộc trò chuyện của ${d.from} và ${d.to}`];
    default:
      return null;
  }
}

function dayOf(at: number): string {
  const day = new Date(at).toDateString();
  if (day === new Date().toDateString()) return 'Hôm nay';
  if (day === new Date(Date.now() - 86_400_000).toDateString()) return 'Hôm qua';
  return new Date(at).toLocaleDateString('vi-VN', { weekday: 'long', day: 'numeric', month: 'numeric', year: 'numeric' });
}

export function History({ c, version }: { c: Ctx; version: number }) {
  const [filter, setFilter] = useState(0);
  const [events, setEvents] = useState<GroupEvent[] | null>(null);
  const [more, setMore] = useState(false);
  const act = useAct();
  const topics = FILTERS[filter]![1];

  useEffect(() => {
    let live = true;
    hub('events.list', { topics, limit: PAGE_SIZE }).then(
      (latest) => {
        if (!live) return;
        // Older pages that were opened stay open.
        setEvents((old) => [...latest, ...(old ?? []).filter((e) => e.seq < (latest.at(-1)?.seq ?? 0))]);
        setMore((was) => was || latest.length === PAGE_SIZE);
      },
      () => {},
    );
    return () => {
      live = false;
    };
  }, [filter, version]);

  const pick = (i: number) => {
    setEvents(null);
    setMore(false);
    setFilter(i);
  };
  const older = act.on(async () => {
    const next = await hub('events.list', { topics, limit: PAGE_SIZE, before: events!.at(-1)!.seq });
    setEvents([...events!, ...next]);
    setMore(next.length === PAGE_SIZE);
  });

  const days = new Map<string, GroupEvent[]>();
  for (const e of events ?? []) days.set(dayOf(e.at), [...(days.get(dayOf(e.at)) ?? []), e]);
  return (
    <Page title="Nhật ký" note="Ai đã cho phép, chặn hay thay đổi gì, và từ máy nào. Không ghi nội dung tin nhắn.">
      <fieldset className="flex flex-wrap gap-2">
        <legend className="sr-only">Lọc nhật ký</legend>
        {FILTERS.map(([label], i) => (
          <Button
            key={label}
            size="sm"
            variant={i === filter ? 'default' : 'outline'}
            aria-pressed={i === filter}
            onClick={() => pick(i)}
          >
            {label}
          </Button>
        ))}
      </fieldset>
      {events?.length === 0 && (
        <Empty className="border">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <HistoryIcon />
            </EmptyMedia>
            <EmptyTitle>Chưa có gì</EmptyTitle>
            <EmptyDescription>
              Khi bạn cho máy vào nhóm, đổi quyền hay giới hạn một agent, việc đó sẽ được ghi ở đây.
            </EmptyDescription>
          </EmptyHeader>
        </Empty>
      )}
      {[...days].map(([day, list]) => (
        <section key={day}>
          <h2 className="text-muted-foreground pb-2 text-xs font-medium">{day}</h2>
          <ul className="divide-y border-t">
            {list.map((e) => (
              <Entry key={e.id} c={c} e={e} />
            ))}
          </ul>
        </section>
      ))}
      {more && (
        <Button variant="outline" className="self-start" disabled={act.busy} onClick={older}>
          Xem cũ hơn
        </Button>
      )}
      {act.error}
    </Page>
  );
}

function Entry({ c, e }: { c: Ctx; e: GroupEvent }) {
  const described = describe(e);
  if (!described) return null;
  const [Icon, text] = described;
  const from = e.actor.kind === 'member' && e.actor.via ? `, từ ${c.machine(e.actor.via) || 'máy đã gỡ'}` : '';
  return (
    <li className="flex gap-3 py-3">
      <Icon className="text-muted-foreground mt-0.5 size-4 shrink-0" aria-hidden="true" />
      <span className="min-w-0 flex-1 wrap-anywhere">
        {text}
        {from}
      </span>
      <time className="text-muted-foreground" dateTime={new Date(e.at).toISOString()}>
        {new Date(e.at).toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' })}
      </time>
    </li>
  );
}
