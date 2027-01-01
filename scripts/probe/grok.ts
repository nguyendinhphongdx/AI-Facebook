import { type ChildProcess, spawn } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import type { FakeModel } from './fake-model.ts';
import { until } from './terminal.ts';
import { type Check, Workspace } from './workspace.ts';

const READ_ONLY = ['--tools', 'read_file,grep,list_dir'];

export async function probeGrok(program: string, model: FakeModel): Promise<Check[]> {
  const w = new Workspace(program, {});
  w.env.GROK_HOME = w.config;
  const writer = fileURLToPath(new URL('writer-mcp.cjs', import.meta.url));
  writeFileSync(
    join(w.config, 'config.toml'),
    `
[cli]
auto_update = false
use_leader = true
[models]
default = "fake"
[model.fake]
model = "fake"
base_url = "${model.url}/v1"
api_key = "x"
api_backend = "chat_completions"
context_window = 128000
[mcp_servers.probe]
command = ${JSON.stringify(process.execPath)}
args = ${JSON.stringify([writer, join(w.project, 'by-mcp')])}
`,
  );
  try {
    return [...(await headless(w)), ...(await control(w))];
  } finally {
    await w.run('leader', 'kill');
    await w.remove();
  }
}

async function headless(w: Workspace): Promise<Check[]> {
  const shell = (...args: string[]) => w.writes('by-shell', '-p', 'RUN: touch by-shell', '--output-format', 'json', ...args);
  const mcp = (...args: string[]) =>
    w.writes('by-mcp', '-p', 'CALL: write_it', '--output-format', 'json', '--always-approve', ...args);
  const answer = await w.run('-p', 'SAY: hello', '--output-format', 'json', ...READ_ONLY);
  return [
    {
      name: 'Chạy ngầm trả lời được',
      ok: answer.out.includes('ANSWER(hello)'),
      detail: 'có giá USD khi máy chủ của model báo đủ',
    },
    {
      name: 'Ghi nhận: --permission-mode plan khi chạy ngầm',
      ok: true,
      detail: (await shell('--permission-mode', 'plan')) ? 'VẪN ghi được file, không dùng làm chỉ đọc' : 'không ghi được file',
    },
    { name: 'Chỉ đọc bằng --tools: không ghi được file', ok: !(await shell(...READ_ONLY, '--always-approve')) },
    { name: 'Đối chứng: --tools không chặn được MCP tool', ok: await mcp(...READ_ONLY) },
    { name: 'Thêm --deny MCPTool(*) thì chặn được', ok: !(await mcp(...READ_ONLY, '--deny', 'MCPTool(*)')) },
  ];
}

/** A second client of the process that the open window already uses, over ACP. */
class Control {
  readonly received: any[] = [];
  private readonly child: ChildProcess;
  private next = 1;

  constructor(w: Workspace) {
    this.child = spawn(w.program, ['agent', '--leader', 'stdio'], {
      cwd: w.project,
      env: w.env,
      stdio: ['pipe', 'pipe', 'ignore'],
    });
    createInterface({ input: this.child.stdout! }).on('line', (line) => {
      try {
        this.received.push(JSON.parse(line));
      } catch {
        // Not a message.
      }
    });
  }
  async call(method: string, params: object): Promise<any> {
    const id = this.next++;
    this.send({ id, method, params });
    return until(() => this.received.find((m) => m.id === id && !m.method), 8000);
  }
  questions(): any[] {
    return this.received.filter((m) => m.method === 'session/request_permission');
  }
  /** Answer the newest question with one of the choices it offers. */
  choose(kind: 'allow_once' | 'reject_once'): void {
    const q = this.questions().at(-1);
    const option = q?.params.options.find((o: any) => o.kind === kind);
    if (option) this.send({ id: q.id, result: { outcome: { outcome: 'selected', optionId: option.optionId } } });
  }
  close(): void {
    this.child.kill();
  }
  private send(message: object): void {
    this.child.stdin!.write(JSON.stringify({ jsonrpc: '2.0', ...message }) + '\n');
  }
}

async function control(w: Workspace): Promise<Check[]> {
  const t = w.window();
  let c: Control | null = null;
  try {
    await until(() => t.screen().includes('Do you trust'), 15_000);
    t.press('y');
    await until(() => !t.screen().includes('Do you trust'), 5000);
    await t.type('SAY: hello');
    await until(() => t.screen().includes('ANSWER(hello)'), 10_000);
    const session = JSON.parse(readFileSync(join(w.config, 'active_sessions.json'), 'utf8'))[0]?.session_id;
    c = new Control(w);
    await c.call('initialize', { protocolVersion: 1, clientCapabilities: {} });
    const joined = await c.call('session/load', { sessionId: session, cwd: w.project, mcpServers: [] });
    await c.call('session/prompt', { sessionId: session, prompt: [{ type: 'text', text: 'SAY: from-outside' }] });
    const shown = !!(await until(() => t.screen().includes('ANSWER(from-outside)'), 8000));
    const answered = c.received.some((m) => JSON.stringify(m.params?.update ?? '').includes('from-outside'));

    const dialog = () => t.screen().includes('Yes, proceed');
    const ask = async (name: string) => {
      const before = c!.questions().length;
      await until(() => !dialog(), 3000);
      // Harmless things are not asked about. Reaching the network is, even when nobody is there.
      await t.type(`RUN: touch ${name}; curl -m 1 http://127.0.0.1:1/`);
      await until(() => dialog() && c!.questions().length > before, 10_000);
      return dialog() && c!.questions().length > before;
    };
    const both = await ask('remote-yes');
    c.choose('allow_once');
    const allowed = !!(await until(() => w.made('remote-yes'), 5000));
    await ask('remote-no');
    c.choose('reject_once');
    const denied = !!(await until(() => !dialog(), 5000)) && !w.made('remote-no');
    await ask('local-yes');
    await t.answer('Enter');
    const local = !!(await until(() => w.made('local-yes'), 5000));
    return [
      { name: 'Nối được vào tiến trình của cửa sổ đang mở (use_leader)', ok: !!joined?.result },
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
