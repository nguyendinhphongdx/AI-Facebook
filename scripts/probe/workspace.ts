import { execFile, execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { Terminal } from './terminal.ts';

export interface Check {
  name: string;
  ok: boolean;
  detail?: string;
}

/** A throwaway home, settings folder and project, so that a CLI starts as if newly installed. */
export class Workspace {
  /** In the home folder: Codex refuses to keep its settings under the system's temporary folder. */
  readonly home = mkdtempSync(join(homedir(), '.parley-probe-'));
  readonly config = join(this.home, 'config');
  readonly project = join(this.home, 'project');
  readonly env: Record<string, string>;
  readonly program: string;

  constructor(program: string, env: Record<string, string>) {
    this.program = program;
    mkdirSync(this.config);
    mkdirSync(this.project);
    execFileSync('git', ['init', '-q', this.project]);
    // The program comes first, so that whatever looks for it by name finds this one.
    const path = [...(program.includes('/') ? [dirname(program)] : []), process.env.PATH ?? ''].join(':');
    this.env = { HOME: this.home, PATH: path, TERM: 'xterm-256color', LANG: 'C.UTF-8', ...env };
  }

  window(...args: string[]): Terminal {
    return new Terminal([this.program, ...args], this.project, this.env);
  }
  /** Only the throwaway settings are passed on, never the caller's own accounts. */
  run(...args: string[]): Promise<{ ok: boolean; out: string }> {
    return new Promise((resolve) => {
      const child = execFile(
        this.program,
        args,
        { cwd: this.project, env: this.env, timeout: 25_000, maxBuffer: 8 << 20 },
        (error, stdout, stderr) => resolve({ ok: !error, out: stdout + stderr }),
      );
      child.stdin?.end();
    });
  }
  made(file: string): boolean {
    return existsSync(join(this.project, file));
  }
  /** Whether a run that is asked to make `file` really leaves it behind. */
  async writes(file: string, ...args: string[]): Promise<boolean> {
    rmSync(join(this.project, file), { force: true });
    await this.run(...args);
    return this.made(file);
  }
  async remove(): Promise<void> {
    // Some CLIs leave helpers behind. Nothing else mentions this folder's random name.
    const signal = (...args: string[]) =>
      new Promise<boolean>((done) => execFile('pkill', [...args, '-f', this.home], (e) => done(!e)));
    await signal();
    for (let i = 0; i < 20 && (await signal('-0')); i++) await sleep(100);
    await signal('-KILL');
    rmSync(this.home, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }
}
