import { existsSync, renameSync, rmSync } from 'node:fs';
import { resolve } from 'node:path';
import { importGroup } from '../hub/backup.ts';
import type { PageState } from '../local/page.ts';
import { Autostart } from '../node/autostart.ts';
import { loadConfig, saveConfig } from '../node/config.ts';
import { databaseOf } from '../node/host.ts';
import type { Invite } from '../protocol/contract.ts';
import { PublicError } from '../protocol/errors.ts';
import { findRunning, type Running } from './running.ts';
import { serve } from './serve.ts';

const minutes = (until: number) => Math.round((until - Date.now()) / 60_000);

const showInvite = (i: Invite) =>
  console.log(
    `\n  Mã mời:  ${i.code}\n  Địa chỉ: ${i.addresses.join(' hoặc ') || 'địa chỉ của máy này'}\n\n` +
      `Dùng được một lần, trong ${minutes(i.expiresAt)} phút. Máy vào bằng mã này quản lý được cả nhóm.\n` +
      'Tạo mã khác: parley hub invite',
  );

/** Keep the messages for a group, and nothing else. For a server, where nobody sits. */
export async function runHub(o: { home: string; port: number; name?: string; address?: string }): Promise<void> {
  if (await findRunning(o.home))
    throw new PublicError('running', 'Parley đang chạy trên máy này rồi. Tạo mã mời bằng "parley hub invite".');
  const config = loadConfig(o.home);
  if (config.hub && config.hub.id !== config.id) {
    throw new PublicError(
      'member',
      `Máy này đang ở trong nhóm của ${config.hub.name}. Muốn nó giữ tin nhắn thì chọn lại trong Parley.`,
    );
  }
  if (o.name) config.name = o.name.trim().slice(0, 60);
  config.hub = { id: config.id, name: config.name };
  saveConfig(o.home, config);

  const build = new Autostart(o.home).build();
  const { daemon } = await serve({
    daemon: { home: o.home, withTools: false, address: o.address },
    port: o.port,
    system: (quit) => ({
      state: async () => ({ build, background: false, autostart: false }),
      quit: () => void setTimeout(quit, 200),
      setAutostart: async () => {
        throw new PublicError('server', 'Trên server, hãy để Docker hoặc systemd khởi động Parley.');
      },
    }),
  });
  console.log(`Parley đang giữ tin nhắn trên ${config.name}, cổng ${daemon.peerPort}. Ctrl+C để tắt.`);
  if (daemon.config.moving) return console.log('Tin nhắn đang được chuyển đi, nên máy này không nhận tin mới.');
  if (!daemon.hasManagerElsewhere()) showInvite(await daemon.ask('invites.create', { canManage: true }));
}

async function needRunning(home: string): Promise<Running> {
  const running = await findRunning(home);
  if (!running) throw new PublicError('not_running', 'Parley không chạy trên máy này. Hãy mở nó trước.');
  return running;
}

export async function invite(home: string): Promise<void> {
  showInvite(await (await needRunning(home)).ask('invites.create', { canManage: true }));
}

const fileName = () => `parley-${new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-')}.backup`;
const SECRET = 'File này chứa mọi tin nhắn và khóa của nhóm. Giữ nó như mật khẩu, và xóa khi dùng xong.';

export async function backup(home: string, file = fileName()): Promise<void> {
  await (await needRunning(home)).local('hub.backup', { file: resolve(file) });
  console.log(`Đã sao lưu vào ${resolve(file)}\n${SECRET}`);
}

export async function move(home: string, file = fileName(), cancel = false): Promise<void> {
  const running = await needRunning(home);
  if (cancel) {
    await running.local('hub.resume');
    return console.log('Đã hủy. Máy này lại nhận tin như trước. Đừng dùng file đã xuất nữa.');
  }
  await running.local('hub.move', { file: resolve(file) });
  console.log(
    `Đã xuất ra ${resolve(file)}\n${SECRET}\n\nTừ giờ máy này không nhận tin mới, để không có gì bị bỏ lại. Việc cần làm tiếp:\n\n` +
      '  1. Chép file sang máy mới.\n  2. Trên máy mới: parley hub restore <file>, rồi parley hub\n' +
      '  3. Trên máy này: mở Parley, vào trang Máy. Ở mục "Chuyển sang máy mới", nhập địa chỉ và mã mời mà máy mới in ra.\n\n' +
      'Các máy đang bật sẽ tự đi theo. Đổi ý thì chạy: parley hub move --cancel',
  );
}

export async function restore(home: string, file: string | undefined, replace: boolean): Promise<void> {
  if (!file) throw new PublicError('usage', 'Thiếu tên file: parley hub restore <file>');
  if (await findRunning(home)) throw new PublicError('running', 'Hãy tắt Parley trên máy này trước: parley stop');
  const target = databaseOf(home);
  if (existsSync(target) && !replace) {
    throw new PublicError(
      'exists',
      'Máy này đã có tin nhắn của một nhóm. Thêm --replace để thay; dữ liệu cũ vẫn được giữ lại thành file khác.',
    );
  }
  const config = loadConfig(home); // Also makes the folder.
  const fresh = `${target}.restoring`;
  rmSync(fresh, { force: true });
  const { groupKey, messages } = importGroup(resolve(file), fresh);
  if (existsSync(target)) {
    const kept = `${target}.replaced-${Date.now()}`;
    for (const end of ['', '-wal', '-shm']) {
      if (existsSync(target + end)) renameSync(target + end, kept + end);
    }
  }
  renameSync(fresh, target);
  saveConfig(home, { ...config, groupKey, deviceKey: '', moving: false, hub: { id: config.id, name: config.name } });
  console.log(`Đã khôi phục ${messages} tin nhắn. Chạy tiếp: parley hub`);
}

/** For whoever watches over the process. Fails when it does not answer. */
export async function status(home: string): Promise<void> {
  const state = await (await needRunning(home)).local<PageState>('state');
  if (!state.group) throw new PublicError('offline', 'Parley chạy nhưng không đọc được dữ liệu.');
  const online = state.group.nodes.filter((n) => n.online).length;
  console.log(`${state.name}: ${online} trên ${state.group.nodes.length} máy đang nối.`);
}
