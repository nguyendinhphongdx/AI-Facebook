import type { System } from '../local/page.ts';
import { createLocalServer } from '../local/server.ts';
import { Daemon, type Options } from '../node/daemon.ts';
import { writePrivate } from '../storage/private-file.ts';
import { localFile } from './running.ts';
import { wait } from './wait.ts';

export const isPortTaken = (e: unknown): e is { code: string; port: number } =>
  e instanceof Error && 'code' in e && e.code === 'EADDRINUSE';

/** Run Parley in this process until it is told to stop. */
export async function serve(o: {
  daemon: Options;
  port: number;
  /** How often to try again while the port is taken, when replacing one that is still closing. */
  patience?: number;
  system: (quit: () => void) => System;
}): Promise<{ daemon: Daemon; url: string }> {
  const daemon = new Daemon(o.daemon);
  for (const a of daemon.adapters) a.installer.refresh();
  const quit = () => {
    daemon.stop();
    server.close(() => process.exit(0));
    server.closeAllConnections();
  };
  const server = createLocalServer(daemon, o.system(quit));
  const listen = () =>
    new Promise<void>((ok, fail) =>
      server.once('error', fail).listen(o.port, '127.0.0.1', () => {
        server.off('error', fail);
        ok();
      }),
    );
  for (let tries = o.patience ?? 0; ; tries--) {
    try {
      await listen();
      break;
    } catch (e) {
      if (!isPortTaken(e) || tries <= 0) throw e;
      await wait(500);
    }
  }
  await daemon.start();
  writePrivate(localFile(daemon.home), JSON.stringify({ port: o.port, token: daemon.config.token }));
  process.once('SIGINT', quit).once('SIGTERM', quit);
  return { daemon, url: `http://127.0.0.1:${o.port}/?key=${daemon.config.token}` };
}
