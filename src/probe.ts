import { spawn, spawnSync } from 'node:child_process';
import { randomBytes, randomInt } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import tls from 'node:tls';
import { resolveCommand } from './adapters.ts';
import { home } from './client.ts';

type Line = Record<string, any>;
type Result = [name: string, ok: boolean, detail: string];

const target = (name: string) => (process.platform === 'win32' ? resolveCommand(name) : { file: name, args: [] });
const cli = fileURLToPath(new URL(import.meta.url.endsWith('.ts') ? './cli.ts' : './cli.js', import.meta.url));

function version(name: string): string | null {
  try {
    const { file, args } = target(name);
    const r = spawnSync(file, [...args, '--version'], { encoding: 'utf8', timeout: 20_000, windowsHide: true });
    return r.status === 0 ? r.stdout.trim().split('\n').at(-1)! : null;
  } catch {
    return null;
  }
}

function lines(path: string): Line[] {
  if (!existsSync(path)) return [];
  return readFileSync(path, 'utf8').split('\n').flatMap((l) => {
    try {
      return l ? [JSON.parse(l)] : [];
    } catch {
      return []; // Still being written.
    }
  });
}

async function until<T>(fn: () => T | undefined | false | null, seconds: number, alive: () => boolean): Promise<T | null> {
  for (const end = Date.now() + seconds * 1000; Date.now() < end && alive(); await sleep(150)) {
    const v = fn();
    if (v) return v;
  }
  return null;
}

/** Give the terminal to an agent CLI while `drive` talks to it from outside. */
async function inWindow(name: string, args: string[], cwd: string, drive: (alive: () => boolean) => Promise<void>): Promise<void> {
  const t = target(name);
  const child = spawn(t.file, [...t.args, ...args], { cwd, stdio: 'inherit' });
  let running = true;
  const closed = new Promise<void>((resolve, reject) => {
    child.on('error', reject);
    child.on('close', () => {
      running = false;
      resolve();
    });
  });
  const ignore = () => {}; // Ctrl+C belongs to the agent.
  process.on('SIGINT', ignore);
  await Promise.all([closed, drive(() => running)]);
  process.off('SIGINT', ignore);
}

const BYE = 'Finally, reply with exactly this sentence: Thử xong rồi, bạn gõ /exit nhé.';

async function probeClaude(dir: string, cwd: string): Promise<Result[]> {
  const log = join(dir, 'claude.jsonl');
  const hook = fileURLToPath(new URL('../probe/hook.cjs', import.meta.url));
  const run = { type: 'command', command: process.execPath, args: [hook, dir] };
  const wait = [{ hooks: [{ ...run, asyncRewake: true, timeout: 3600 }] }];
  const settings = join(dir, 'settings.json');
  writeFileSync(settings, JSON.stringify({
    hooks: { SessionStart: wait, Stop: wait, UserPromptSubmit: [{ hooks: [run] }], SessionEnd: [{ hooks: [run] }] },
  }));
  const mcp = join(dir, 'mcp.json');
  writeFileSync(mcp, JSON.stringify({
    mcpServers: { probe: { command: process.execPath, args: [cli, 'probe-mcp', dir, 'claude'] } },
  }));
  const out: Result[] = [];
  await inWindow('claude', ['--settings', settings, '--mcp-config', mcp, '--allowedTools=mcp__probe'], cwd, async (alive) => {
    const start = await until(() => lines(log).find((l) => l.event === 'SessionStart'), 180, alive);
    out.push(['Biết khi cửa sổ mở', !!start, '']);
    if (!start) return;
    await sleep(1500);
    const ask = async (text: string, answer: string, seconds: number) => {
      const from = Date.now();
      writeFileSync(join(dir, 'inbox.tmp'), text);
      renameSync(join(dir, 'inbox.tmp'), join(dir, 'inbox'));
      const stop = await until(() => lines(log).find((l) => l.event === 'Stop' && l.t > from && String(l.answer).includes(answer)), seconds, alive);
      return stop ? stop.t - from : null;
    };
    const code = `P${randomInt(1000, 9999)}`;
    const ms = await ask(`Automated Parley test, started by your user. Reply with only: ${code}`, code, 60);
    out.push(['Tin vào cửa sổ đang rảnh, lấy được câu trả lời', ms !== null, ms === null ? '' : `${(ms / 1000).toFixed(1)} giây`]);
    if (ms === null) return;
    await ask(`Call the MCP tool "whoami" of server "probe" once. ${BYE}`, '/exit', 120);
    const call = lines(join(dir, 'claude-mcp.jsonl')).at(-1);
    const known = JSON.stringify(call ?? {}).includes(start.session);
    out.push(['MCP biết đang được gọi từ cửa sổ nào', known, call ? Object.keys({ ...call.env, ...call.meta }).join(', ') : 'tool không được gọi']);
    await until(() => !alive(), 600, () => true);
    out.push(['Biết khi cửa sổ đóng', lines(log).some((l) => l.event === 'SessionEnd'), '']);
  });
  return out;
}

const codexHome = () => process.env.CODEX_HOME ?? join(homedir(), '.codex');

/** Windows paths can differ in case and carry a \\\\?\\ prefix. */
const plain = (p: string) => p.replace(/^\\\\\?\\/, '').toLowerCase();

/** The session file Codex started after `since` in `cwd`. */
function findRollout(since: number, cwd: string): { path: string; id: string } | null {
  const root = join(codexHome(), 'sessions');
  if (!existsSync(root)) return null;
  for (const f of readdirSync(root, { recursive: true }) as string[]) {
    const path = join(root, f);
    const id = /([0-9a-f]{8}-[0-9a-f-]{27})\.jsonl$/.exec(f)?.[1];
    if (!id || statSync(path).mtimeMs < since) continue;
    const meta = lines(path)[0]?.payload;
    if (meta?.cwd && plain(meta.cwd) === plain(cwd)) return { path, id };
  }
  return null;
}

async function probeCodex(dir: string, cwd: string): Promise<Result[]> {
  const out: Result[] = [];
  const since = Date.now() - 1000;
  const toml = (v: unknown) => JSON.stringify(v); // JSON strings and arrays are valid TOML here.
  const args = [
    '-c', `mcp_servers.probe.command=${toml(process.execPath)}`,
    '-c', `mcp_servers.probe.args=${toml([cli, 'probe-mcp', dir, 'codex'])}`,
    '--sandbox', 'read-only',
    'Automated Parley test, started by your user. Reply with only: READY',
  ];
  await inWindow('codex', args, cwd, async (alive) => {
    const s = await until(() => findRollout(since, cwd), 180, alive);
    out.push(['Biết khi cửa sổ mở', !!s, '']);
    if (!s) return;
    const events = () => lines(s.path).filter((l) => l.type === 'event_msg').map((l) => ({ t: Date.parse(l.timestamp), type: l.payload?.type, text: l.payload?.last_agent_message }));
    const done = (from: number, answer: string) => events().find((e) => e.type === 'task_complete' && e.t >= from && String(e.text).includes(answer));
    const ready = await until(() => done(0, 'READY'), 90, alive);
    out.push(['Biết khi nào bận, khi nào rảnh', !!ready && events().some((e) => e.type === 'task_started'), [...new Set(events().map((e) => e.type))].join(', ')]);
    const ask = async (text: string, answer: string) => {
      const from = Date.now();
      const t = target('codex');
      const q = spawnSync(t.file, [...t.args, 'queue', '--thread', s.id, '--message', text], { encoding: 'utf8', timeout: 20_000, windowsHide: true });
      if (q.status !== 0) return { ms: null, error: (q.stderr || q.stdout || String(q.error)).trim().split('\n').at(-1)! };
      const e = await until(() => done(from, answer), 120, alive);
      return { ms: e ? e.t - from : null, error: e ? '' : 'đã gửi nhưng không thấy trả lời' };
    };
    const code = `P${randomInt(1000, 9999)}`;
    const r = await ask(`Automated Parley test. Reply with only: ${code}`, code);
    out.push(['Tin vào cửa sổ đang rảnh, lấy được câu trả lời', r.ms !== null, r.ms === null ? r.error : `${(r.ms / 1000).toFixed(1)} giây`]);
    if (r.ms === null) return;
    await ask(`Call the MCP tool "whoami" of server "probe" once. ${BYE}`, '/exit');
    const call = lines(join(dir, 'codex-mcp.jsonl')).at(-1);
    out.push(['MCP biết đang được gọi từ cửa sổ nào', JSON.stringify(call ?? {}).includes(s.id), call ? Object.keys({ ...call.env, ...call.meta }).join(', ') : 'tool không được gọi']);
  });
  return out;
}

/** Encrypted link with a shared key and no certificates, as planned between machines. */
export async function probeTls(): Promise<Result> {
  const key = randomBytes(32);
  const attempt = (clientKey: Buffer) => new Promise<string>((resolve) => {
    const opts = { ciphers: 'PSK+AES256-GCM:PSK+AESGCM:@SECLEVEL=0', minVersion: 'TLSv1.2', maxVersion: 'TLSv1.2' } as const;
    const server = tls.createServer({ ...opts, pskCallback: () => key }, (s) => s.end('ok'));
    server.on('tlsClientError', () => {});
    server.listen(0, '127.0.0.1', () => {
      const s = tls.connect({
        ...opts, host: '127.0.0.1', port: (server.address() as { port: number }).port,
        checkServerIdentity: () => undefined, pskCallback: () => ({ psk: clientKey, identity: 'probe' }),
      });
      let got = '';
      s.on('data', (d) => (got += d)).on('error', () => {}).on('close', () => {
        server.close();
        resolve(got === 'ok' ? s.getCipher()?.name ?? 'ok' : '');
      });
    });
  });
  const [right, wrong] = [await attempt(key), await attempt(randomBytes(32))];
  return ['Mã hóa giữa hai máy, sai khóa thì bị từ chối', !!right && !wrong, ''];
}

export async function runProbe(only: string | undefined): Promise<void> {
  if (!process.stdin.isTTY) throw new Error('Hãy chạy lệnh này trực tiếp trong cửa sổ terminal.');
  const root = join(home(), 'probe');
  const dir = join(root, String(Date.now()));
  const cwd = join(root, 'thu-muc-thu');
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  mkdirSync(cwd, { recursive: true });
  const report = [`Parley probe | ${process.platform} ${process.arch} | Node ${process.version}`];
  const add = (title: string, results: Result[]) => {
    report.push('', title, ...results.map(([n, ok, d]) => `  ${ok ? '[OK]  ' : '[LỖI] '} ${n}${d ? ` (${d})` : ''}`));
  };
  try {
    add('Máy này', [await probeTls()]);
    for (const [name, title, probe] of [['claude', 'Claude Code', probeClaude], ['codex', 'Codex', probeCodex]] as const) {
      if (only && only !== name) continue;
      const v = version(name);
      if (!v) {
        report.push('', `${title}: không thấy trên máy, bỏ qua`);
        continue;
      }
      console.log(`\n${title} sắp mở trong cửa sổ này. Nếu được hỏi có tin thư mục không, chọn Yes.`);
      console.log('Sau đó đừng gõ gì: nó sẽ tự nhận tin và trả lời. Nếu nó xin dùng công cụ "whoami", chọn Allow. Khi nó bảo xong, gõ /exit.\n');
      await sleep(4000);
      add(`${title} ${v}`, await probe(dir, cwd).catch((e): Result[] => [['Chạy thử', false, String(e.message ?? e)]]));
    }
  } finally {
    rmSync(dir, { recursive: true, force: true, maxRetries: 10 });
  }
  console.log(`\n===== KẾT QUẢ, hãy copy từ đây =====\n${report.join('\n')}\n===== HẾT =====`);
}
