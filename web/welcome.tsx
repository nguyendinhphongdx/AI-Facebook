import { LaptopIcon, LoaderIcon, ServerIcon } from 'lucide-react';
import { type ReactNode, useEffect, useState } from 'react';
import { api, type State, type ToolState } from './api.ts';
import { COMMAND, Command, InviteForm } from './invite.tsx';
import { useAct } from './lib.tsx';
import { Button } from './ui/button.tsx';
import { Checkbox } from './ui/checkbox.tsx';
import { cn } from './ui/cn.ts';
import { Input } from './ui/input.tsx';

function Step({ n, title, note, children }: { n: number; title: string; note: ReactNode; children?: ReactNode }) {
  return (
    <div className="bg-sidebar flex min-h-full justify-center px-4 py-10 md:items-center">
      <main className="bg-background flex w-full max-w-lg flex-col gap-6 self-start rounded-xl border p-6 shadow-sm md:self-center md:p-8">
        <div className="text-muted-foreground flex items-center justify-between">
          <span className="text-foreground font-semibold">Parley</span>
          <span>Bước {n} trên 3</span>
        </div>
        <div className="flex flex-col gap-2">
          <h1 className="text-xl font-semibold tracking-tight text-balance">{title}</h1>
          <p className="text-muted-foreground leading-relaxed">{note}</p>
        </div>
        {children}
      </main>
    </div>
  );
}

/** States in which only the person can go on. */
export const isStuck = (join: State['join']) => ['waiting', 'refused', 'wrongPassword', 'noPassword'].includes(join);

export function Welcome({ state, again, done }: { state: State; again: boolean; done: () => void }) {
  const [invited, setInvited] = useState(false);
  if (invited) return <Invited state={state} back={() => setInvited(false)} done={done} />;
  const haveCode = (
    <Button type="button" variant="link" className="h-auto self-start p-0" onClick={() => setInvited(true)}>
      Tôi có mã mời
    </Button>
  );
  if (!state.isSetUp || (state.join === 'wrongPassword' && !again)) return <Password state={state}>{haveCode}</Password>;
  if (!state.hub || state.join === 'refused' || state.join === 'noPassword' || again) {
    return (
      <ChooseHub state={state} chosen={done}>
        {haveCode}
      </ChooseHub>
    );
  }
  if (state.join === 'waiting') {
    return (
      <Step
        n={2}
        title="Chờ được cho vào nhóm"
        note={
          <>
            Mở Parley trên <strong className="text-foreground font-semibold">{state.hub.name}</strong>, vào mục Cần bạn và bấm Cho
            vào. Trang này sẽ tự chuyển tiếp.
          </>
        }
      >
        <p className="text-muted-foreground flex items-center gap-2" role="status">
          <LoaderIcon className="size-4 motion-safe:animate-spin" />
          Đang chờ
        </p>
      </Step>
    );
  }
  return <Invite done={done} />;
}

function Invited({ state, back, done }: { state: State; back: () => void; done: () => void }) {
  const [name, setName] = useState(state.name);
  return (
    <Step
      n={2}
      title="Vào nhóm bằng mã mời"
      note={
        <>
          Lấy mã ở một máy đã trong nhóm: vào Máy, bấm Thêm máy. Trên server giữ tin nhắn, chạy{' '}
          <code className="font-mono">parley hub invite</code>.
        </>
      }
    >
      <div className="flex flex-col gap-2">
        <label htmlFor="invited-name" className="font-medium">
          Tên máy này
        </label>
        <Input id="invited-name" value={name} required onChange={(e) => setName(e.target.value)} />
      </div>
      <InviteForm
        name={name}
        action="Vào nhóm"
        done={() => {
          back();
          done();
        }}
      />
      <Button variant="ghost" className="-ml-3 self-start" onClick={back}>
        Quay lại
      </Button>
    </Step>
  );
}

function Password({ state, children }: { state: State; children: ReactNode }) {
  const wrong = state.join === 'wrongPassword';
  const [name, setName] = useState(state.name);
  const [password, setPassword] = useState('');
  const [peek, setPeek] = useState(false);
  const act = useAct();
  return (
    <Step
      n={1}
      title={wrong ? 'Mật khẩu chung chưa đúng' : 'Nối các máy của bạn'}
      note={
        wrong
          ? `${state.hub?.name} dùng mật khẩu khác. Nhập lại đúng mật khẩu chung của nhóm đó.`
          : 'Đặt một mật khẩu chung. Máy nào dùng cùng mật khẩu sẽ tìm thấy nhau, và agent trên các máy đó nhắn được cho nhau.'
      }
    >
      <form className="flex flex-col gap-5" onSubmit={act.on(() => api('setup.group', { name, password }))}>
        <div className="flex flex-col gap-2">
          <label htmlFor="name" className="font-medium">
            Tên máy này
          </label>
          <Input id="name" value={name} required onChange={(e) => setName(e.target.value)} />
        </div>
        <div className="flex flex-col gap-2">
          <label htmlFor="password" className="font-medium">
            Mật khẩu chung
          </label>
          <div className="flex gap-2">
            <Input
              id="password"
              type={peek ? 'text' : 'password'}
              value={password}
              minLength={10}
              required
              autoComplete="off"
              onChange={(e) => setPassword(e.target.value)}
            />
            <Button type="button" variant="outline" onClick={() => setPeek(!peek)}>
              {peek ? 'Ẩn' : 'Hiện'}
            </Button>
          </div>
          <p className="text-muted-foreground">Ít nhất 10 ký tự. Dùng đúng mật khẩu này trên mọi máy.</p>
        </div>
        {act.error}
        <Button className="self-start" disabled={act.busy}>
          Tiếp tục
        </Button>
      </form>
      {children}
    </Step>
  );
}

function ChooseHub({ state, chosen, children }: { state: State; chosen: () => void; children: ReactNode }) {
  const hubs = state.peers.filter((p) => p.isHub);
  const others = state.peers.filter((p) => !p.isHub);
  const [choice, setChoice] = useState<string | null>(null);
  const [address, setAddress] = useState('');
  const act = useAct();
  // Joining a group that exists is what a second machine nearly always wants.
  const picked = choice ?? hubs[0]?.id ?? 'self';
  const option = (id: string, name: string, line: string, Icon = id === 'server' ? ServerIcon : LaptopIcon) => (
    <label
      key={id}
      className={cn(
        'flex cursor-pointer items-center gap-3 rounded-lg border p-3',
        picked === id && 'border-primary ring-primary ring-1',
      )}
    >
      <Icon className="text-muted-foreground size-5 shrink-0" aria-hidden="true" />
      <span className="min-w-0 flex-1">
        <span className="block font-medium">{name}</span>
        <span className="text-muted-foreground">{line}</span>
      </span>
      <input type="radio" name="hub" className="accent-primary size-4" checked={picked === id} onChange={() => setChoice(id)} />
    </label>
  );
  return (
    <Step
      n={2}
      title="Chọn máy giữ tin nhắn"
      note={
        state.join === 'refused'
          ? 'Máy kia đã từ chối. Bạn có thể xin lại hoặc chọn máy khác.'
          : state.join === 'noPassword'
            ? `${state.hub?.name} không nhận mật khẩu, hoặc đã có quá nhiều lần nhập sai. Hãy vào bằng mã mời.`
            : 'Chỉ một máy trong nhóm giữ tin nhắn. Nên chọn máy hay bật nhất: khi nó tắt, các agent chưa nhắn được cho nhau.'
      }
    >
      <fieldset className="flex flex-col gap-2">
        <legend className="sr-only">Máy giữ tin nhắn</legend>
        {hubs.map((p) => option(p.id, p.name, `${p.os}, đang giữ tin nhắn cho nhóm`))}
        {option('self', state.name, hubs.length ? 'Máy này, tạo nhóm riêng' : 'Máy này')}
        {option('server', 'Một server luôn bật', 'Chạy Parley trên server trước, rồi nhập địa chỉ và mã mời.')}
      </fieldset>
      {picked === 'server' ? (
        <div className="flex flex-col gap-4 border-t pt-5">
          <p>Chạy trên server, lệnh này in ra mã mời:</p>
          <Command>{`${COMMAND} hub`}</Command>
          <InviteForm action="Nối với server" done={chosen} />
        </div>
      ) : (
        <>
          {act.error}
          <Button
            className="self-start"
            disabled={act.busy}
            onClick={act.on(async () => {
              await api('setup.hub', picked === 'self' ? { self: true } : { id: picked });
              chosen();
            })}
          >
            {picked === 'self' ? 'Dùng máy này' : `Vào nhóm của ${hubs.find((p) => p.id === picked)?.name ?? 'máy đã chọn'}`}
          </Button>
        </>
      )}
      <form
        className="flex flex-col gap-2 border-t pt-5"
        onSubmit={act.on(async () => {
          await api('setup.hub', { address });
          chosen();
        })}
      >
        <label htmlFor="hub-ip" className="font-medium">
          Đã có nhóm mà không thấy?
        </label>
        <p className="text-muted-foreground">
          {others.length ? `Đang thấy ${others.map((p) => p.name).join(', ')}, nhưng máy đó chưa giữ tin nhắn. ` : ''}Nhập IP của
          máy đang giữ tin nhắn.
        </p>
        <div className="flex gap-2">
          <Input id="hub-ip" value={address} placeholder="192.168.1.10" required onChange={(e) => setAddress(e.target.value)} />
          <Button variant="outline" disabled={act.busy}>
            Kết nối
          </Button>
        </div>
      </form>
      {children}
    </Step>
  );
}

function Invite({ done }: { done: () => void }) {
  const [tools, setTools] = useState<ToolState[] | null>(null);
  const [on, setOn] = useState<Record<string, boolean>>({});
  const act = useAct();
  useEffect(() => void act.on(async () => setTools(await api<ToolState[]>('tools')))(), []);
  const found = tools?.filter((t) => t.installed) ?? [];
  return (
    <Step
      n={3}
      title="Nối agent trên máy này"
      note={
        !tools
          ? 'Đang tìm Claude Code và Codex…'
          : found.length
            ? 'Sau khi nối, tin nhắn đến thẳng cửa sổ bạn đang mở. Gỡ ra lúc nào cũng được.'
            : 'Chưa thấy Claude Code hay Codex trên máy này. Bạn vẫn theo dõi được các máy khác.'
      }
    >
      {found.length > 0 && (
        <div className="flex flex-col divide-y rounded-lg border">
          {found.map((t) => (
            <div key={t.tool} className="flex flex-col gap-2 p-4">
              <label className="flex items-center gap-3 font-medium">
                <Checkbox checked={on[t.tool] ?? true} onCheckedChange={(v) => setOn({ ...on, [t.tool]: v === true })} />
                {t.name}
              </label>
              <details className="text-muted-foreground pl-7">
                <summary className="cursor-pointer">Parley sẽ sửa gì?</summary>
                <ul className="mt-2 flex list-disc flex-col gap-1 pl-4 wrap-anywhere">
                  {t.changes.map((x) => (
                    <li key={x}>{x}</li>
                  ))}
                </ul>
              </details>
            </div>
          ))}
        </div>
      )}
      {act.error}
      <div className="flex gap-2">
        <Button
          disabled={act.busy}
          onClick={act.on(async () => {
            for (const t of found) if (on[t.tool] ?? true) await api('setup.tool', { tool: t.tool, on: true });
            done();
          })}
        >
          {found.length ? 'Nối và mở Parley' : 'Mở Parley'}
        </Button>
        {found.length > 0 && (
          <Button variant="ghost" onClick={done}>
            Để sau
          </Button>
        )}
      </div>
    </Step>
  );
}
