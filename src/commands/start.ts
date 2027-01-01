import { spawn } from 'node:child_process';
import { join } from 'node:path';
import { Autostart, restorePath } from '../node/autostart.ts';
import { openBrowser } from '../platform.ts';
import { logTo } from './log.ts';
import { findRunning } from './running.ts';
import { serve } from './serve.ts';
import { until } from './wait.ts';

const PRIVATE = 'Đường dẫn trên chỉ mở được trên máy này. Đừng gửi cho ai.';

/** Parley for a person at this machine: its agents, and the page. */
export async function start(o: { home: string; port: number; open: boolean; background: boolean }): Promise<void> {
  const { home, port, background } = o;
  const autostart = new Autostart(home);
  const show = (url: string) => {
    if (o.open) openBrowser(url);
  };
  if (background) {
    restorePath(home);
    logTo(join(home, 'parley.log'));
  }
  const build = autostart.build();
  const running = background ? null : await findRunning(home);
  if (running?.build === build) {
    console.log(`Parley đang chạy sẵn: ${running.url}`);
    return show(running.url);
  }
  if (running) {
    console.log('Đang thay bản Parley cũ bằng bản mới…');
    await running.quit();
  }

  if (!background && (await autostart.enabled())) {
    await autostart.enable(); // Also updates the copy and where node is.
    launch(autostart.command, port);
    const started = await until(() => findRunning(home), 15_000);
    if (!started) throw new Error(`Parley không khởi động được. Xem ${join(home, 'parley.log')}`);
    console.log(`Parley đang chạy ngầm và tự chạy khi bật máy. Bạn đóng cửa sổ này được.\n\n  ${started.url}\n\n${PRIVATE}`);
    return show(started.url);
  }

  const { url } = await serve({
    daemon: { home },
    port,
    patience: background ? 40 : 0,
    system: (quit) => ({
      state: async () => ({ build, background, autostart: await autostart.enabled() }),
      quit: () => void setTimeout(quit, 200),
      setAutostart: async (on) => {
        if (!on) return autostart.disable();
        await autostart.enable();
        if (background) return;
        // Hand over right away, so that this terminal can be closed.
        setTimeout(() => {
          launch(autostart.command, port);
          quit();
        }, 200);
        console.log('Parley chuyển sang chạy ngầm. Bạn đóng cửa sổ này được.');
      },
    }),
  });
  if (background) return console.log('Parley đang chạy ngầm.');
  console.log(`Parley đang chạy. Giữ cửa sổ này mở, Ctrl+C để tắt.\n\n  ${url}\n\n${PRIVATE}`);
  show(url);
}

function launch([file, ...args]: string[], port: number): void {
  spawn(file!, [...args, '--port', String(port)], { detached: true, stdio: 'ignore', windowsHide: true })
    .on('error', (e) => console.error(e))
    .unref();
}
