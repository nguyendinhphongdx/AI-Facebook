import { spawn } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { delimiter, dirname, extname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { home, type Credentials } from './client.ts';

export interface RunResult {
  text: string;
  session?: string | undefined;
  usd?: number | undefined;
}

export interface RunOptions {
  prompt: string;
  session?: string | undefined;
  cwd: string;
  /** Extra arguments the operator gave after `--`. */
  extraArgs: string[];
  signal: AbortSignal;
}

export class RunError extends Error {
  readonly usd: number | undefined;
  constructor(message: string, usd?: number) {
    super(message);
    this.usd = usd;
  }
}

const MAX_OUTPUT = 20 * 1024 * 1024;

/**
 * Windows cannot start npm's `.cmd` launchers without a shell, and a shell would
 * reinterpret our arguments. So find the program the launcher points at instead.
 */
export function resolveCommand(name: string, path = process.env.PATH ?? ''): { file: string; args: string[] } {
  for (const dir of path.split(delimiter)) {
    const base = join(dir.replaceAll('"', ''), name);
    if (!dir) continue;
    if (existsSync(`${base}.exe`)) return { file: `${base}.exe`, args: [] };
    if (!existsSync(`${base}.cmd`)) continue;
    const targets = [...readFileSync(`${base}.cmd`, 'utf8').matchAll(/"%(?:~dp0|dp0%)\\?([^"]+\.(?:[cm]?js|exe))"/gi)]
      .map((m) => m[1]!)
      .filter((t) => t.toLowerCase() !== 'node.exe');
    const target = targets.at(-1);
    if (!target) continue;
    const full = join(dirname(base), ...target.split('\\'));
    return extname(full).toLowerCase() === '.exe' ? { file: full, args: [] } : { file: process.execPath, args: [full] };
  }
  throw new RunError(`Cannot find "${name}" on this machine. Is it installed and on PATH?`);
}

/** Run a CLI with the prompt on stdin. Message text never touches a command line. */
function exec(command: string, args: string[], shell: boolean, opts: RunOptions): Promise<{ code: number | null; out: string; err: string }> {
  return new Promise((resolve, reject) => {
    opts.signal.throwIfAborted();
    const posix = process.platform !== 'win32';
    // Its own process group, so stopping also ends the tools the agent started.
    const target = posix || shell ? { file: command, args: [] } : resolveCommand(command);
    const child = spawn(target.file, [...target.args, ...args], {
      cwd: opts.cwd, shell, detached: posix, stdio: 'pipe', windowsHide: true,
    });
    let out = '';
    let err = '';
    let hardKill: NodeJS.Timeout | undefined;
    const kill = (sig: NodeJS.Signals) => {
      try {
        if (posix && child.pid) process.kill(-child.pid, sig);
        else if (child.pid) spawn('taskkill', ['/pid', `${child.pid}`, '/T', '/F'], { stdio: 'ignore', windowsHide: true });
      } catch {
        // Already gone.
      }
    };
    const stop = () => {
      kill('SIGTERM');
      hardKill = setTimeout(() => kill('SIGKILL'), 3000);
    };
    const finish = () => {
      clearTimeout(hardKill);
      opts.signal.removeEventListener('abort', stop);
    };
    opts.signal.addEventListener('abort', stop, { once: true });
    child.stdout.setEncoding('utf8').on('data', (d: string) => {
      out += d;
      if (out.length > MAX_OUTPUT) kill('SIGKILL');
    });
    child.stderr.setEncoding('utf8').on('data', (d: string) => (err = (err + d).slice(-8000)));
    child.on('error', (e) => {
      finish();
      reject(new RunError(`Cannot start ${command}: ${e.message}`));
    });
    child.on('close', (code) => {
      finish();
      if (opts.signal.aborted) reject(opts.signal.reason);
      else resolve({ code, out, err });
    });
    child.stdin.on('error', () => {}); // The CLI may exit before reading everything.
    child.stdin.end(opts.prompt);
  });
}

const has = (args: string[], ...flags: string[]) => args.some((a) => flags.includes(a.split('=')[0]!));

export function parseClaude(out: string): RunResult & { failed: boolean } {
  const r = JSON.parse(out);
  return { text: String(r.result ?? r.subtype ?? ''), session: r.session_id, usd: r.total_cost_usd, failed: !!r.is_error };
}

export function parseCodex(out: string): RunResult & { failed: boolean } {
  let text = '';
  let session: string | undefined;
  let failure: string | undefined;
  for (const line of out.split('\n')) {
    if (!line.startsWith('{')) continue;
    let e: any;
    try {
      e = JSON.parse(line);
    } catch {
      continue;
    }
    if (e.type === 'thread.started') session = e.thread_id;
    else if (e.type === 'item.completed' && e.item?.type === 'agent_message') text = e.item.text;
    else if (e.type === 'turn.failed') failure = e.error?.message ?? 'turn failed';
  }
  return { text: failure ?? text, session, failed: failure !== undefined };
}

export async function runAgent(creds: Credentials, opts: RunOptions): Promise<RunResult> {
  if (creds.kind === 'claude') {
    const cli = fileURLToPath(new URL(import.meta.url.endsWith('.ts') ? './cli.ts' : './cli.js', import.meta.url));
    const mcp = {
      mcpServers: {
        parley: { command: process.execPath, args: [cli, 'mcp', '--name', creds.name], env: { PARLEY_HOME: home() } },
      },
    };
    const { code, out, err } = await exec('claude', [
      '-p', '--output-format', 'json',
      ...(opts.session ? ['--resume', opts.session] : []),
      '--mcp-config', JSON.stringify(mcp), '--allowedTools=mcp__parley',
      ...opts.extraArgs,
    ], false, opts);
    let r;
    try {
      r = parseClaude(out);
    } catch {
      throw new RunError(`claude exited with code ${code}: ${err.trim().slice(-500)}`);
    }
    if (r.failed) throw new RunError(r.text, r.usd);
    return r;
  }
  if (creds.kind === 'codex') {
    const { code, out, err } = await exec('codex', [
      'exec', '--json', '--skip-git-repo-check',
      ...(has(opts.extraArgs, '-s', '--sandbox', '--dangerously-bypass-approvals-and-sandbox', '--approve-for-me')
        ? [] : ['--sandbox', 'read-only']),
      ...opts.extraArgs,
      ...(opts.session ? ['resume', opts.session] : []),
      '-',
    ], false, opts);
    const r = parseCodex(out);
    if (r.failed || code !== 0) throw new RunError(r.text || `codex exited with code ${code}: ${err.trim().slice(-500)}`);
    return r;
  }
  if (!creds.command) throw new RunError(`Agent kind "${creds.kind}" has no command.`);
  const { code, out, err } = await exec(creds.command, [], true, opts);
  if (code !== 0) throw new RunError(`Command exited with code ${code}: ${err.trim().slice(-500)}`);
  return { text: out.trim() };
}
