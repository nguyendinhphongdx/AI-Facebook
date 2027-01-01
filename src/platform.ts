import { execFile, spawn } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { networkInterfaces } from 'node:os';
import { delimiter, dirname, extname, join } from 'node:path';

const WINDOWS = process.platform === 'win32';

export const osName = (): string =>
  ({ darwin: 'macOS', win32: 'Windows', linux: 'Linux' })[process.platform as string] ?? process.platform;

/**
 * Windows cannot start npm's `.cmd` launchers without a shell, and a shell would
 * reinterpret our arguments. So find the program the launcher points at instead.
 */
export function resolveCommand(name: string, path = process.env.PATH ?? ''): { file: string; args: string[] } | null {
  for (const dir of path.split(delimiter)) {
    if (!dir) continue;
    const base = join(dir.replaceAll('"', ''), name);
    if (existsSync(`${base}.exe`)) return { file: `${base}.exe`, args: [] };
    if (!existsSync(`${base}.cmd`)) continue;
    const target = [...readFileSync(`${base}.cmd`, 'utf8').matchAll(/"%(?:~dp0|dp0%)\\?([^"]+\.(?:[cm]?js|exe))"/gi)]
      .map((m) => m[1]!)
      .filter((t) => t.toLowerCase() !== 'node.exe')
      .at(-1);
    if (!target) continue;
    const full = join(dirname(base), ...target.split('\\'));
    return extname(full).toLowerCase() === '.exe' ? { file: full, args: [] } : { file: process.execPath, args: [full] };
  }
  return null;
}

/** Run a CLI without a shell. Never throws: a missing program is a failed run. */
export function run(name: string, args: string[], timeoutMs = 20_000, cwd?: string): Promise<{ ok: boolean; out: string }> {
  const target = WINDOWS ? resolveCommand(name) : { file: name, args: [] };
  if (!target) return Promise.resolve({ ok: false, out: `${name} not found` });
  return new Promise((resolve) => {
    const child = execFile(
      target.file,
      [...target.args, ...args],
      { cwd, timeout: timeoutMs, windowsHide: true, maxBuffer: 8 << 20 },
      (error, stdout, stderr) => resolve({ ok: !error, out: (error ? stderr || error.message : stdout).trim() }),
    );
    child.stdin?.end();
  });
}

/** How many interactive Codex windows are running, or null when that cannot be told. */
export async function countCodexWindows(): Promise<number | null> {
  const list = WINDOWS
    ? await run('powershell', [
        '-NoProfile',
        '-Command',
        `Get-CimInstance Win32_Process -Filter "Name='codex.exe'" | ForEach-Object { $_.CommandLine }`,
      ])
    : await run('ps', ['-axo', 'args=']);
  if (!list.ok) return null;
  return countCodexLines(list.out);
}

export function countCodexLines(out: string): number {
  return out.split('\n').filter((line) => {
    const m = /^\s*(?:"([^"]+)"|(\S+))\s*(.*)$/.exec(line);
    const program = (m?.[1] ?? m?.[2] ?? '').split(/[\\/]/).at(-1)!.toLowerCase();
    // The npm launcher is node running codex.js; only its native child counts.
    return (
      /^codex(\.exe)?$/.test(program) &&
      !/(^|\s)(app-server|exec|e|mcp|mcp-server|queue|login|exec-server|sandbox)(\s|$)/.test(m?.[3] ?? '')
    );
  }).length;
}

export function openBrowser(url: string): void {
  const [file, args] = WINDOWS
    ? ['rundll32', ['url.dll,FileProtocolHandler', url]]
    : [process.platform === 'darwin' ? 'open' : 'xdg-open', [url]];
  spawn(file as string, args as string[], { stdio: 'ignore', detached: true })
    .on('error', () => {})
    .unref();
}

export function ipv4(): { address: string; broadcast: string }[] {
  return Object.values(networkInterfaces())
    .flat()
    .flatMap((i) => {
      if (!i || i.internal || i.family !== 'IPv4') return [];
      const mask = i.netmask.split('.').map(Number);
      const broadcast = i.address
        .split('.')
        .map((b, n) => Number(b) | (~mask[n]! & 255))
        .join('.');
      return [{ address: i.address, broadcast }];
    });
}
