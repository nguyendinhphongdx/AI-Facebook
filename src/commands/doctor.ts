import { accessSync, constants, existsSync } from 'node:fs';
import { createServer } from 'node:net';
import { createAdapters } from '../adapters/registry.ts';
import { Scripts } from '../adapters/scripts.ts';
import type { PageState } from '../local/page.ts';
import { PEER_PORT } from '../node/daemon.ts';
import { ipv4, osName } from '../platform.ts';
import { findRunning } from './running.ts';

interface Finding {
  ok: boolean;
  text: string;
  /** What to do about it. */
  advice?: string;
}

const JOIN_ADVICE: Partial<Record<PageState['join'], string>> = {
  searching: `Mở Parley trên máy đó. Cổng ${PEER_PORT} (TCP) phải mở ở ít nhất một trong hai máy. Qua VPN hay khác lớp mạng thì nhập địa chỉ.`,
  waiting: 'Trên máy giữ tin nhắn, vào Cần bạn và bấm Cho vào.',
  refused: 'Máy đó đã từ chối. Xin lại, hoặc dùng mã mời.',
  version: 'Cập nhật Parley trên cả hai máy.',
  wrongPassword: 'Mật khẩu chung trên hai máy khác nhau. Nhập lại, hoặc dùng mã mời.',
  noPassword: 'Máy đó không nhận mật khẩu. Dùng mã mời.',
  removed: 'Máy đó không còn nhận máy này. Vào lại bằng mã mời.',
};

/** What is wrong and what to do about it, without showing anything secret, so that it can be sent to someone who helps. */
export async function doctor(home: string): Promise<void> {
  const findings = [...system(home), ...(await program(home)), ...(await tools(home))];
  for (const f of findings) console.log(`${f.ok ? '[OK] ' : '[LỖI]'} ${f.text}${f.advice ? `\n       ${f.advice}` : ''}`);
  if (findings.some((f) => !f.ok)) process.exitCode = 1;
}

function system(home: string): Finding[] {
  const addresses = ipv4().map((i) => i.address);
  return [
    { ok: true, text: `${osName()} ${process.arch}, Node ${process.versions.node}` },
    writable(home)
      ? { ok: true, text: `Ghi được vào ${home}` }
      : { ok: false, text: `Không ghi được vào ${home}`, advice: 'Kiểm tra quyền của thư mục này, và ổ đĩa còn chỗ.' },
    addresses.length
      ? { ok: true, text: `Địa chỉ của máy này: ${addresses.join(', ')}` }
      : { ok: false, text: 'Máy này không nối mạng nào', advice: 'Vẫn dùng được một mình, nhưng không nối với máy khác được.' },
  ];
}

async function program(home: string): Promise<Finding[]> {
  const running = await findRunning(home);
  if (!running) {
    const free = await isFree(PEER_PORT);
    return [
      { ok: false, text: 'Parley không chạy', advice: 'Chạy lại lệnh cài đặt để mở.' },
      free
        ? { ok: true, text: `Cổng ${PEER_PORT} còn trống` }
        : {
            ok: false,
            text: `Cổng ${PEER_PORT} đang bị chương trình khác dùng`,
            advice: 'Tắt chương trình đó, hoặc bản Parley khác đang chạy.',
          },
    ];
  }
  const s = await running.local<PageState>('state');
  const findings: Finding[] = [{ ok: true, text: 'Parley đang chạy' }];
  if (!s.hub) return [...findings, { ok: false, text: 'Chưa vào nhóm nào', advice: 'Mở trang Parley và làm theo các bước.' }];
  if (s.isHub)
    findings.push({
      ok: !s.moving,
      text: s.moving ? 'Tin nhắn đang được chuyển đi' : 'Máy này giữ tin nhắn cho cả nhóm',
      advice: s.moving ? 'Vào máy mới bằng mã mời, hoặc hủy: parley hub move --cancel' : undefined,
    });
  else if (s.join === 'connected') findings.push({ ok: true, text: `Đang nối với ${s.hub.name}` });
  else findings.push({ ok: false, text: `Chưa nối được với ${s.hub.name}`, advice: JOIN_ADVICE[s.join] });
  for (const n of s.group?.nodes ?? [])
    if (!n.online) findings.push({ ok: true, text: `${n.name} đang tắt hoặc không nối được` });
  return findings;
}

async function tools(home: string): Promise<Finding[]> {
  const adapters = createAdapters(new Scripts(home), { startTurn: () => {}, endTurn: () => {}, turns: () => [] });
  const states = await Promise.all(adapters.map((a) => a.installer.state()));
  return states.map((t) => ({
    ok: true,
    text: `${t.name}: ${!t.installed ? 'chưa cài' : t.connected ? 'đã nối với Parley' : 'có trên máy, chưa nối với Parley'}`,
  }));
}

function writable(folder: string): boolean {
  if (!existsSync(folder)) return true; // Made on the first start.
  try {
    accessSync(folder, constants.W_OK);
    return true;
  } catch {
    return false;
  }
}

const isFree = (port: number): Promise<boolean> =>
  new Promise((resolve) => {
    const s = createServer()
      .once('error', () => resolve(false))
      .listen(port, '0.0.0.0', () => s.close(() => resolve(true)));
  });
