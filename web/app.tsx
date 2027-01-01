import '@fontsource/be-vietnam-pro/vietnamese-400.css';
import '@fontsource/be-vietnam-pro/vietnamese-500.css';
import '@fontsource/be-vietnam-pro/vietnamese-600.css';
import '@fontsource/be-vietnam-pro/latin-400.css';
import '@fontsource/be-vietnam-pro/latin-500.css';
import '@fontsource/be-vietnam-pro/latin-600.css';
import {
  BellIcon,
  HistoryIcon,
  InboxIcon,
  LaptopIcon,
  MenuIcon,
  NewspaperIcon,
  PauseIcon,
  PlayIcon,
  SearchIcon,
} from 'lucide-react';
import { type ReactNode, useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { api, type Group, hub, type State } from './api.ts';
import { Chat } from './chat.tsx';
import { History } from './history.tsx';
import { AgentAvatar, type Ctx, readMarks, saveMarks, statusOf, toolName, useAct } from './lib.tsx';
import { Feed, Machines, Needs, Nobody } from './pages.tsx';
import { Button } from './ui/button.tsx';
import { cn } from './ui/cn.ts';
import { Input } from './ui/input.tsx';
import { Sheet, SheetContent, SheetDescription, SheetTitle, SheetTrigger } from './ui/sheet.tsx';
import { isStuck, Welcome } from './welcome.tsx';

function useRoute(): string[] {
  const read = () => location.hash.replace(/^#\/?/, '').split('/');
  const [route, setRoute] = useState(read);
  useEffect(() => {
    const on = () => setRoute(read());
    addEventListener('hashchange', on);
    return () => removeEventListener('hashchange', on);
  }, []);
  return route;
}

/** Tells the person, when they are looking elsewhere, that something needs them or was answered. */
function useNotices(group: Group | null): void {
  const before = useRef<{ needs: number; latest: Record<string, number> } | null>(null);
  const needs = group?.needs.length ?? 0;
  const answers = JSON.stringify(group?.latest ?? {});
  useEffect(() => {
    document.title = needs ? `(${needs}) Parley` : 'Parley';
  }, [needs]);
  useEffect(() => {
    if (!group) return;
    const was = before.current;
    before.current = { needs, latest: group.latest };
    if (!was || !document.hidden || !('Notification' in window) || Notification.permission !== 'granted') return;
    const show = (title: string, body: string, hash: string) => {
      const n = new Notification(title, { body, tag: hash });
      n.onclick = () => {
        focus();
        location.hash = hash;
        n.close();
      };
    };
    if (needs > was.needs) return show('Có việc cần bạn', `${needs} việc đang chờ bạn trả lời`, '#/can-ban');
    const from = group.accounts.find((a) => (group.latest[a.id] ?? 0) > (was.latest[a.id] ?? 0));
    if (from) show(`${from.handle} vừa trả lời`, 'Bấm để xem', `#/agent/${from.id}`);
  }, [needs, answers]);
}

/** Agents with an answer the person has not opened. */
function useUnread(group: Group | null, viewing: string | undefined): Set<string> {
  const [marks, setMarks] = useState(readMarks);
  const answers = JSON.stringify(group?.latest ?? {});
  useEffect(() => {
    if (!group) return;
    // The first time, everything so far counts as read.
    const next = marks ? { ...marks } : { ...group.latest };
    if (viewing && !document.hidden) next[viewing] = group.latest[viewing] ?? 0;
    if (JSON.stringify(next) === JSON.stringify(marks)) return;
    setMarks(next);
    saveMarks(next);
  }, [answers, viewing, !group]);
  return new Set(
    !group || !marks ? [] : Object.keys(group.latest).filter((id) => id !== viewing && group.latest[id]! > (marks[id] ?? 0)),
  );
}

function App() {
  const [state, setState] = useState<State | null>(null);
  const [last, setLast] = useState<Group | null>(null);
  const [error, setError] = useState('');
  const [setup, setSetup] = useState(false);
  const [version, setVersion] = useState(0);
  const [menu, setMenu] = useState(false);
  const route = useRoute();
  useEffect(() => setMenu(false), [route]);
  useNotices(state?.group ?? null);
  const unread = useUnread(state?.group ?? null, route[0] === 'agent' ? route[1] : undefined);

  useEffect(() => {
    let running = false;
    let again = false;
    const load = async () => {
      if (running) {
        again = true;
        return;
      }
      running = true;
      try {
        const s = await api<State>('state');
        setState(s);
        if (s.group) setLast(s.group);
        // A machine that is not set up yet stays in the first-run screens to the end.
        if (!s.hub) setSetup(true);
        setVersion((v) => v + 1);
        setError('');
      } catch (e) {
        setError((e as Error).message);
      }
      running = false;
      if (again) {
        again = false;
        void load();
      }
    };
    const events = new EventSource('/api/events');
    events.onmessage = load;
    void load();
    // Discovery and "5 minutes ago" move on without an event.
    const timer = setInterval(load, 5000);
    return () => {
      events.close();
      clearInterval(timer);
    };
  }, []);

  if (!state) return <Center>{error || 'Đang mở Parley…'}</Center>;
  const [view, id] = route;
  const again = view === 'chon-may';
  if (setup || !state.hub || isStuck(state.join) || again) {
    return (
      <Welcome
        state={state}
        again={again}
        done={() => {
          setSetup(!state.hub);
          if (again) location.hash = '#/';
        }}
      />
    );
  }
  const group = state.group ?? last;
  const trouble =
    error ||
    (state.join === 'version' ? `${state.hub.name} đang chạy phiên bản Parley khác. Hãy cập nhật cả hai máy.` : '') ||
    (state.join === 'removed'
      ? `${state.hub.name} không còn nhận máy này: nó đã bị gỡ khỏi nhóm, hoặc tin nhắn đã chuyển đi nơi khác. Vào lại bằng mã mời.`
      : '') ||
    (state.moving ? 'Tin nhắn đang được chuyển sang máy khác, nên chưa gửi được tin mới. Làm tiếp ở trang Máy.' : '') ||
    (!state.group ? `Mất nối với ${state.hub.name}. Kiểm tra Parley đang mở trên máy đó.` : '');
  if (!group)
    return (
      <Center>
        <p className="max-w-sm">{trouble}</p>
        <Button variant="outline" asChild>
          <a href="#/chon-may">Chọn máy khác</a>
        </Button>
      </Center>
    );

  const accounts = new Map(group.accounts.map((a) => [a.id, a]));
  const nodes = new Map(group.nodes.map((n) => [n.id, n.name]));
  const c: Ctx = {
    state,
    group,
    who: (x) => accounts.get(x),
    machine: (x) => nodes.get(x) ?? '',
    can: (scope) => group.can.includes(scope),
  };
  const agent = view === 'agent' && id ? c.who(id) : undefined;
  const rival = state.isHub && group.nodes.length < 2 ? state.peers.find((p) => p.isHub) : undefined;
  return (
    <div className="flex h-full">
      <aside className="bg-sidebar hidden w-72 shrink-0 border-r md:block">
        <Sidebar c={c} view={view ?? ''} id={id} unread={unread} />
      </aside>
      <div className="flex min-w-0 flex-1 flex-col">
        <div className="flex items-center gap-2 border-b px-2 py-2 md:hidden">
          <Sheet open={menu} onOpenChange={setMenu}>
            <SheetTrigger asChild>
              <Button variant="ghost" size="icon" aria-label="Mở danh sách">
                <MenuIcon />
              </Button>
            </SheetTrigger>
            <SheetContent side="left" className="bg-sidebar w-72 gap-0 p-0">
              <SheetTitle className="sr-only">Danh sách</SheetTitle>
              <SheetDescription className="sr-only">Trang và agent</SheetDescription>
              <Sidebar c={c} view={view ?? ''} id={id} unread={unread} />
            </SheetContent>
          </Sheet>
          <span className="font-semibold">Parley</span>
          {group.needs.length > 0 && (
            <Button
              variant="outline"
              size="sm"
              className="bg-ask-soft border-ask-line dark:bg-ask-soft dark:border-ask-line ml-auto"
              asChild
            >
              <a href="#/can-ban">Cần bạn: {group.needs.length}</a>
            </Button>
          )}
        </div>
        {trouble && (
          <Banner>
            {trouble}{' '}
            <a className="underline" href={state.moving ? '#/may' : '#/chon-may'}>
              {state.moving ? 'Xem' : 'Chọn máy khác'}
            </a>
          </Banner>
        )}
        {rival && (
          <Banner>
            {rival.name} cũng đang giữ tin nhắn nên hai máy chưa thấy nhau.{' '}
            <a className="underline" href="#/chon-may">
              Vào nhóm của {rival.name}
            </a>
          </Banner>
        )}
        {group.pausedAll && <Banner>Tất cả agent đang nghỉ. Tin mới sẽ chờ tới khi bạn bấm Làm tiếp.</Banner>}
        <main className="min-h-0 flex-1">
          {view === 'can-ban' ? (
            <Needs c={c} />
          ) : view === 'may' ? (
            <Machines c={c} />
          ) : view === 'nhat-ky' ? (
            <History c={c} version={version} />
          ) : agent ? (
            <Chat c={c} a={agent} version={version} />
          ) : !group.accounts.length && !group.feed.length ? (
            <Nobody />
          ) : (
            <Feed c={c} />
          )}
        </main>
      </div>
    </div>
  );
}

const Center = ({ children }: { children: ReactNode }) => (
  <div className="text-muted-foreground flex h-full flex-col items-center justify-center gap-4 p-6 text-center">{children}</div>
);
const Banner = ({ children }: { children: ReactNode }) => (
  <p role="status" className="bg-ask-soft border-ask-line border-b px-4 py-2 md:px-6">
    {children}
  </p>
);

/** Browsers only allow asking after a click. */
function NoticeButton() {
  const [state, setState] = useState(() => ('Notification' in window ? Notification.permission : 'denied'));
  if (state !== 'default') return null;
  return (
    <Button
      variant="ghost"
      className="text-muted-foreground justify-start px-2"
      onClick={() => void Notification.requestPermission().then(setState)}
    >
      <BellIcon />
      Báo khi có việc cần tôi
    </Button>
  );
}

function Sidebar({ c, view, id, unread }: { c: Ctx; view: string; id?: string; unread: Set<string> }) {
  const [query, setQuery] = useState('');
  const act = useAct();
  const q = query.trim().toLowerCase();
  const needs = c.group.needs.length;
  const pages: [string, string, typeof InboxIcon][] = [
    ['', 'Bảng tin', NewspaperIcon],
    ['can-ban', 'Cần bạn', InboxIcon],
    ['may', 'Máy', LaptopIcon],
    ['nhat-ky', 'Nhật ký', HistoryIcon],
  ];
  const row = 'hover:bg-accent flex items-center gap-3 rounded-md px-2 aria-[current=page]:bg-accent';
  const groups = c.group.nodes
    .map((n) => ({
      n,
      list: c.group.accounts.filter(
        (a) => a.nodeId === n.id && `${a.handle} ${toolName(a.tool)} ${n.name}`.toLowerCase().includes(q),
      ),
    }))
    .filter((g) => g.list.length);
  return (
    <div className="flex h-full flex-col gap-4 overflow-y-auto p-3">
      <div className="flex h-8 items-center justify-between px-2">
        <span className="text-base font-semibold tracking-tight">Parley</span>
      </div>
      <nav aria-label="Trang" className="flex flex-col gap-0.5">
        {pages.map(([to, label, Icon]) => (
          <a key={to} href={`#/${to}`} aria-current={view === to ? 'page' : undefined} className={cn(row, 'h-9 font-medium')}>
            <Icon className="text-muted-foreground size-4" />
            {label}
            {to === 'can-ban' && needs > 0 && (
              <span className="bg-ask ml-auto min-w-5 rounded-full px-1.5 text-center text-xs leading-5 font-semibold text-black">
                {needs}
              </span>
            )}
          </a>
        ))}
        <span className="sr-only" role="status">
          {needs ? `${needs} việc đang cần bạn` : ''}
        </span>
      </nav>
      <div className="relative">
        <SearchIcon className="text-muted-foreground absolute top-2.5 left-2.5 size-4" />
        <Input
          type="search"
          aria-label="Tìm agent"
          placeholder="Tìm agent, máy"
          className="bg-background pl-8"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
      </div>
      <div className="flex flex-1 flex-col gap-4">
        {groups.map(({ n, list }) => (
          <section key={n.id} aria-label={n.name} className="flex flex-col gap-0.5">
            <h2 className="text-muted-foreground truncate px-2 pb-1 text-xs font-medium">{n.name}</h2>
            {list.map((a) => (
              <a
                key={a.id}
                href={`#/agent/${a.id}`}
                aria-current={view === 'agent' && id === a.id ? 'page' : undefined}
                className={cn(row, 'py-1.5')}
              >
                <AgentAvatar a={a} />
                <span className="min-w-0 flex-1">
                  <span className={cn('block truncate font-medium', a.status === 'offline' && 'text-muted-foreground')}>
                    {a.handle}
                  </span>
                  <span className="text-muted-foreground block truncate text-xs">
                    {a.status === 'busy' && a.activity ? a.activity : `${toolName(a.tool)}, ${statusOf(a).toLowerCase()}`}
                  </span>
                </span>
                {unread.has(a.id) && (
                  <span className="bg-foreground size-2 shrink-0 rounded-full">
                    <span className="sr-only">Có trả lời mới</span>
                  </span>
                )}
              </a>
            ))}
          </section>
        ))}
        {!groups.length && (
          <p className="text-muted-foreground px-2">{q ? 'Không có agent nào khớp.' : 'Chưa có agent nào mở.'}</p>
        )}
      </div>
      <NoticeButton />
      <Button variant="outline" disabled={act.busy} onClick={act.on(() => hub('group.pause', { on: !c.group.pausedAll }))}>
        {c.group.pausedAll ? (
          <>
            <PlayIcon />
            Làm tiếp
          </>
        ) : (
          <>
            <PauseIcon />
            Cho tất cả nghỉ
          </>
        )}
      </Button>
      {act.error}
    </div>
  );
}

createRoot(document.getElementById('app')!).render(<App />);
