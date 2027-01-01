import { createHash } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { run } from '../platform.ts';
import { PublicError } from '../protocol/errors.ts';
import { writePrivate } from '../storage/private-file.ts';

const PARTS = ['dist', 'dist-web', 'agent', 'package.json'];
const RUN_KEY = 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Run';
/** Windows documents this as the longest command it runs at sign-in. */
const RUN_LIMIT = 260;

const xml = (s: string) => s.replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[c]!);

export const launchAgent = (args: string[]) => `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>Label</key><string>parley</string>
  <key>ProgramArguments</key><array>${args.map((a) => `<string>${xml(a)}</string>`).join('')}</array>
  <key>RunAtLoad</key><true/>
</dict></plist>
`;

export const desktopEntry = (args: string[]) =>
  `[Desktop Entry]\nType=Application\nName=Parley\nTerminal=false\nExec=${args.map((a) => `"${a.replace(/(["`$\\])/g, '\\$1').replaceAll('%', '%%')}"`).join(' ')}\n`;

/** Node alone would leave a console window open for as long as Parley runs. */
export const runCommand = ([node, script, ...rest]: string[]) => {
  const quote = (s: string) => `'${s.replaceAll("'", "''")}'`;
  return `powershell -NoProfile -WindowStyle Hidden -Command "Start-Process -WindowStyle Hidden ${quote(node!)} ${quote(`\\"${script}\\" ${rest.join(' ')}`)}"`;
};

/** Runs Parley at sign-in, from a copy that stays put while npx keeps moving its own. */
export class Autostart {
  private readonly home: string;
  private readonly app: string;
  private readonly name: string;
  private readonly user: string;
  /** Where this running code lives. */
  private readonly source = resolve(fileURLToPath(new URL('../..', import.meta.url)));

  constructor(home: string, options: { name?: string; user?: string } = {}) {
    this.home = home;
    this.app = join(home, 'app');
    this.name = options.name ?? 'Parley';
    this.user = options.user ?? homedir();
  }

  get command(): string[] {
    return [process.execPath, join(this.app, 'dist', 'cli.js'), '--background'];
  }

  private get file(): string {
    return process.platform === 'darwin'
      ? join(this.user, 'Library', 'LaunchAgents', `${this.name.toLowerCase()}.plist`)
      : join(process.env.XDG_CONFIG_HOME ?? join(this.user, '.config'), 'autostart', `${this.name.toLowerCase()}.desktop`);
  }

  async enabled(): Promise<boolean> {
    if (process.platform !== 'win32') return existsSync(this.file);
    return (await run('reg', ['query', RUN_KEY, '/v', this.name])).ok;
  }

  async enable(): Promise<void> {
    this.refresh();
    if (process.platform !== 'win32') {
      mkdirSync(dirname(this.file), { recursive: true });
      writeFileSync(this.file, (process.platform === 'darwin' ? launchAgent : desktopEntry)(this.command));
      return;
    }
    const command = runCommand(this.command);
    if (command.length > RUN_LIMIT)
      throw new PublicError('too_long', 'Đường dẫn trên máy này quá dài nên Windows không tự chạy được Parley.');
    const r = await run('reg', ['add', RUN_KEY, '/v', this.name, '/t', 'REG_SZ', '/d', command, '/f']);
    if (!r.ok) throw new PublicError('registry', `Windows không cho đăng ký tự chạy: ${r.out.slice(0, 200)}`);
  }

  async disable(): Promise<void> {
    if (process.platform !== 'win32') rmSync(this.file, { force: true });
    else if (await this.enabled()) await run('reg', ['delete', RUN_KEY, '/v', this.name, '/f']);
  }

  /** Bring the copy up to date with the code running now. */
  refresh(): void {
    // Programs started at sign-in do not get the terminal's PATH, where claude and codex often are.
    writePrivate(join(this.home, 'path.json'), JSON.stringify(process.env.PATH ?? ''));
    if (this.source === resolve(this.app)) return;
    rmSync(this.app, { recursive: true, force: true, maxRetries: 5 });
    mkdirSync(this.app, { recursive: true });
    for (const part of PARTS) cpSync(join(this.source, part), join(this.app, part), { recursive: true });
  }

  /** Tells two versions of the code apart, even with the same version number. */
  build(): string {
    const hash = createHash('sha256');
    const add = (path: string) => {
      for (const e of readdirSync(path, { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : 1))) {
        if (e.isDirectory()) add(join(path, e.name));
        else hash.update(e.name).update(readFileSync(join(path, e.name)));
      }
    };
    for (const part of PARTS.slice(0, 3)) if (existsSync(join(this.source, part))) add(join(this.source, part));
    return hash.digest('hex').slice(0, 16);
  }
}

/** The data folder of the copy that runs at sign-in, or null when this is not that copy. */
export function homeOfCopy(): string | null {
  const app = resolve(fileURLToPath(new URL('../..', import.meta.url)));
  return basename(app) === 'app' && existsSync(join(dirname(app), 'config.json')) ? dirname(app) : null;
}

export function restorePath(home: string): void {
  try {
    const saved = JSON.parse(readFileSync(join(home, 'path.json'), 'utf8'));
    if (typeof saved === 'string' && saved) process.env.PATH = saved;
  } catch {
    // Use the PATH we were given.
  }
}
