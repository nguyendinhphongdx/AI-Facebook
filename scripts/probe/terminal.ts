import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';

/** A real terminal window without a screen, so that what a person would see can be read. */
export class Terminal {
  private readonly socket = `parley-probe-${randomBytes(4).toString('hex')}`;

  constructor(command: string[], cwd: string, env: Record<string, string>) {
    // `env -i`: nothing of the caller's accounts or settings may leak into the window.
    const clean = ['env', '-i', ...Object.entries(env).map(([k, v]) => `${k}=${v}`), ...command];
    this.tmux('new-session', '-d', '-x', '140', '-y', '50', '-c', cwd, clean.map(quote).join(' '));
    this.tmux('set-option', '-g', 'remain-on-exit', 'on');
  }

  screen(): string {
    return this.tmux('capture-pane', '-p').trimEnd();
  }
  async type(text: string): Promise<void> {
    this.tmux('send-keys', '-l', text);
    await sleep(400); // Typed and sent at once, some windows take it for a paste.
    this.press('Enter');
  }
  press(key: string): void {
    this.tmux('send-keys', key);
  }
  /** Answer a question at a person's pace: windows ignore keys that come right as it appears. */
  async answer(key: string): Promise<void> {
    await sleep(700);
    this.press(key);
  }
  /** Resolves once the program is gone: many still write files while they shut down. */
  async close(): Promise<void> {
    const pid = Number(this.tmux('display-message', '-p', '#{pane_pid}'));
    this.tmux('kill-server');
    if (await until(() => !isRunning(pid), 5000)) return;
    process.kill(pid, 'SIGKILL');
    await until(() => !isRunning(pid), 2000);
  }
  private tmux(...args: string[]): string {
    return execFileSync('tmux', ['-L', this.socket, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
  }
}

const quote = (s: string) => `'${s.replaceAll("'", `'\\''`)}'`;

export async function until<T>(fn: () => T | null | undefined | false, ms: number): Promise<T | null> {
  for (const end = Date.now() + ms; Date.now() < end; await sleep(150)) {
    const v = fn();
    if (v) return v;
  }
  return null;
}

export function isRunning(pid: number): boolean {
  try {
    return process.kill(pid, 0);
  } catch {
    return false;
  }
}
