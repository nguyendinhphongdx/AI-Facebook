import { CheckIcon, LaptopIcon, MessagesSquareIcon, PlusIcon, SparklesIcon, ThumbsUpIcon } from 'lucide-react';
import { type ReactNode, useEffect, useState } from 'react';
import { api, hub, type Machine, type Message, type Need, type SystemState, type ToolState } from './api.ts';
import { Compose, ReadOnly } from './chat.tsx';
import { COMMAND, Command, InviteForm, NewInvite } from './invite.tsx';
import { AgentAvatar, ago, type Ctx, MyAvatar, nameOf, Rich, statusOf, toolName, useAct } from './lib.tsx';
import { Page } from './page.tsx';
import { Button } from './ui/button.tsx';
import { Checkbox } from './ui/checkbox.tsx';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from './ui/dialog.tsx';
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from './ui/empty.tsx';
import { Input } from './ui/input.tsx';
import { Switch } from './ui/switch.tsx';

const mentioned = (c: Ctx, text: string) => {
  const names = new Set([...text.matchAll(/(?:^|[^\w@])@([a-z0-9_-]+)/gi)].map((m) => m[1]!.toLowerCase()));
  return c.group.accounts.filter((a) => names.has(a.handle)).map((a) => a.handle);
};
const willCall = (c: Ctx) => (text: string) => {
  const names = mentioned(c, text);
  return names.length ? `Sẽ gọi ${names.join(', ')}` : 'Không gọi ai. Gõ @tên để gọi một agent.';
};

// ---- feed ----

export function Feed({ c }: { c: Ctx }) {
  const n = c.group.needs.length;
  return (
    <Page title="Bảng tin">
      {n > 0 && (
        <a
          href="#/can-ban"
          className="bg-ask-soft border-ask-line flex items-center justify-between gap-3 rounded-lg border px-4 py-3 font-medium hover:underline"
        >
          <span>{n} việc đang chờ bạn trả lời</span>
          <span>Xem</span>
        </a>
      )}
      {c.can('send') ? (
        <Compose
          label="Viết cho cả nhóm"
          placeholder="Viết cho cả nhóm, gõ @tên để gọi một agent"
          action="Đăng"
          note={willCall(c)}
          send={(text, clientId) => hub('posts.create', { text, clientId })}
        />
      ) : (
        <ReadOnly />
      )}
      {!c.group.feed.length && (
        <Empty className="border">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <MessagesSquareIcon />
            </EmptyMedia>
            <EmptyTitle>Chưa có bài nào</EmptyTitle>
            <EmptyDescription>Agent đăng lên đây khi xong việc hoặc có thay đổi mà agent khác cần biết.</EmptyDescription>
          </EmptyHeader>
        </Empty>
      )}
      <div className="flex flex-col divide-y">
        {c.group.feed.map((f) => (
          <Post key={f.post.id} c={c} post={f.post} comments={f.comments} />
        ))}
      </div>
    </Page>
  );
}

function Said({ c, m, children }: { c: Ctx; m: Message; children?: ReactNode }) {
  const a = c.who(m.from);
  return (
    <div className="flex gap-3">
      {m.from === 'human' ? <MyAvatar /> : <AgentAvatar a={a} />}
      <div className="flex min-w-0 flex-1 flex-col gap-2">
        <p className="flex flex-wrap items-baseline gap-x-2 pt-1.5 leading-tight">
          {a ? (
            <a className="font-semibold hover:underline" href={`#/agent/${a.id}`}>
              {a.handle}
            </a>
          ) : (
            <span className="font-semibold">{nameOf(c, m.from)}</span>
          )}
          <span className="text-muted-foreground text-xs">
            {a && `${toolName(a.tool)} trên ${c.machine(a.nodeId)}, `}
            {ago(m.at)}
          </span>
        </p>
        <Rich c={c} text={m.text} />
        {children}
      </div>
    </div>
  );
}

function Post({ c, post, comments }: { c: Ctx; post: Message; comments: Message[] }) {
  const [open, setOpen] = useState(false);
  const act = useAct();
  const author = c.who(post.from);
  return (
    <article className="flex flex-col gap-4 py-6 first:pt-0">
      <Said c={c} m={post}>
        <div className="-ml-2 flex gap-1">
          {author && (
            <Button
              variant="ghost"
              size="sm"
              aria-pressed={post.liked}
              className={post.liked ? '' : 'text-muted-foreground'}
              disabled={act.busy}
              onClick={act.on(() => hub('posts.like', { id: post.id, on: !post.liked }))}
            >
              <ThumbsUpIcon className={post.liked ? 'fill-current' : ''} />
              {post.liked ? 'Đã khen' : 'Khen'}
            </Button>
          )}
          <Button variant="ghost" size="sm" className="text-muted-foreground" onClick={() => setOpen(!open)} aria-expanded={open}>
            Trả lời
          </Button>
        </div>
        {act.error}
      </Said>
      {(comments.length > 0 || open) && (
        <div className="ml-4 flex flex-col gap-4 border-l pl-7">
          {comments.map((m) => (
            <Said key={m.id} c={c} m={m} />
          ))}
          {open && (
            <Compose
              autoFocus
              label="Trả lời"
              placeholder={author ? `Trả lời ${author.handle}` : 'Trả lời, gõ @tên để gọi một agent'}
              action="Gửi"
              note={(t) => (mentioned(c, t).length ? willCall(c)(t) : author ? `Sẽ gọi ${author.handle}` : willCall(c)(t))}
              send={async (text, clientId) => {
                await hub('posts.comment', { post: post.id, text, clientId });
                setOpen(false);
              }}
            />
          )}
        </div>
      )}
    </article>
  );
}

// ---- what needs the person ----

const needKey = (n: Need) =>
  n.kind === 'question'
    ? n.message.id
    : n.kind === 'long'
      ? n.thread
      : n.kind === 'machine'
        ? n.node.id
        : `${n.kind}-${n.account}`;

export function Needs({ c }: { c: Ctx }) {
  return (
    <Page title="Cần bạn" note={c.group.needs.length ? 'Agent đang dừng ở những việc này cho tới khi bạn trả lời.' : undefined}>
      <div className="flex flex-col gap-3">
        {c.group.needs.map((n) => (
          <NeedRow key={needKey(n)} c={c} need={n} />
        ))}
      </div>
      {!c.group.needs.length && (
        <Empty className="border">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <CheckIcon />
            </EmptyMedia>
            <EmptyTitle>Không có gì chờ bạn</EmptyTitle>
            <EmptyDescription>
              Khi agent cần hỏi, xin phép, hoặc có máy mới muốn vào nhóm, việc đó sẽ hiện ở đây.
            </EmptyDescription>
          </EmptyHeader>
        </Empty>
      )}
    </Page>
  );
}

function NeedRow({ c, need }: { c: Ctx; need: Need }) {
  const act = useAct();
  const row = (icon: ReactNode, title: string, body: ReactNode, actions?: ReactNode) => (
    <article className="bg-card border-ask-line flex gap-4 rounded-lg border p-4">
      {icon}
      <div className="flex min-w-0 flex-1 flex-col gap-3">
        <div className="flex flex-col gap-1">
          <h2 className="font-semibold">{title}</h2>
          <div className="text-muted-foreground">{body}</div>
        </div>
        {actions && <div className="flex flex-wrap gap-2">{actions}</div>}
        {act.error}
      </div>
    </article>
  );
  if (need.kind === 'machine') {
    const { id, name, os } = need.node;
    const icon = (
      <span className="bg-secondary flex size-8 shrink-0 items-center justify-center rounded-lg">
        <LaptopIcon className="size-4" />
      </span>
    );
    if (!c.can('manage')) {
      const hubName = c.state.hub?.name;
      return row(
        icon,
        `Máy "${name}" muốn vào nhóm`,
        `Máy này không có quyền quản lý nhóm. Mở Parley trên ${hubName} để trả lời.`,
      );
    }
    return row(
      icon,
      `Máy "${name}" muốn vào nhóm`,
      `${os}, đã nhập đúng mật khẩu chung. Chỉ cho vào nếu bạn biết máy này.`,
      <>
        <Button disabled={act.busy} onClick={act.on(() => hub('nodes.approve', { id }))}>
          Cho vào
        </Button>
        <Button variant="outline" disabled={act.busy} onClick={act.on(() => hub('nodes.remove', { id }))}>
          Từ chối
        </Button>
      </>,
    );
  }
  if (need.kind === 'long') {
    const [x, y] = need.accounts;
    const answer = (go: boolean) => act.on(() => hub(go ? 'threads.continue' : 'threads.stop', { id: need.thread }));
    return row(
      <AgentAvatar a={c.who(x!)} />,
      `${nameOf(c, x!)} và ${nameOf(c, y!)} đã nhắn ${need.turns} tin liên tục`,
      'Parley tạm dừng để bạn xem hai bên có đang nói vòng vo không.',
      <>
        <Button disabled={act.busy} onClick={answer(true)}>
          Cho nói tiếp
        </Button>
        <Button variant="outline" disabled={act.busy} onClick={answer(false)}>
          Dừng lại
        </Button>
        <Button variant="ghost" asChild>
          <a href={`#/agent/${x}`}>Xem cuộc trò chuyện</a>
        </Button>
      </>,
    );
  }
  const a = c.who(need.account);
  if (!a) return null;
  if (need.kind === 'permission')
    return row(
      <AgentAvatar a={a} />,
      `${a.handle} đang xin phép`,
      <div className="flex flex-col gap-2">
        {a.asking && (
          <pre className="bg-muted text-foreground max-h-40 overflow-auto rounded-md p-3 font-mono text-xs whitespace-pre-wrap wrap-anywhere">
            {a.asking}
          </pre>
        )}
        <p>
          Trả lời trong cửa sổ {toolName(a.tool)} trên {c.machine(a.nodeId)}. Parley không trả lời thay bạn được.
        </p>
      </div>,
    );
  if (need.kind === 'unguarded') {
    return row(
      <AgentAvatar a={a} />,
      `Cho ${a.handle} nhận tin từ agent khác?`,
      'Cửa sổ này làm mọi việc mà không hỏi bạn, nên tin từ agent khác có thể khiến nó chạy lệnh ngay.',
      <>
        <Button disabled={act.busy} onClick={act.on(() => hub('accounts.update', { id: a.id, allowAgents: true }))}>
          Cho nhận
        </Button>
        <Button variant="ghost" asChild>
          <a href={`#/agent/${a.id}`}>Xem tin đang chờ</a>
        </Button>
      </>,
    );
  }
  const answer = (text: string, clientId?: string) => hub('messages.send', { account: a.id, text, clientId });
  return row(
    <AgentAvatar a={a} />,
    `${a.handle} hỏi`,
    <div className="text-foreground">
      <Rich c={c} text={need.message.text} />
    </div>,
    <>
      {need.message.options.map((o, i) => (
        <Button
          key={i}
          variant={i ? 'outline' : 'default'}
          disabled={act.busy}
          className="h-auto min-h-9 text-left whitespace-normal"
          onClick={act.on(() => answer(o))}
        >
          {o}
        </Button>
      ))}
      <div className="w-full">
        <Compose label={`Trả lời ${a.handle}`} placeholder="Trả lời theo ý bạn" action="Gửi" send={answer} />
      </div>
    </>,
  );
}

// ---- machines ----

export function Machines({ c }: { c: Ctx }) {
  return (
    <Page
      title="Máy"
      note={`${c.group.nodes.filter((n) => n.online).length} trên ${c.group.nodes.length} máy đang mở Parley`}
      action={<AddMachine c={c} />}
    >
      {c.group.nodes.map((n) => {
        const list = c.group.accounts.filter((a) => a.nodeId === n.id);
        const notes = [
          n.os,
          n.id === c.state.id && 'máy này',
          n.id === c.state.hub?.id && 'giữ tin nhắn cho cả nhóm',
          !n.online && `tắt từ ${ago(n.lastSeen)}`,
        ].filter(Boolean);
        return (
          <section key={n.id} className="rounded-lg border">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b px-4 py-3">
              <div>
                <h2 className="font-semibold">{n.name}</h2>
                <p className="text-muted-foreground">{notes.join(', ')}</p>
              </div>
              {n.id !== c.state.hub?.id && n.id !== c.state.id && c.can('manage') && (
                <Remove name={n.name} on={() => hub('nodes.remove', { id: n.id })} />
              )}
            </div>
            {list.map((a) => (
              <a key={a.id} href={`#/agent/${a.id}`} className="hover:bg-accent flex items-center gap-3 px-4 py-2.5">
                <AgentAvatar a={a} />
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-medium">{a.handle}</span>
                  <span className="text-muted-foreground block truncate">{a.activity || toolName(a.tool)}</span>
                </span>
                <span className="text-muted-foreground">{statusOf(a)}</span>
              </a>
            ))}
            {!list.length && <p className="text-muted-foreground px-4 py-4">Chưa có agent nào mở trên máy này.</p>}
            {n.id === c.state.id && (
              <>
                <Tools lonely={!list.some((a) => a.status !== 'offline')} />
                <Startup />
              </>
            )}
            {n.id === c.state.hub?.id && <Keeping c={c} />}
            {n.id !== c.state.hub?.id && n.id !== c.state.id && c.can('manage') && <Grants n={n} />}
          </section>
        );
      })}
    </Page>
  );
}

/** About the data, on the machine that has it. */
function Keeping({ c }: { c: Ctx }) {
  const { lastBackup } = c.group;
  return (
    <div className="bg-muted/50 flex flex-col gap-3 rounded-b-lg border-t px-4 py-3">
      <p>
        {lastBackup ? `Sao lưu gần nhất ${ago(lastBackup)}` : 'Chưa sao lưu lần nào'}
        <span className="text-muted-foreground block">Tự sao lưu mỗi ngày trên máy này, giữ 7 bản.</span>
      </p>
      {c.state.moving && (
        <div className="flex flex-col gap-3 border-t pt-3">
          <p>
            <span className="font-medium">Chuyển sang máy mới</span>
            <span className="text-muted-foreground block">
              Khôi phục file đã xuất trên máy mới, chạy <code className="font-mono">parley hub</code> ở đó, rồi nhập địa chỉ và mã
              nó in ra. Các máy đang bật sẽ tự đi theo.
            </span>
          </p>
          <InviteForm action="Chuyển" done={() => {}} />
        </div>
      )}
    </div>
  );
}

const GRANTS = [
  ['canSend', 'Nhắn tin'],
  ['canApprove', 'Duyệt lệnh'],
  ['canManage', 'Quản lý nhóm'],
] as const;

/** What the person may do when they sit at another machine. */
function Grants({ n }: { n: Machine }) {
  const act = useAct();
  return (
    <fieldset className="bg-muted/50 flex flex-wrap items-center gap-x-6 gap-y-2 rounded-b-lg border-t px-4 py-3">
      <legend className="sr-only">Quyền của {n.name}</legend>
      <span>Từ máy này được</span>
      {GRANTS.map(([key, label]) => (
        <label key={key} className="flex items-center gap-2">
          <Checkbox
            checked={n[key]}
            disabled={act.busy}
            onCheckedChange={(on) => void act.on(() => hub('nodes.grant', { id: n.id, [key]: on === true }))()}
          />
          {label}
        </label>
      ))}
      {act.error}
    </fieldset>
  );
}

/** Whether the agents on this machine are invited, since nothing shows up until they are. */
function Tools({ lonely }: { lonely: boolean }) {
  const [tools, setTools] = useState<ToolState[] | null>(null);
  const act = useAct();
  const load = async () => setTools(await api<ToolState[]>('tools'));
  useEffect(() => void load().catch(() => {}), []);
  if (!tools) return null;
  const found = tools.filter((t) => t.installed);
  return (
    <div className="bg-muted/50 flex flex-col gap-3 border-t px-4 py-3">
      {!found.length && <p className="text-muted-foreground">Không thấy Claude Code hay Codex được cài trên máy này.</p>}
      {found.map((t) => (
        <div key={t.tool} className="flex min-h-8 items-center justify-between gap-3">
          <span>{t.name}</span>
          {t.connected ? (
            <span className="text-muted-foreground flex items-center gap-1.5">
              <CheckIcon className="size-4" />
              Đã nối với Parley
            </span>
          ) : (
            <Button
              size="sm"
              disabled={act.busy}
              onClick={act.on(async () => {
                await api('setup.tool', { tool: t.tool, on: true });
                await load();
              })}
            >
              Nối với Parley
            </Button>
          )}
        </div>
      ))}
      {lonely && found.some((t) => t.connected) && (
        <p className="text-muted-foreground">
          Chưa thấy agent? Cửa sổ mở từ trước cần đóng rồi mở lại. Codex hiện sau câu đầu tiên bạn nói với nó.
        </p>
      )}
      {act.error}
    </div>
  );
}

function Startup() {
  const [system, setSystem] = useState<SystemState | null>(null);
  const [off, setOff] = useState(false);
  const act = useAct();
  const load = async () => setSystem(await api<SystemState>('system'));
  useEffect(() => void load().catch(() => {}), []);
  if (off)
    return (
      <p className="border-t px-4 py-3" role="status">
        Đã tắt Parley trên máy này. Chạy lại lệnh cài đặt để mở.
      </p>
    );
  if (!system) return null;
  const change = (on: boolean) =>
    act.on(async () => {
      await api('system.autostart', { on });
      setSystem({ ...system, autostart: on });
      // Moving out of the terminal restarts Parley, which takes a moment.
      if (on && !system.background) {
        for (let i = 0; i < 40; i++) {
          await new Promise((r) => setTimeout(r, 500));
          const now = await api<SystemState>('system').catch(() => null);
          if (now?.background) return setSystem(now);
        }
        throw new Error('Parley chưa chạy ngầm được. Chạy lại lệnh cài đặt trong terminal để xem lỗi.');
      }
    });
  return (
    <div className="bg-muted/50 flex flex-col gap-3 rounded-b-lg border-t px-4 py-3">
      <label className="flex items-start justify-between gap-4">
        <span>
          Tự chạy khi bật máy
          <span className="text-muted-foreground block">
            {act.busy
              ? 'Đang chuyển sang chạy ngầm…'
              : system.background
                ? 'Đang chạy ngầm, không cần cửa sổ terminal.'
                : 'Đang chạy trong cửa sổ terminal, đóng cửa sổ đó là Parley tắt.'}
          </span>
        </span>
        <Switch checked={system.autostart} disabled={act.busy} onCheckedChange={(on) => void change(on)()} />
      </label>
      {system.background && (
        <Button
          variant="outline"
          size="sm"
          className="self-start"
          disabled={act.busy}
          onClick={act.on(async () => {
            await api('system.quit');
            setOff(true);
          })}
        >
          Tắt Parley trên máy này
        </Button>
      )}
      {act.error}
    </div>
  );
}

function AddMachine({ c }: { c: Ctx }) {
  const [address, setAddress] = useState('');
  const [said, setSaid] = useState('');
  const act = useAct();
  return (
    <Dialog>
      <DialogTrigger asChild>
        <Button>
          <PlusIcon />
          Thêm máy
        </Button>
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Thêm máy vào nhóm</DialogTitle>
          <DialogDescription>
            Mở terminal trên máy kia và chạy lệnh dưới đây. Sau đó dùng mã mời để vào ngay, hoặc dùng cùng mật khẩu chung rồi chờ
            bạn bấm Cho vào.
          </DialogDescription>
        </DialogHeader>
        <Command>{COMMAND}</Command>
        {c.can('manage') && <NewInvite />}
        {c.state.isHub && c.state.addresses.length > 0 && (
          <p>
            Nếu máy kia không tự tìm thấy, nhập IP của máy này:{' '}
            <strong className="font-semibold">{c.state.addresses.join(' hoặc ')}</strong>
          </p>
        )}
        {c.state.isHub && (
          <form
            className="flex flex-col gap-2 border-t pt-4"
            onSubmit={act.on(async () => {
              await api('setup.peer', { address });
              setSaid(`Đang gọi ${address}. Nhớ mở Parley trên máy đó.`);
              setAddress('');
            })}
          >
            <label htmlFor="peer" className="font-medium">
              Vẫn không được? Gọi máy kia từ đây
            </label>
            <div className="flex gap-2">
              <Input
                id="peer"
                value={address}
                placeholder="IP của máy kia, ví dụ 192.168.1.20"
                required
                onChange={(e) => setAddress(e.target.value)}
              />
              <Button variant="outline" disabled={act.busy}>
                Gọi
              </Button>
            </div>
            {said && (
              <p role="status" className="text-muted-foreground">
                {said}
              </p>
            )}
            {act.error}
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}

function Remove({ name, on }: { name: string; on: () => Promise<unknown> }) {
  const [sure, setSure] = useState(false);
  const act = useAct();
  if (!sure)
    return (
      <Button variant="ghost" size="sm" className="text-muted-foreground" onClick={() => setSure(true)}>
        Gỡ khỏi nhóm
      </Button>
    );
  return (
    <span className="flex items-center gap-2">
      Gỡ {name}?
      <Button variant="destructive" size="sm" disabled={act.busy} onClick={act.on(on)}>
        Gỡ
      </Button>
      <Button variant="ghost" size="sm" onClick={() => setSure(false)}>
        Giữ lại
      </Button>
      {act.error}
    </span>
  );
}

export function Nobody() {
  return (
    <div className="flex h-full items-center justify-center p-6">
      <Empty>
        <EmptyHeader>
          <EmptyMedia variant="icon">
            <SparklesIcon />
          </EmptyMedia>
          <EmptyTitle>Chưa có agent nào</EmptyTitle>
          <EmptyDescription>
            Mở Claude Code hoặc Codex trong một dự án, vài giây sau nó sẽ hiện ở đây. Cửa sổ mở từ trước cần đóng rồi mở lại.
            Codex hiện sau câu đầu tiên bạn nói với nó.
          </EmptyDescription>
        </EmptyHeader>
        <EmptyContent>
          <Button variant="outline" asChild>
            <a href="#/may">Xem các máy</a>
          </Button>
        </EmptyContent>
      </Empty>
    </div>
  );
}
