#!/usr/bin/env node
import { spawn } from 'node:child_process';
import { appendFileSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import type { SystemState } from './local/page.ts';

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

Dữ liệu nằm ở ~/.parley (đổi bằng PARLEY_HOME).`;

/** Taking Parley out of the tools' settings has nothing to do with turns. */
const NO_TURNS = { startTurn: () => {}, endTurn: () => {}, turns: () => [] };

const isPortTaken = (e: unknown): e is { code: string; port: number } =>
  e instanceof Error && 'code' in e && e.code === 'EADDRINUSE';

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

interface Running {
  url: string;
  /** Null when it is too old to say. */
  build: string | null;
  quit: () => Promise<void>;
}

async function main(): Promise<void> {
  const { values: v, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      port: { type: 'string', default: '8790' },
      'no-open': { type: 'boolean' },
      help: { type: 'boolean', short: 'h' },
      background: { type: 'boolean' },
    },
  });
  const command = v.help ? 'help' : (positionals[0] ?? 'start');
  if (!['start', 'stop', 'disconnect'].includes(command)) {
    console.log(HELP);
    if (command !== 'help') process.exitCode = 1;
    return;
  }
  const [{ defaultHome }, { writePrivate }, { Autostart, homeOfCopy, restorePath }] = await Promise.all([
    import('./node/config.ts'),
    import('./storage/private-file.ts'),
    import('./node/autostart.ts'),
  ]);
  const home = (v.background && homeOfCopy()) || defaultHome();
  const local = join(home, 'local.json');
  const autostart = new Autostart(home);

  if (command === 'stop' || command === 'disconnect') {
    if (command === 'disconnect') {
      const [{ createAdapters }, { Scripts }] = await Promise.all([
        import('./adapters/registry.ts'),
        import('./adapters/scripts.ts'),
      ]);
      for (const { installer, name } of createAdapters(new Scripts(home), NO_TURNS)) {
        if (!(await installer.state()).connected) continue;
        await installer.disconnect();
        console.log(`Đã gỡ khỏi ${name}.`);
      }
      await autostart.disable();
    }
    const running = await findRunning(local);
    if (running) await running.quit();
    console.log(running ? 'Đã tắt Parley.' : 'Parley không chạy.');
    if (command === 'disconnect') console.log('Cửa sổ agent đang mở cần mở lại để thôi dùng Parley.');
    return;
  }

  if (v.background) {
    restorePath(home);
    logTo(join(home, 'parley.log'));
  }
  const { openBrowser } = await import('./platform.ts');
  const build = autostart.build();
  const running = v.background ? null : await findRunning(local);
  if (running?.build === build) {
    console.log(`Parley đang chạy sẵn: ${running.url}`);
    if (!v['no-open']) openBrowser(running.url);
    return;
  }
  if (running) {
    console.log('Đang thay bản Parley cũ bằng bản mới…');
    await running.quit();
  }
  const port = Number(v.port);
  if (!Number.isInteger(port) || port < 1 || port > 65_535) throw new Error('--port phải là số từ 1 đến 65535');

  if (!v.background && (await autostart.enabled())) {
    await autostart.enable(); // Also updates the copy and where node is.
    launch(autostart.command, port);
    const started = await until(() => findRunning(local), 15_000);
    if (!started) throw new Error(`Parley không khởi động được. Xem ${join(home, 'parley.log')}`);
    console.log(
      `Parley đang chạy ngầm và tự chạy khi bật máy. Bạn đóng cửa sổ này được.\n\n  ${started.url}\n\nĐường dẫn trên chỉ mở được trên máy này. Đừng gửi cho ai.`,
    );
    if (!v['no-open']) openBrowser(started.url);
    return;
  }

  const [{ Daemon }, { createLocalServer }] = await Promise.all([import('./node/daemon.ts'), import('./local/server.ts')]);
  const daemon = new Daemon({ home });
  for (const a of daemon.adapters) a.installer.refresh();
  const quit = () => {
    daemon.stop();
    server.close(() => process.exit(0));
    server.closeAllConnections();
  };
  const server = createLocalServer(daemon, {
    state: async () => ({ build, background: !!v.background, autostart: await autostart.enabled() }),
    quit: () => void setTimeout(quit, 200),
    setAutostart: async (on) => {
      if (!on) return autostart.disable();
      await autostart.enable();
      if (v.background) return;
      // Hand over right away, so that this terminal can be closed.
      setTimeout(() => {
        launch(autostart.command, port);
        quit();
      }, 200);
      console.log('Parley chuyển sang chạy ngầm. Bạn đóng cửa sổ này được.');
    },
  });
  const listen = () =>
    new Promise<void>((ok, fail) =>
      server.once('error', fail).listen(port, '127.0.0.1', () => {
        server.off('error', fail);
        ok();
      }),
    );
  for (let tries = v.background ? 40 : 0; ; tries--) {
    try {
      await listen();
      break;
    } catch (e) {
      // The one being replaced may still be closing.
      if (!isPortTaken(e) || tries <= 0) throw e;
      await wait(500);
    }
  }
  await daemon.start();
  writePrivate(local, JSON.stringify({ port, token: daemon.config.token }));
  process.once('SIGINT', quit).once('SIGTERM', quit);
  if (v.background) return console.log('Parley đang chạy ngầm.');

  const url = `http://127.0.0.1:${port}/?key=${daemon.config.token}`;
  console.log(
    `Parley đang chạy. Giữ cửa sổ này mở, Ctrl+C để tắt.\n\n  ${url}\n\nĐường dẫn trên chỉ mở được trên máy này. Đừng gửi cho ai.`,
  );
  if (!v['no-open']) openBrowser(url);
}

function launch([file, ...args]: string[], port: number): void {
  spawn(file!, [...args, '--port', String(port)], { detached: true, stdio: 'ignore', windowsHide: true })
    .on('error', (e) => console.error(e))
    .unref();
}

function logTo(file: string): void {
  try {
    if (statSync(file).size > 1 << 20) writeFileSync(file, '');
  } catch {
    // No log yet.
  }
  const write = (...parts: unknown[]) => {
    try {
      appendFileSync(
        file,
        `${new Date().toISOString()} ${parts.map((p) => (p instanceof Error ? p.stack : String(p))).join(' ')}\n`,
        { mode: 0o600 },
      );
    } catch {
      // A full disk must not stop Parley.
    }
  };
  console.log = write;
  console.error = write;
}

async function until<T>(fn: () => Promise<T | null>, ms: number): Promise<T | null> {
  for (const end = Date.now() + ms; Date.now() < end; await wait(250)) {
    const v = await fn();
    if (v) return v;
  }
  return null;
}

async function findRunning(file: string): Promise<Running | null> {
  try {
    const { port, token } = JSON.parse(readFileSync(file, 'utf8'));
    const call = (method: string) =>
      fetch(`http://127.0.0.1:${port}/api/${method}`, {
        method: 'POST',
        body: '{}',
        headers: { Cookie: `parley=${token}` },
        signal: AbortSignal.timeout(2000),
      });
    const res = await call('system');
    if (res.status === 401 || res.status === 403) return null;
    const build = res.ok ? ((await res.json()) as { result: SystemState }).result.build : null;
    return {
      url: `http://127.0.0.1:${port}/?key=${token}`,
      build,
      quit: async () => {
        if (!build) throw new Error('Đang có bản Parley cũ chạy ở cửa sổ terminal khác. Hãy tắt nó bằng Ctrl+C rồi chạy lại.');
        await call('system.quit');
        for (let i = 0; i < 40; i++) {
          await wait(200);
          if (
            !(await call('system').then(
              () => true,
              () => false,
            ))
          )
            return;
        }
        throw new Error('Bản Parley đang chạy không chịu tắt.');
      },
    };
  } catch (e) {
    if (e instanceof Error && /Parley/.test(e.message)) throw e;
    return null;
  }
}

main().catch((e: unknown) => {
  const used = isPortTaken(e) ? `Cổng ${e.port} đang được chương trình khác dùng. Tắt nó, hoặc thử "parley --port 8795".` : null;
  console.error(`Lỗi: ${used ?? (e instanceof Error ? e.message : e)}`);
  process.exit(1);
});
