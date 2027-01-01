import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { FakeModel } from './fake-model.ts';
import { probeParley } from './parley.ts';
import { isRunning, until } from './terminal.ts';
import { type Check, Workspace } from './workspace.ts';

const KEY = 'sk-ant-fake-000000000000000000000000';
const file = (name: string) => fileURLToPath(new URL(name, import.meta.url));
const READ_ONLY = ['--tools', 'Read,Grep,Glob'];

export async function probeClaude(program: string, model: FakeModel): Promise<Check[]> {
  const w = new Workspace(program, {
    ANTHROPIC_BASE_URL: model.url,
    ANTHROPIC_API_KEY: KEY,
    CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1',
    DISABLE_AUTOUPDATER: '1',
  });
  w.env.CLAUDE_CONFIG_DIR = w.config;
  writeFileSync(
    join(w.config, '.claude.json'),
    JSON.stringify({
      hasCompletedOnboarding: true,
      customApiKeyResponses: { approved: [KEY.slice(-20)] },
      projects: { [w.project]: { hasTrustDialogAccepted: true, hasCompletedProjectOnboarding: true } },
      mcpServers: {
        probe: { type: 'stdio', command: process.execPath, args: [file('writer-mcp.cjs'), join(w.project, 'by-mcp')] },
      },
    }),
  );
  try {
    const checks = [...(await headless(w)), ...(await approval(w))];
    rmSync(join(w.config, 'settings.json')); // Parley brings its own hooks.
    return [...checks, ...(await probeParley(w, 'claude', () => w.window('--permission-mode', 'default')))];
  } finally {
    await w.remove();
  }
}

async function headless(w: Workspace): Promise<Check[]> {
  const shell = (...args: string[]) => w.writes('by-shell', '-p', 'RUN: touch by-shell', '--output-format', 'json', ...args);
  const mcp = (...args: string[]) =>
    w.writes('by-mcp', '-p', 'CALL: write_it', '--output-format', 'json', '--allowedTools', 'mcp__probe', ...args);
  const answer = await w.run('-p', 'SAY: hello', '--output-format', 'json', ...READ_ONLY);
  return [
    {
      name: 'Chạy ngầm trả lời được, có giá USD',
      ok: answer.out.includes('ANSWER(hello)') && answer.out.includes('total_cost_usd'),
    },
    { name: 'Đối chứng: chế độ cho sửa thì ghi được file', ok: await shell('--permission-mode', 'acceptEdits') },
    { name: 'Chỉ đọc bằng --tools: không ghi được file', ok: !(await shell(...READ_ONLY, '--permission-mode', 'acceptEdits')) },
    { name: 'Đối chứng: --tools không chặn được MCP tool đã cho phép sẵn', ok: await mcp(...READ_ONLY) },
    { name: 'Thêm --strict-mcp-config thì chặn được', ok: !(await mcp(...READ_ONLY, '--strict-mcp-config')) },
  ];
}

async function approval(w: Workspace): Promise<Check[]> {
  const hook = [{ hooks: [{ type: 'command', command: process.execPath, args: [file('hold-hook.cjs'), w.home], timeout: 600 }] }];
  writeFileSync(join(w.config, 'settings.json'), JSON.stringify({ hooks: { PermissionRequest: hook, Stop: hook } }));
  const decide = (behavior: 'allow' | 'deny') =>
    writeFileSync(
      join(w.home, 'decision'),
      JSON.stringify({
        hookSpecificOutput: {
          hookEventName: 'PermissionRequest',
          decision: { behavior, ...(behavior === 'deny' ? { message: 'NOT-ALLOWED' } : {}) },
        },
      }),
    );
  const events = () => {
    try {
      return readFileSync(join(w.home, 'hook.log'), 'utf8')
        .trim()
        .split('\n')
        .map((l) => l.split(' ') as [string, string]);
    } catch {
      return [];
    }
  };
  const questions = () => events().filter(([e]) => e === 'PermissionRequest');
  const t = w.window('--permission-mode', 'default');
  try {
    await until(() => t.screen().includes('❯'), 15_000);
    const ask = async (name: string) => {
      const before = questions().length;
      await t.type(`RUN: touch ${name}`);
      await until(() => questions().length > before && t.screen().includes('Do you want to proceed?'), 10_000);
      return questions().length > before && t.screen().includes('Do you want to proceed?');
    };
    const both = await ask('remote-yes');
    decide('allow');
    const allowed = !!(await until(() => w.made('remote-yes'), 5000));
    await until(() => events().at(-1)?.[0] === 'Stop', 5000);
    await ask('remote-no');
    decide('deny');
    const denied = !!(await until(() => t.screen().includes('NOT-ALLOWED'), 5000)) && !w.made('remote-no');
    await until(() => events().at(-1)?.[0] === 'Stop', 5000);
    await ask('local-yes');
    await t.answer('Enter');
    const local = !!(await until(() => w.made('local-yes'), 5000));
    await until(() => events().at(-1)?.[0] === 'Stop', 5000);
    return [
      { name: 'Hộp hỏi tại máy vẫn hiện trong lúc chờ từ xa', ok: both },
      { name: 'Cho phép từ xa', ok: allowed },
      { name: 'Từ chối từ xa, kèm lý do', ok: denied },
      { name: 'Trả lời tại máy trong lúc đang chờ từ xa', ok: local },
      {
        name: 'Ghi nhận: hook sau khi đã trả lời tại máy',
        ok: true,
        detail: isRunning(Number(questions().at(-1)?.[1])) ? 'vẫn chạy, Parley phải tự kết thúc nó' : 'được Claude dừng',
      },
    ];
  } finally {
    await t.close();
  }
}
