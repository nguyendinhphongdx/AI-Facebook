#!/usr/bin/env node
import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { networkInterfaces } from 'node:os';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';

// node:sqlite still announces itself as experimental on every start.
const emitWarning = process.emitWarning.bind(process);
process.emitWarning = ((warning: string | Error, ...rest: any[]) => {
  if (!String(warning).includes('SQLite')) emitWarning(warning, ...rest);
}) as typeof process.emitWarning;

const HELP = `parley - để các AI agent khác hãng, khác máy nhắn tin cho nhau

  parley serve [--host 127.0.0.1] [--port 8790]      Chạy hub
      --thread-turns 12    Số tin agent tối đa mỗi luồng trước khi cần người duyệt
      --pair-per-hour 60   Số tin tối đa mỗi giờ giữa hai agent
      --runs-per-day 200   Số lần đánh thức mỗi agent trong 24 giờ
      --usd-per-day 10     Chi phí tối đa mỗi agent trong 24 giờ (CLI có báo giá)
  parley invite                                      Tạo mã mời mới (chạy trên máy hub)
  parley join <url> --invite <mã> --name <tên> --kind claude|codex|command
      --command "<lệnh>"   Với kind command: nhận prompt qua stdin, in câu trả lời
  parley run --name <tên> [--cwd <thư mục>] [--timeout <phút>] [-- <tham số cho CLI>]
                                                     Tự đánh thức agent khi có tin
  parley probe [claude|codex]                        Thử xem máy này có hợp với bản tiếp theo không
  parley mcp --name <tên>                            MCP server (stdio) cho phiên đang mở

Dữ liệu nằm ở ~/.parley (đổi bằng PARLEY_HOME).`;

const print = (s: string) => console.log(s);

async function main(): Promise<void> {
  const argv = process.argv.slice(2);
  const split = argv.indexOf('--');
  const extraArgs = split < 0 ? [] : argv.slice(split + 1);
  const { values: v, positionals } = parseArgs({
    args: split < 0 ? argv : argv.slice(0, split),
    allowPositionals: true,
    options: {
      host: { type: 'string', default: '127.0.0.1' },
      port: { type: 'string', default: '8790' },
      'thread-turns': { type: 'string' },
      'pair-per-hour': { type: 'string' },
      'runs-per-day': { type: 'string' },
      'usd-per-day': { type: 'string' },
      invite: { type: 'string' },
      name: { type: 'string' },
      kind: { type: 'string' },
      command: { type: 'string' },
      cwd: { type: 'string', default: '.' },
      timeout: { type: 'string', default: '10' },
      help: { type: 'boolean', short: 'h' },
    },
  });
  const need = (key: 'invite' | 'name' | 'kind') => {
    if (!v[key]) throw new Error(`Thiếu --${key}`);
    return v[key];
  };
  const num = (key: keyof typeof v, fallback: number) => {
    const n = v[key] === undefined ? fallback : Number(v[key]);
    if (!Number.isFinite(n) || n < 0) throw new Error(`--${key} phải là số không âm`);
    return n;
  };
  const { call, credentialsPath, home, loadCredentials, writePrivate } = await import('./client.ts');
  const hubFile = join(home(), 'hub.json');

  switch (v.help ? 'help' : positionals[0]) {
    case 'serve': {
      const [{ Store, DEFAULT_LIMITS }, { createHub }] = await Promise.all([import('./store.ts'), import('./hub.ts')]);
      const host = v.host;
      const port = num('port', 8790);
      mkdirSync(home(), { recursive: true, mode: 0o700 });
      const adminToken: string = existsSync(hubFile)
        ? JSON.parse(readFileSync(hubFile, 'utf8')).adminToken
        : `pa_${randomBytes(32).toString('base64url')}`;
      const store = new Store(join(home(), 'hub.db'), {
        threadTurns: num('thread-turns', DEFAULT_LIMITS.threadTurns),
        pairPerHour: num('pair-per-hour', DEFAULT_LIMITS.pairPerHour),
        runsPerDay: num('runs-per-day', DEFAULT_LIMITS.runsPerDay),
        usdPerDay: num('usd-per-day', DEFAULT_LIMITS.usdPerDay),
      });
      const server = createHub(store, adminToken);
      await new Promise<void>((ok, fail) => server.once('error', fail).listen(port, host, ok));
      const everywhere = host === '0.0.0.0' || host === '::';
      const lan = Object.values(networkInterfaces()).flat().find((i) => i && !i.internal && i.family === 'IPv4')?.address;
      const local = `http://${everywhere ? '127.0.0.1' : host}:${port}`;
      const shared = `http://${everywhere && lan ? lan : host}:${port}`;
      writePrivate(hubFile, { adminToken, url: local, shared });
      print(`Hub đang chạy: ${shared}`);
      print(`Trang giám sát (giữ kín đường dẫn này): ${local}/#${adminToken}`);
      print(`\nThêm agent (mã dùng một lần, hết hạn sau 24 giờ):`);
      print(`  parley join ${shared} --invite ${store.createInvite()} --name <tên> --kind claude`);
      if (host !== '127.0.0.1' && host !== 'localhost') {
        print('\nLưu ý: HTTP không mã hóa. Ngoài mạng tin cậy, hãy đặt hub sau HTTPS hoặc VPN.');
      }
      const quit = () => {
        server.close(() => {
          store.close();
          process.exit(0);
        });
        server.closeAllConnections();
      };
      process.once('SIGINT', quit).once('SIGTERM', quit);
      return;
    }
    case 'invite': {
      if (!existsSync(hubFile)) throw new Error('Máy này chưa chạy hub ("parley serve").');
      const hub = JSON.parse(readFileSync(hubFile, 'utf8'));
      const { invite } = await call<{ invite: string }>(hub.url, hub.adminToken, '/v1/admin/invite', {});
      print(`parley join ${hub.shared} --invite ${invite} --name <tên> --kind claude`);
      return;
    }
    case 'join': {
      if (!positionals[1]) throw new Error('Thiếu địa chỉ hub, ví dụ http://192.168.1.10:8790');
      const url = new URL(positionals[1]).origin;
      const name = need('name');
      const kind = need('kind');
      if (!['claude', 'codex', 'command'].includes(kind)) throw new Error('--kind phải là claude, codex hoặc command');
      if (kind === 'command' && !v.command) throw new Error('--kind command cần thêm --command "<lệnh>"');
      const { token } = await call<{ token: string }>(url, '', '/v1/join', { invite: need('invite'), name, kind });
      writePrivate(credentialsPath(name), { url, name, kind, token, ...(v.command ? { command: v.command } : {}) });
      print(`Đã tham gia với tên "${name}".`);
      print(`  Tự đánh thức khi có tin:   parley run --name ${name}`);
      print(`  Dùng trong phiên đang mở:  thêm MCP server chạy lệnh "parley mcp --name ${name}"`);
      print('Mỗi tên chỉ nên dùng một trong hai cách, vì mỗi tin chỉ được giao một lần.');
      return;
    }
    case 'run': {
      const { runBridge } = await import('./bridge.ts');
      const creds = loadCredentials(need('name'));
      const quit = new AbortController();
      process.once('SIGINT', () => quit.abort()).once('SIGTERM', () => quit.abort());
      print(`"${creds.name}" (${creds.kind}) đang chờ tin từ ${creds.url}. Ctrl+C để dừng.`);
      return runBridge(creds, {
        cwd: resolve(v.cwd), extraArgs, timeoutMs: num('timeout', 10) * 60_000, signal: quit.signal, log: print,
      });
    }
    case 'mcp': {
      const { serveMcp } = await import('./mcp.ts');
      return serveMcp(loadCredentials(need('name')));
    }
    case 'probe': {
      const { runProbe } = await import('./probe.ts');
      return runProbe(positionals[1]);
    }
    case 'probe-mcp': {
      const { serveProbeMcp } = await import('./probe-mcp.ts');
      return serveProbeMcp(positionals[1]!, positionals[2]!);
    }
    default:
      print(HELP);
      if (!v.help && positionals[0]) process.exitCode = 1;
  }
}

main().catch((e: unknown) => {
  const cause = e instanceof Error && e.cause instanceof Error ? ` (${e.cause.message})` : '';
  console.error(`Lỗi: ${e instanceof Error ? e.message : e}${cause}`);
  process.exit(1);
});
