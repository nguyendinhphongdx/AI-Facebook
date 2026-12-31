import { useEffect, useState } from 'preact/hooks';
import { api, type State, type Tool, type ToolState } from './api.ts';
import { Face, Laptop } from './face.tsx';
import { Button, useAct } from './ui.tsx';

function Frame({ color, art, children }: { color: string; art: preact.ComponentChildren; children: preact.ComponentChildren }) {
  return <div class="welcome"><div class="art" style={{ background: color }}>{art}</div><main>{children}</main></div>;
}

export function Welcome({ state, again, done }: { state: State; again: boolean; done: () => void }) {
  if (!state.hasPassword) return <Password state={state} />;
  if (!state.hub || state.join === 'refused' || again) return <ChooseHub state={state} chosen={done} />;
  if (state.join === 'waiting') return <Waiting state={state} />;
  return <Invite done={done} />;
}

function Password({ state }: { state: State }) {
  const [name, setName] = useState(state.name);
  const [password, setPassword] = useState('');
  const [peek, setPeek] = useState(false);
  const act = useAct();
  return (
    <Frame color="#ffb3c4" art={<><Face tool="codex" status="idle" size={150} /><Face tool="claude" status="idle" size={210} /></>}>
      <div><h1>Cho các agent của bạn làm quen với nhau</h1><p>Đặt một mật khẩu chung. Máy nào dùng cùng mật khẩu sẽ tự tìm thấy nhau.</p></div>
      <form onSubmit={act.on(() => api('setup.group', { name, password }))}>
        <label>Tên máy này<input class="field" value={name} onInput={(e) => setName(e.currentTarget.value)} required /></label>
        <label for="password">Mật khẩu chung</label>
        <div class="peek">
          <input id="password" class="field" type={(peek ? 'text' : 'password') as 'password'} value={password} minLength={10} required autocomplete="off" onInput={(e) => setPassword(e.currentTarget.value)} />
          <button type="button" onClick={() => setPeek(!peek)}>{peek ? 'Ẩn' : 'Hiện'}</button>
        </div>
        <small>Ít nhất 10 ký tự. Dùng đúng mật khẩu này trên mọi máy.</small>
        {act.error}
        <Button big main disabled={act.busy}>Tiếp tục</Button>
      </form>
    </Frame>
  );
}

function ChooseHub({ state, chosen }: { state: State; chosen: () => void }) {
  const hubs = state.peers.filter((p) => p.isHub);
  const others = state.peers.filter((p) => !p.isHub);
  const [choice, setChoice] = useState<string | null>(null);
  const [address, setAddress] = useState('');
  const act = useAct();
  // Joining a group that exists is what a second machine nearly always wants.
  const picked = choice ?? hubs[0]?.id ?? 'self';
  const card = (id: string, name: string, line: string) => (
    <button key={id} type="button" class="pick" aria-pressed={picked === id} onClick={() => setChoice(id)}>
      <Laptop size={68} /><span><strong>{name}</strong><small>{line}</small></span>{picked === id && <b>Đã chọn</b>}
    </button>
  );
  return (
    <Frame color="#8fd8cb" art={<Laptop size={320}><Face tool="codex" status="idle" size={84} /><Face tool="claude" status="idle" size={84} /></Laptop>}>
      <div>
        <h1>Máy nào giữ tin nhắn?</h1>
        <p>{state.join === 'refused' ? 'Máy kia đã từ chối. Bạn có thể xin lại, hoặc chọn máy khác.' : 'Chọn máy bạn hay để bật nhất. Nếu máy đó tắt, mọi người tạm thời chưa nhắn được cho nhau.'}</p>
      </div>
      <div class="picks">
        {hubs.map((p) => card(p.id, p.name, `${p.os}, đang giữ tin nhắn`))}
        {card('self', state.name, 'Máy này')}
      </div>
      {!hubs.length && <small>{others.length ? `Đang thấy ${others.map((p) => p.name).join(', ')}, nhưng máy đó chưa được chọn làm máy giữ tin nhắn.` : 'Chưa thấy máy nào khác đang giữ tin nhắn. Nếu đã có, hãy nhập IP của nó.'}</small>}
      {act.error}
      <div class="row"><Button big main disabled={act.busy} onClick={act.on(async () => { await api('setup.hub', picked === 'self' ? { self: true } : { id: picked }); chosen(); })}>Chọn máy này</Button></div>
      <form class="row" onSubmit={act.on(async () => { await api('setup.hub', { address }); chosen(); })}>
        <label class="grow">Hoặc nhập IP của máy giữ tin nhắn<input class="field" value={address} placeholder="192.168.1.10" onInput={(e) => setAddress(e.currentTarget.value)} required /></label>
        <Button big>Kết nối</Button>
      </form>
    </Frame>
  );
}

function Waiting({ state }: { state: State }) {
  return (
    <Frame color="#ffe59a" art={<Face tool="claude" status="ask" size={220} />}>
      <div><h1>Đang xin vào nhóm</h1><p>Mở Parley trên <b>{state.hub?.name}</b>, vào mục <b>Cần bạn</b> và bấm <b>Cho vào</b>. Trang này sẽ tự chuyển tiếp.</p></div>
    </Frame>
  );
}

function Invite({ done }: { done: () => void }) {
  const [tools, setTools] = useState<ToolState[] | null>(null);
  const [on, setOn] = useState<Record<Tool, boolean>>({ claude: true, codex: true });
  const act = useAct();
  const load = act.on(async () => setTools(await api<ToolState[]>('tools')));
  useEffect(() => void load(), []);
  const found = tools?.filter((t) => t.installed) ?? [];
  return (
    <Frame color="#ffe59a" art={<>{(found.length ? found : [{ tool: 'claude' as Tool }]).map((t) => <Face key={t.tool} tool={t.tool} status={found.length ? 'idle' : 'offline'} size={190} />)}</>}>
      <div>
        <h1>Mời agent trên máy này</h1>
        <p>{!tools ? 'Đang tìm…' : found.length ? 'Khi được mời, họ nhận được tin ngay trong cửa sổ bạn đang mở. Muốn gỡ lúc nào cũng được.' : 'Chưa thấy Claude Code hay Codex trên máy này. Bạn vẫn dùng Parley để theo dõi các máy khác được.'}</p>
      </div>
      <div class="picks">
        {found.map((t) => (
          <div class="tool" key={t.tool}>
            <label><Face tool={t.tool} status="idle" size={56} /><span>{t.name}</span><input type="checkbox" checked={on[t.tool]} onChange={(e) => setOn({ ...on, [t.tool]: e.currentTarget.checked })} /></label>
            <details><summary>Parley sẽ thêm gì?</summary><ul>{t.changes.map((c) => <li key={c}>{c}</li>)}</ul></details>
          </div>
        ))}
      </div>
      {act.error}
      <div class="row">
        <Button big main disabled={act.busy} onClick={act.on(async () => {
          for (const t of found) if (on[t.tool]) await api('setup.tool', { tool: t.tool, on: true });
          done();
        })}>{found.length ? 'Mời vào' : 'Mở Parley'}</Button>
        {found.length > 0 && <button class="plain" onClick={done}>Để sau</button>}
      </div>
    </Frame>
  );
}
