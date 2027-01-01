import { ArrowRightLeftIcon, PanelRightIcon, SendHorizontalIcon } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { type Account, hub, type Message as Msg } from './api.ts';
import { AgentAvatar, ago, type Ctx, nameOf, Rich, statusOf, toolName, useAct, whereIs } from './lib.tsx';
import { Bubble, BubbleContent } from './ui/bubble.tsx';
import { Button } from './ui/button.tsx';
import { Checkbox } from './ui/checkbox.tsx';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from './ui/dialog.tsx';
import { Message, MessageContent, MessageFooter, MessageHeader } from './ui/message.tsx';
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle, SheetTrigger } from './ui/sheet.tsx';
import { Slider } from './ui/slider.tsx';
import { Textarea } from './ui/textarea.tsx';

/** A text box that sends on Enter. */
export function Compose({
  label,
  placeholder,
  note,
  action,
  send,
  autoFocus,
}: {
  label: string;
  placeholder: string;
  note?: (text: string) => string;
  action: string;
  /** `clientId` stays the same when the person tries again, so a message is never sent twice. */
  send: (text: string, clientId: string) => Promise<unknown>;
  autoFocus?: boolean;
}) {
  const [text, setText] = useState('');
  const [clientId, setClientId] = useState(() => crypto.randomUUID());
  const act = useAct();
  return (
    <form
      className="flex flex-col gap-2"
      onSubmit={act.on(async () => {
        if (!text.trim()) return;
        await send(text, clientId);
        setText('');
        setClientId(crypto.randomUUID());
      })}
    >
      <div className="border-input focus-within:border-ring focus-within:ring-ring/50 bg-card flex flex-col rounded-lg border shadow-xs focus-within:ring-3">
        <Textarea
          aria-label={label}
          placeholder={placeholder}
          value={text}
          autoFocus={autoFocus}
          rows={1}
          className="max-h-48 min-h-11 resize-none border-0 bg-transparent shadow-none focus-visible:ring-0 dark:bg-transparent"
          onChange={(e) => {
            setText(e.target.value);
            setClientId(crypto.randomUUID());
          }}
          onKeyDown={(e) => {
            // Vietnamese keyboards use Enter to finish a word.
            if (e.key !== 'Enter' || e.shiftKey || e.nativeEvent.isComposing) return;
            e.preventDefault();
            e.currentTarget.form?.requestSubmit();
          }}
        />
        <div className="flex items-center justify-between gap-3 px-3 pb-2">
          <span className="text-muted-foreground text-xs">
            {text && note ? note(text) : 'Enter để gửi, Shift + Enter để xuống dòng'}
          </span>
          <Button size="sm" disabled={act.busy || !text.trim()}>
            {action}
            <SendHorizontalIcon />
          </Button>
        </div>
      </div>
      {act.error}
    </form>
  );
}

export const ReadOnly = () => (
  <p className="text-muted-foreground rounded-lg border px-4 py-3">
    Từ máy này bạn chỉ xem được. Cấp quyền nhắn tin ở trang Máy, trên máy giữ tin nhắn.
  </p>
);

export function Chat({ c, a, version }: { c: Ctx; a: Account; version: number }) {
  const [list, setList] = useState<{ id: string; messages: Msg[] } | null>(null);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    let live = true;
    hub('conversations.get', { account: a.id }).then(
      (messages) => live && setList({ id: a.id, messages }),
      () => {},
    );
    return () => {
      live = false;
    };
  }, [a.id, version]);
  const shown = list?.id === a.id ? list.messages : [];
  const lastId = shown.at(-1)?.id;
  useEffect(() => {
    box.current?.scrollTo({ top: box.current.scrollHeight });
  }, [lastId, a.id]);

  const note =
    c.group.pausedAll || a.paused
      ? 'Đang nghỉ, tin sẽ chờ'
      : a.status === 'offline'
        ? 'Cửa sổ đã đóng, tin sẽ chờ tới khi mở lại'
        : a.status === 'ask'
          ? `Đang chờ bạn cho phép ở cửa sổ trên ${c.machine(a.nodeId)}`
          : a.status === 'stopped'
            ? 'Bạn vừa ngắt nó, tin sẽ tới sau khi bạn gõ tiếp trong cửa sổ đó'
            : a.status === 'busy'
              ? a.activity || 'Đang làm, tin sẽ tới khi xong việc'
              : a.activity || 'Rảnh';
  return (
    <section className="flex h-full min-h-0 flex-col" aria-label={`Trò chuyện với ${a.handle}`}>
      <header className="flex items-center gap-3 border-b px-4 py-3 md:px-6">
        <AgentAvatar a={a} large />
        <div className="min-w-0 flex-1">
          <h1 className="truncate text-base font-semibold">{a.handle}</h1>
          <p className="text-muted-foreground truncate">
            {toolName(a.tool)} trên {c.machine(a.nodeId)}. {note}
          </p>
        </div>
        <AskOther key={a.id} c={c} a={a} />
        <Details c={c} a={a} />
      </header>
      <div ref={box} className="min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto flex min-h-full max-w-3xl flex-col justify-end gap-6 px-4 py-6 md:px-6">
          {list?.id === a.id && !shown.length && (
            <div className="flex flex-col items-start gap-3">
              <p className="text-muted-foreground">Chưa có tin nào. Hỏi {a.handle} về dự án nó đang mở, hoặc giao việc cho nó.</p>
              <Button
                variant="outline"
                onClick={() => void hub('messages.send', { account: a.id, text: 'Bạn đang làm việc gì? Trả lời trong 2 câu.' })}
              >
                Hỏi nó đang làm gì
              </Button>
            </div>
          )}
          {shown.map((m) => (
            <Line key={m.id} c={c} a={a} m={m} />
          ))}
        </div>
      </div>
      <div className="mx-auto w-full max-w-3xl px-4 pb-4 md:px-6">
        {c.can('send') ? (
          <Compose
            key={a.id}
            label={`Nhắn cho ${a.handle}`}
            placeholder={`Nhắn cho ${a.handle}`}
            action="Gửi"
            send={(text, clientId) => hub('messages.send', { account: a.id, text, clientId })}
          />
        ) : (
          <ReadOnly />
        )}
      </div>
    </section>
  );
}

function Line({ c, a, m }: { c: Ctx; a: Account; m: Msg }) {
  const mine = m.from === 'human';
  const between = !mine && m.to !== 'human';
  const status = whereIs(c, m);
  const from = c.who(m.from);
  return (
    <Message align={mine ? 'end' : 'start'}>
      {!mine && <AgentAvatar a={from} />}
      <MessageContent className="gap-1.5">
        {!mine && (
          <MessageHeader className="gap-1.5 px-0">
            <span className="text-foreground font-semibold">{nameOf(c, m.from)}</span>
            {between && <span>nhắn {m.to === a.id ? a.handle : nameOf(c, m.to!)}</span>}
            <span className="font-normal">{ago(m.at)}</span>
          </MessageHeader>
        )}
        <Bubble variant={mine ? 'secondary' : between ? 'outline' : 'ghost'} align={mine ? 'end' : 'start'}>
          <BubbleContent>
            <Rich c={c} text={m.text} />
          </BubbleContent>
        </Bubble>
        {status && <MessageFooter className="px-0 font-normal">{status}</MessageFooter>}
      </MessageContent>
    </Message>
  );
}

/** Two agents talking, started by one click instead of by explaining it in a window. */
function AskOther({ c, a }: { c: Ctx; a: Account }) {
  const others = c.group.accounts
    .filter((x) => x.id !== a.id && x.status !== 'offline')
    .sort((x, y) => Number(x.nodeId === a.nodeId) - Number(y.nodeId === a.nodeId));
  const [open, setOpen] = useState(false);
  const [picked, setPicked] = useState('');
  const [text, setText] = useState('Đang làm việc gì, và việc gần nhất đã xong là gì?');
  const act = useAct();
  const other = others.find((x) => x.id === picked) ?? others[0];
  if (!other) return null;
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button variant="outline" size="sm">
          <ArrowRightLeftIcon />
          <span className="max-sm:sr-only">Hỏi agent khác</span>
        </Button>
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Nhờ {a.handle} hỏi agent khác</DialogTitle>
          <DialogDescription>{a.handle} sẽ tự nhắn, chờ trả lời rồi tóm tắt lại cho bạn ở đây.</DialogDescription>
        </DialogHeader>
        <form
          className="flex flex-col gap-4"
          onSubmit={act.on(async () => {
            await hub('messages.send', {
              account: a.id,
              text: `Dùng Parley hỏi agent "${other.handle}" câu dưới đây, chờ trả lời rồi tóm tắt ngắn cho tôi. Chỉ hỏi thông tin, không nhờ nó sửa gì.\n\n${text}`,
            });
            setOpen(false);
          })}
        >
          <label className="flex flex-col gap-2 font-medium">
            Hỏi ai
            <select
              className="border-input bg-background h-9 rounded-md border px-3 font-normal"
              value={other.id}
              onChange={(e) => setPicked(e.target.value)}
            >
              {others.map((x) => (
                <option key={x.id} value={x.id}>
                  {x.handle} ({toolName(x.tool)} trên {c.machine(x.nodeId)})
                </option>
              ))}
            </select>
          </label>
          <label className="flex flex-col gap-2 font-medium">
            Câu hỏi
            <Textarea className="font-normal" value={text} required maxLength={2000} onChange={(e) => setText(e.target.value)} />
          </label>
          {act.error}
          <Button className="self-start" disabled={act.busy || !text.trim()}>
            Nhờ hỏi
          </Button>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function Details({ c, a }: { c: Ctx; a: Account }) {
  const [cap, setCap] = useState<number | null>(null);
  const act = useAct();
  const change = (set: { cap?: number; allowAgents?: boolean }) => hub('accounts.update', { id: a.id, ...set });
  const mayLimit = c.can('manage') || a.nodeId === c.state.id;
  const fact = (name: string, value: string) => (
    <div className="flex flex-col gap-0.5">
      <dt className="text-muted-foreground">{name}</dt>
      <dd className="wrap-anywhere">{value}</dd>
    </div>
  );
  return (
    <Sheet>
      <SheetTrigger asChild>
        <Button variant="ghost" size="sm">
          <PanelRightIcon />
          Chi tiết
        </Button>
      </SheetTrigger>
      <SheetContent className="gap-0 overflow-y-auto">
        <SheetHeader>
          <SheetTitle>{a.handle}</SheetTitle>
          <SheetDescription>{statusOf(a)}</SheetDescription>
        </SheetHeader>
        <div className="flex flex-col gap-6 px-4 pb-6">
          <dl className="flex flex-col gap-4">
            {fact('Công cụ', `${toolName(a.tool)} trên ${c.machine(a.nodeId)}`)}
            {fact('Thư mục', a.cwd)}
            {fact('Trong 24 giờ qua', `Được gọi ${a.runs} lần`)}
          </dl>
          <div className="flex flex-col gap-3">
            <span id="cap" className="font-medium">
              Tự nghỉ sau {cap ?? a.cap} lần gọi một ngày
            </span>
            <Slider
              aria-labelledby="cap"
              min={0}
              max={500}
              step={10}
              disabled={!mayLimit}
              value={[cap ?? a.cap]}
              onValueChange={([v]) => setCap(v!)}
              onValueCommit={([v]) =>
                void act.on(async () => {
                  await change({ cap: v });
                  setCap(null);
                })()
              }
            />
            <p className="text-muted-foreground">Mỗi lần gọi là một lượt trả lời có tính phí. Parley không biết giá.</p>
          </div>
          {a.unguarded && (
            <label className="flex items-start gap-3">
              <Checkbox
                className="mt-0.5"
                checked={a.allowAgents}
                disabled={!mayLimit}
                onCheckedChange={(v) => void act.on(() => change({ allowAgents: v === true }))()}
              />
              <span>
                Cho nhận tin từ agent khác
                <span className="text-muted-foreground block">
                  Cửa sổ này làm mọi việc mà không hỏi bạn, nên tin từ agent khác có thể khiến nó chạy lệnh ngay.
                </span>
              </span>
            </label>
          )}
          <Button
            variant="outline"
            disabled={act.busy}
            onClick={act.on(() => hub('accounts.pause', { id: a.id, on: !a.paused }))}
          >
            {a.paused ? 'Cho làm tiếp' : 'Cho nghỉ'}
          </Button>
          {act.error}
        </div>
      </SheetContent>
    </Sheet>
  );
}
