import { type ChildProcess, spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { appendFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { FakeModel } from './fake-model.ts';
import { until } from './terminal.ts';
import { type Check, Workspace } from './workspace.ts';

export async function probeCodex(program: string, model: FakeModel): Promise<Check[]> {
  const w = new Workspace(program, { FAKE_KEY: 'x' });
  w.env.CODEX_HOME = w.config;
  writeFileSync(
    join(w.config, 'config.toml'),
    `
model = "fake"
model_provider = "fake"
approval_policy = "on-request"
sandbox_mode = "read-only"
[model_providers.fake]
name = "fake"
base_url = "${model.url}/v1"
wire_api = "responses"
env_key = "FAKE_KEY"
[projects.${JSON.stringify(w.project)}]
trust_level = "trusted"
`,
  );
  try {
    const live = await control(w);
    const writer = fileURLToPath(new URL('writer-mcp.cjs', import.meta.url));
    appendFileSync(
      join(w.config, 'config.toml'),
      `[mcp_servers.probe]\ncommand = ${JSON.stringify(process.execPath)}\nargs = ${JSON.stringify([writer, join(w.project, 'by-mcp')])}\n`,
    );
    return [...(await headless(w)), ...live];
  } finally {
    // Codex starts a background server of its own, which would outlive the window.
    await w.run('app-server', 'daemon', 'stop');
    await w.remove();
  }
}

async function headless(w: Workspace): Promise<Check[]> {
  const shell = (mode: string) => w.writes('by-shell', 'exec', '--json', '--sandbox', mode, 'RUN: touch by-shell');
  const mcp = (...args: string[]) => w.writes('by-mcp', 'exec', '--json', ...args, 'CALL: write_it');
  const answer = await w.run('exec', '--json', '--sandbox', 'read-only', 'SAY: hello');
  return [
    { name: 'Chạy ngầm trả lời được', ok: answer.out.includes('ANSWER(hello)'), detail: 'không báo giá USD' },
    { name: 'Đối chứng: workspace-write thì ghi được file', ok: await shell('workspace-write') },
    { name: 'Chỉ đọc bằng --sandbox read-only: không ghi được file', ok: !(await shell('read-only')) },
    {
      name: 'Đối chứng: MCP tool ghi được khi được duyệt sẵn',
      ok: await mcp('--sandbox', 'read-only', '-c', 'mcp_servers.probe.default_tools_approval_mode="approve"'),
    },
    {
      name: 'Tắt MCP server của người dùng thì chặn được',
      ok: !(await mcp(
        '--sandbox',
        'read-only',
        '-c',
        'mcp_servers.probe.default_tools_approval_mode="approve"',
        '-c',
        'mcp_servers.probe.enabled=false',
      )),
    },
  ];
}

/** A second client of the server that the open window already uses. */
class Control {
  readonly received: any[] = [];
  private readonly child: ChildProcess;
  private raw = Buffer.alloc(0);
  private open = false;
  private next = 1;

  constructor(w: Workspace) {
    this.child = spawn(w.program, ['app-server', 'proxy'], { cwd: w.project, env: w.env, stdio: ['pipe', 'pipe', 'ignore'] });
    this.child.stdout!.on('data', (d: Buffer) => this.read(d));
    this.child.stdin!.write(
      `GET / HTTP/1.1\r\nHost: localhost\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Version: 13\r\nSec-WebSocket-Key: ${randomBytes(16).toString('base64')}\r\n\r\n`,
    );
  }

  async connect(): Promise<boolean> {
    if (!(await until(() => this.open, 5000))) return false;
    const hello = await this.call('initialize', { clientInfo: { name: 'parley_probe', title: 'Parley', version: '0' } });
    this.send({ method: 'initialized' });
    return !!hello?.result;
  }
  async call(method: string, params: object): Promise<any> {
    const id = this.next++;
    this.send({ id, method, params });
    return until(() => this.received.find((m) => m.id === id && !m.method), 6000);
  }
  /** Questions the server asks this client. */
  questions(): any[] {
    return this.received.filter((m) => m.method && m.id !== undefined);
  }
  send(message: object): void {
    const body = Buffer.from(JSON.stringify(message));
    const mask = randomBytes(4);
    const head =
      body.length < 126
        ? Buffer.from([0x81, 0x80 | body.length])
        : Buffer.from([0x81, 0xfe, body.length >> 8, body.length & 255]);
    this.child.stdin!.write(Buffer.concat([head, mask, Buffer.from(body.map((b, i) => b ^ mask[i % 4]!))]));
  }
  close(): void {
    this.child.kill();
  }
  private read(data: Buffer): void {
    this.raw = Buffer.concat([this.raw, data]);
    if (!this.open) {
      const end = this.raw.indexOf('\r\n\r\n');
      if (end < 0) return;
      this.open = this.raw.toString('latin1', 0, 12) === 'HTTP/1.1 101';
      this.raw = this.raw.subarray(end + 4);
    }
    while (this.raw.length >= 2) {
      const short = this.raw[1]! & 127;
      const start = short === 126 ? 4 : short === 127 ? 10 : 2;
      if (this.raw.length < start) return;
      const length = short === 126 ? this.raw.readUInt16BE(2) : short === 127 ? Number(this.raw.readBigUInt64BE(2)) : short;
      if (this.raw.length < start + length) return;
      if ((this.raw[0]! & 15) === 1) this.received.push(JSON.parse(this.raw.toString('utf8', start, start + length)));
      this.raw = this.raw.subarray(start + length);
    }
  }
}

async function control(w: Workspace): Promise<Check[]> {
  const t = w.window();
  let c: Control | null = null;
  try {
    await until(() => t.screen().includes('Ask Codex'), 15_000);
    await t.type('SAY: hello');
    await until(() => t.screen().includes('ANSWER(hello)'), 10_000);
    c = new Control(w);
    const connected = await c.connect();
    // The server also holds threads of its own, which cannot be resumed.
    let thread = '';
    for (const id of (await c.call('thread/loaded/list', {}))?.result?.data ?? []) {
      if ((await c.call('thread/resume', { threadId: id }))?.result) thread = id;
    }
    await c.call('turn/start', { threadId: thread, input: [{ type: 'text', text: 'SAY: from-outside', text_elements: [] }] });
    const shown = !!(await until(() => t.screen().includes('ANSWER(from-outside)'), 8000));
    const answered = !!(await until(
      () => c!.received.some((m) => m.method === 'item/completed' && JSON.stringify(m).includes('ANSWER(from-outside)')),
      3000,
    ));

    const dialog = () => t.screen().includes('Would you like to run');
    const ask = async (name: string) => {
      const before = c!.questions().length;
      await until(() => !dialog(), 3000);
      await t.type(`ESCALATE: touch ${name}`);
      await until(() => dialog() && c!.questions().length > before, 10_000);
      return dialog() && c!.questions().length > before;
    };
    const both = await ask('remote-yes');
    c.send({ id: c.questions().at(-1)?.id, result: { decision: 'accept' } });
    const allowed = !!(await until(() => w.made('remote-yes'), 5000));
    await ask('local-yes');
    await t.answer('y');
    const local = !!(await until(() => w.made('local-yes'), 5000));
    await ask('remote-no');
    c.send({ id: c.questions().at(-1)?.id, result: { decision: 'cancel' } });
    const denied = !!(await until(() => !dialog(), 5000)) && !w.made('remote-no');
    return [
      { name: 'Nối được vào tiến trình nền của cửa sổ đang mở', ok: connected && !!thread },
      { name: 'Đưa tin vào cửa sổ, lấy được câu trả lời', ok: shown && answered },
      { name: 'Hộp hỏi hiện cả tại máy lẫn từ xa', ok: both },
      { name: 'Cho phép từ xa', ok: allowed },
      { name: 'Từ chối từ xa', ok: denied },
      { name: 'Trả lời tại máy trong lúc đang chờ từ xa', ok: local },
    ];
  } finally {
    c?.close();
    await t.close();
  }
}
