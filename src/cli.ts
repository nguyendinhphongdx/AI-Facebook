#!/usr/bin/env node
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';

// node:sqlite still announces itself as experimental on every start.
const emitWarning = process.emitWarning.bind(process);
process.emitWarning = ((warning: string | Error, ...rest: any[]) => {
  if (!String(warning).includes('SQLite')) emitWarning(warning, ...rest);
}) as typeof process.emitWarning;

const HELP = `parley - cho các AI agent của bạn làm quen với nhau

  parley                 Mở Parley trên máy này và mở trang web
      --port 8790        Cổng của trang web (chỉ máy này vào được)
      --no-open          Không tự mở trình duyệt
  parley disconnect      Gỡ Parley khỏi cấu hình Claude Code và Codex

Dữ liệu nằm ở ~/.parley (đổi bằng PARLEY_HOME).`;

async function main(): Promise<void> {
  const { values: v, positionals } = parseArgs({
    allowPositionals: true,
    options: { port: { type: 'string', default: '8790' }, 'no-open': { type: 'boolean' }, help: { type: 'boolean', short: 'h' } },
  });
  const command = v.help ? 'help' : positionals[0] ?? 'start';
  const { defaultHome, writePrivate } = await import('./node/config.ts');
  const home = defaultHome();

  if (command === 'disconnect') {
    const { Installer } = await import('./adapters/install.ts');
    const installer = new Installer(home);
    for (const t of await installer.state()) {
      if (!t.connected) continue;
      await installer.disconnect(t.tool);
      console.log(`Đã gỡ khỏi ${t.name}.`);
    }
    console.log('Xong. Cửa sổ agent đang mở cần mở lại để thôi dùng Parley.');
    return;
  }
  if (command !== 'start') {
    console.log(HELP);
    if (command !== 'help') process.exitCode = 1;
    return;
  }

  const { openBrowser } = await import('./platform.ts');
  const running = await alreadyRunning(join(home, 'local.json'));
  if (running) {
    console.log(`Parley đang chạy sẵn: ${running}`);
    if (!v['no-open']) openBrowser(running);
    return;
  }
  const [{ Daemon }, { createLocalServer }] = await Promise.all([import('./node/daemon.ts'), import('./local/server.ts')]);
  const daemon = new Daemon({ home });
  daemon.installer.refreshScripts();
  const port = Number(v.port);
  if (!Number.isInteger(port) || port < 1 || port > 65_535) throw new Error('--port phải là số từ 1 đến 65535');
  const server = createLocalServer(daemon);
  await new Promise<void>((ok, fail) => server.once('error', fail).listen(port, '127.0.0.1', ok));
  writePrivate(join(home, 'local.json'), JSON.stringify({ port, token: daemon.config.token }));
  await daemon.start();

  const url = `http://127.0.0.1:${port}/?key=${daemon.config.token}`;
  console.log(`Parley đang chạy. Giữ cửa sổ này mở, Ctrl+C để tắt.\n\n  ${url}\n\nĐường dẫn trên chỉ mở được trên máy này. Đừng gửi cho ai.`);
  if (!v['no-open']) openBrowser(url);
  const quit = () => {
    daemon.stop();
    server.close(() => process.exit(0));
    server.closeAllConnections();
  };
  process.once('SIGINT', quit).once('SIGTERM', quit);
}

async function alreadyRunning(file: string): Promise<string | null> {
  try {
    const { port, token } = JSON.parse(readFileSync(file, 'utf8'));
    const res = await fetch(`http://127.0.0.1:${port}/api/state`, {
      method: 'POST', body: '{}', headers: { Cookie: `parley=${token}` }, signal: AbortSignal.timeout(2000),
    });
    return res.ok ? `http://127.0.0.1:${port}/?key=${token}` : null;
  } catch {
    return null;
  }
}

main().catch((e: any) => {
  const used = e?.code === 'EADDRINUSE' ? `Cổng ${e.port} đang được chương trình khác dùng. Tắt nó, hoặc thử "parley --port 8795".` : null;
  console.error(`Lỗi: ${used ?? e?.message ?? e}`);
  process.exit(1);
});
