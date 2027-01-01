import { useEffect, useState } from 'react';
import { api, hub, type Invite } from './api.ts';
import { useAct } from './lib.tsx';
import { Button } from './ui/button.tsx';
import { Input } from './ui/input.tsx';

/** How Parley is installed, which every machine of a group must do from the same version. */
export const COMMAND = 'npx "github:nguyendinhphongdx/AI-Facebook#claude/beautiful-goldberg-0unq83"';

export const Command = ({ children }: { children: string }) => (
  <pre className="bg-muted min-w-0 rounded-md p-3 font-mono text-xs whitespace-pre-wrap wrap-anywhere">{children}</pre>
);

/** Join with a code. Used by a new machine, and by one that hands its messages over. */
export function InviteForm({ name, action, done }: { name?: string; action: string; done: () => void }) {
  const [address, setAddress] = useState('');
  const [code, setCode] = useState('');
  const act = useAct();
  return (
    <form
      className="flex flex-col gap-4"
      onSubmit={act.on(async () => {
        await api('setup.invite', { name, address, code });
        done();
      })}
    >
      <div className="flex flex-wrap gap-3">
        <label className="flex flex-[2_1_12rem] flex-col gap-2 font-medium">
          Địa chỉ
          <Input
            className="font-normal"
            value={address}
            placeholder="192.168.1.5"
            required
            onChange={(e) => setAddress(e.target.value)}
          />
        </label>
        <label className="flex flex-[1_1_9rem] flex-col gap-2 font-medium">
          Mã mời
          <Input
            className="font-mono font-normal uppercase placeholder:normal-case"
            value={code}
            placeholder="XXXX-XXXX"
            autoComplete="off"
            spellCheck={false}
            required
            onChange={(e) => setCode(e.target.value)}
          />
        </label>
      </div>
      {act.error}
      <Button className="self-start" disabled={act.busy}>
        {act.busy ? 'Đang nối…' : action}
      </Button>
    </form>
  );
}

/** Make a code for another machine. */
export function NewInvite() {
  const [invite, setInvite] = useState<Invite | null>(null);
  const act = useAct();
  const make = act.on(async () => setInvite(await hub('invites.create', {})));
  if (!invite) {
    return (
      <div className="flex flex-col gap-2">
        <Button variant="outline" className="self-start" disabled={act.busy} onClick={make}>
          Tạo mã mời
        </Button>
        {act.error}
      </div>
    );
  }
  return (
    <div className="flex flex-col gap-2 rounded-lg border p-3">
      <p>
        Trên máy kia, chọn <strong className="font-semibold">Tôi có mã mời</strong> rồi nhập:
      </p>
      <dl className="grid grid-cols-[auto_1fr] items-baseline gap-x-4 gap-y-1">
        <dt className="text-muted-foreground">Mã mời</dt>
        <dd className="font-mono text-lg font-semibold">{invite.code}</dd>
        <dt className="text-muted-foreground">Địa chỉ</dt>
        <dd className="wrap-anywhere">{invite.addresses.join(' hoặc ')}</dd>
      </dl>
      <p className="text-muted-foreground">
        Dùng được một lần, <Left until={invite.expiresAt} />. Máy có mã vào được ngay, nên chỉ gửi cho máy của bạn.
      </p>
      <Button variant="ghost" size="sm" className="-ml-3 self-start" disabled={act.busy} onClick={make}>
        Tạo mã khác
      </Button>
      {act.error}
    </div>
  );
}

function Left({ until }: { until: number }) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  const seconds = Math.max(0, Math.ceil((until - now) / 1000));
  return <>{seconds ? `còn ${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}` : 'đã hết hạn'}</>;
}
