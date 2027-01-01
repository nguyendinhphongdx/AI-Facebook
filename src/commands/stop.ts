import type { TurnLog } from '../adapters/adapter.ts';
import { createAdapters } from '../adapters/registry.ts';
import { Scripts } from '../adapters/scripts.ts';
import { Autostart } from '../node/autostart.ts';
import { findRunning } from './running.ts';

/** Taking Parley out of the tools' settings has nothing to do with turns. */
const NO_TURNS: TurnLog = { startTurn: () => {}, endTurn: () => {}, turns: () => [] };

export async function stop(home: string): Promise<void> {
  const running = await findRunning(home);
  if (running) await running.quit();
  console.log(running ? 'Đã tắt Parley.' : 'Parley không chạy.');
}

export async function disconnect(home: string): Promise<void> {
  for (const { installer, name } of createAdapters(new Scripts(home), NO_TURNS)) {
    if (!(await installer.state()).connected) continue;
    await installer.disconnect();
    console.log(`Đã gỡ khỏi ${name}.`);
  }
  await new Autostart(home).disable();
  await stop(home);
  console.log('Cửa sổ agent đang mở cần mở lại để thôi dùng Parley.');
}
