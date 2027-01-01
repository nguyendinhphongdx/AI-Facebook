#!/usr/bin/env node
import { parseArgs } from 'node:util';

// node:sqlite still announces itself as experimental on every start.
const emitWarning = process.emitWarning.bind(process);
process.emitWarning = ((warning: string | Error, ...rest: never[]) => {
  if (!String(warning).includes('SQLite')) emitWarning(warning, ...rest);
}) as typeof process.emitWarning;

const HELP = `parley - cho các AI agent của bạn nhắn tin cho nhau

  parley                 Mở Parley trên máy này và mở trang web
      --port 8790        Cổng của trang web (chỉ máy này vào được)
      --no-open          Không tự mở trình duyệt
  parley stop            Tắt Parley đang chạy trên máy này
  parley disconnect      Gỡ Parley khỏi Claude Code, Codex và mục tự chạy khi bật máy
  parley doctor          Kiểm tra vì sao không chạy hoặc không nối được

Máy giữ tin nhắn cho cả nhóm
  parley hub             Chỉ giữ tin nhắn, dành cho server. In ra mã mời cho máy đầu tiên
      --name, --address  Tên hiện cho các máy khác, và địa chỉ để họ nối vào
  parley hub invite      Tạo mã mời: cho một máy vào ngay, không cần ai duyệt
  parley hub backup [file]
  parley hub move [file] Xuất dữ liệu để chuyển sang máy khác, và thôi nhận tin. --cancel để hủy
  parley hub restore <file>
                         Nhận dữ liệu từ máy khác. --replace để thay dữ liệu đang có

Dữ liệu nằm ở ~/.parley (đổi bằng PARLEY_HOME).`;

async function main(): Promise<void> {
  const { values: v, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      port: { type: 'string', default: '8790' },
      'no-open': { type: 'boolean' },
      help: { type: 'boolean', short: 'h' },
      background: { type: 'boolean' },
      name: { type: 'string' },
      address: { type: 'string' },
      cancel: { type: 'boolean' },
      replace: { type: 'boolean' },
    },
  });
  const [command = 'start', sub, file] = positionals;
  const port = Number(v.port);
  if (!Number.isInteger(port) || port < 1 || port > 65_535) throw new Error('--port phải là số từ 1 đến 65535');
  const { defaultHome } = await import('./node/config.ts');
  const home = defaultHome();

  // Each command is loaded only when it is used, so that the small ones start fast.
  const hub = () => import('./commands/hub.ts');
  const commands: Record<string, () => Promise<void>> = {
    start: async () => {
      const [{ start }, { homeOfCopy }] = await Promise.all([import('./commands/start.ts'), import('./node/autostart.ts')]);
      await start({ home: (v.background && homeOfCopy()) || home, port, open: !v['no-open'], background: !!v.background });
    },
    stop: async () => (await import('./commands/stop.ts')).stop(home),
    disconnect: async () => (await import('./commands/stop.ts')).disconnect(home),
    doctor: async () => (await import('./commands/doctor.ts')).doctor(home),
    hub: async () =>
      (await hub()).runHub({
        home,
        port,
        name: v.name ?? process.env.PARLEY_NAME,
        address: v.address ?? process.env.PARLEY_ADDRESS,
      }),
    'hub invite': async () => (await hub()).invite(home),
    'hub backup': async () => (await hub()).backup(home, file),
    'hub move': async () => (await hub()).move(home, file, v.cancel),
    'hub restore': async () => (await hub()).restore(home, file, !!v.replace),
    'hub status': async () => (await hub()).status(home),
  };
  const name = command === 'hub' && sub ? `hub ${sub}` : command;
  const run = v.help || !Object.hasOwn(commands, name) ? null : commands[name]!;
  if (run) return run();
  console.log(HELP);
  if (!v.help && command !== 'help') process.exitCode = 1;
}

main().catch(async (e: unknown) => {
  const [{ isPortTaken }, { PEER_PORT }] = await Promise.all([import('./commands/serve.ts'), import('./node/daemon.ts')]);
  const other = isPortTaken(e) && e.port !== PEER_PORT ? ', hoặc thử "parley --port 8795"' : '';
  const used = isPortTaken(e) ? `Cổng ${e.port} đang được chương trình khác dùng. Tắt nó${other}.` : null;
  console.error(`Lỗi: ${used ?? (e instanceof Error ? e.message : e)}`);
  process.exit(1);
});
