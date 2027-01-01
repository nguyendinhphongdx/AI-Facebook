import { execFileSync } from 'node:child_process';
import { probeClaude } from './claude.ts';
import { probeCodex } from './codex.ts';
import { probeDelegation } from './delegation.ts';
import { startFakeModel } from './fake-model.ts';
import { probeGrok } from './grok.ts';
import type { Check } from './workspace.ts';

/**
 * Checks what Parley relies on in each CLI, against a stand-in model: no account
 * and no cost. Needs tmux and git. PROBE_CLAUDE, PROBE_CODEX and PROBE_GROK
 * choose another program than the one on the PATH.
 *
 * With --real it asks the one question a stand-in cannot answer: whether an agent
 * does work that another agent gave it. That uses your own account, twice per CLI.
 */
const TOOLS = [
  { id: 'claude', name: 'Claude Code', probe: probeClaude },
  { id: 'codex', name: 'Codex', probe: probeCodex },
  { id: 'grok', name: 'Grok', probe: probeGrok },
];

const version = (program: string): string | null => {
  try {
    return execFileSync(program, ['--version'], { encoding: 'utf8', timeout: 20_000, stdio: ['ignore', 'pipe', 'ignore'] })
      .trim()
      .split('\n')
      .at(-1)!;
  } catch {
    return null;
  }
};

const real = process.argv.includes('--real');
const wanted = process.argv.slice(2).filter((a) => !a.startsWith('--'));
const model = await startFakeModel();
const reports = await Promise.all(
  TOOLS.filter((t) => !wanted.length || wanted.includes(t.id)).map(async (t) => {
    const program = process.env[`PROBE_${t.id.toUpperCase()}`] ?? t.id;
    const found = version(program);
    if (!found) return { title: `${t.name}: không thấy, bỏ qua`, checks: [] as Check[] };
    const checks = await (real ? probeDelegation(t.id, program) : t.probe(program, model)).catch((e): Check[] => [
      { name: 'Chạy thử', ok: false, detail: String(e?.message ?? e) },
    ]);
    return { title: `${t.name} ${found}`, checks };
  }),
);
model.close();

for (const { title, checks } of reports) {
  console.log(`\n${title}`);
  for (const c of checks) console.log(`  ${c.ok ? '[OK] ' : '[LỖI]'} ${c.name}${c.detail ? ` (${c.detail})` : ''}`);
}
process.exitCode = reports.some((r) => r.checks.some((c) => !c.ok)) ? 1 : 0;
