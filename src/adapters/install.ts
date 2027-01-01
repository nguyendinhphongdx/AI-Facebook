import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Tool } from '../hub/store.ts';
import { writePrivate } from '../node/config.ts';
import { run } from '../platform.ts';
import { PublicError } from '../protocol/rpc.ts';
import { codexHome } from './codex.ts';

const claudeSettings = () => join(process.env.CLAUDE_CONFIG_DIR ?? join(homedir(), '.claude'), 'settings.json');
const codexConfig = () => join(codexHome(), 'config.toml');
const BEGIN = '# >>> parley (added by Parley, removed with "parley disconnect")';
const END = '# <<< parley';
const PERMISSION = 'mcp__parley';

export interface ToolState {
  tool: Tool;
  name: string;
  installed: boolean;
  connected: boolean;
  /** What connecting changes, for the person to read first. */
  changes: string[];
}

export class Installer {
  private readonly hook: string;
  private readonly mcp: string;

  constructor(home: string) {
    this.hook = join(home, 'bin', 'hook.cjs');
    this.mcp = join(home, 'bin', 'mcp.cjs');
  }

  /** Kept outside the package, whose own path changes with every npx run. */
  refreshScripts(): void {
    mkdirSync(dirname(this.hook), { recursive: true });
    for (const target of [this.hook, this.mcp]) {
      copyFileSync(fileURLToPath(new URL(`../../agent/${target === this.hook ? 'hook' : 'mcp'}.cjs`, import.meta.url)), target);
    }
  }

  async state(): Promise<ToolState[]> {
    const [claude, codex] = await Promise.all([run('claude', ['--version']), run('codex', ['--version'])]);
    return [
      {
        tool: 'claude',
        name: 'Claude Code',
        installed: claude.ok,
        connected: this.claudeConnected(),
        changes: [
          `${claudeSettings()}: 6 hook, cho phép công cụ parley`,
          'claude mcp add: MCP server parley',
          'File cũ được sao lưu trước',
        ],
      },
      {
        tool: 'codex',
        name: 'Codex',
        installed: codex.ok,
        connected: read(codexConfig()).includes(BEGIN),
        changes: [`${codexConfig()}: MCP server parley`, 'File cũ được sao lưu trước'],
      },
    ];
  }

  async connect(tool: Tool): Promise<void> {
    this.refreshScripts();
    if (tool === 'claude') await this.connectClaude();
    else this.connectCodex();
  }
  async disconnect(tool: Tool): Promise<void> {
    if (tool === 'claude') {
      const settings = this.claudeSettings();
      this.stripClaude(settings);
      if (existsSync(claudeSettings())) save(claudeSettings(), JSON.stringify(settings, null, 2) + '\n');
      await run('claude', ['mcp', 'remove', '--scope', 'user', 'parley']);
    } else if (existsSync(codexConfig())) {
      save(codexConfig(), stripBlock(read(codexConfig())));
    }
  }

  private claudeConnected(): boolean {
    try {
      return JSON.stringify(this.claudeSettings().hooks ?? {}).includes(JSON.stringify(this.hook));
    } catch {
      return false;
    }
  }
  private claudeSettings(): any {
    const raw = read(claudeSettings());
    if (!raw.trim()) return {};
    try {
      const v = JSON.parse(raw);
      if (v && typeof v === 'object' && !Array.isArray(v)) return v;
    } catch {
      // Reported below. Never overwrite a file that cannot be understood.
    }
    throw new PublicError('bad_settings', `Không đọc được ${claudeSettings()}. Hãy sửa file này trước.`);
  }
  private stripClaude(settings: any): void {
    for (const [event, groups] of Object.entries<any>(settings.hooks ?? {})) {
      if (!Array.isArray(groups)) continue;
      const kept = groups
        .map((g) => ({ g, hooks: Array.isArray(g?.hooks) ? g.hooks.filter((h: any) => !h?.args?.includes?.(this.hook)) : null }))
        .filter(({ g, hooks }) => hooks === null || hooks.length > 0 || g.hooks.length === 0)
        .map(({ g, hooks }) => (hooks === null ? g : { ...g, hooks }));
      if (kept.length) settings.hooks[event] = kept;
      else delete settings.hooks[event];
    }
    if (settings.hooks && !Object.keys(settings.hooks).length) delete settings.hooks;
    if (Array.isArray(settings.permissions?.allow)) {
      settings.permissions.allow = settings.permissions.allow.filter((p: unknown) => p !== PERMISSION);
      if (!settings.permissions.allow.length) delete settings.permissions.allow;
      if (!Object.keys(settings.permissions).length) delete settings.permissions;
    }
  }
  /** Bring our own entries up to date after an update. Does nothing where Parley is not connected. */
  refresh(): void {
    this.refreshScripts();
    if (!this.claudeConnected()) return;
    const settings = this.claudeSettings();
    const before = JSON.stringify(settings);
    this.addClaude(settings);
    if (JSON.stringify(settings) !== before) save(claudeSettings(), JSON.stringify(settings, null, 2) + '\n');
  }
  private addClaude(settings: any): void {
    this.stripClaude(settings);
    settings.hooks ??= {};
    const hook = { type: 'command', command: process.execPath, args: [this.hook] };
    const add = (event: string, h: object) => (settings.hooks[event] ??= []).push({ hooks: [h] });
    const wait = { ...hook, asyncRewake: true, timeout: 86_400 };
    add('SessionStart', wait);
    add('Stop', wait);
    add('UserPromptSubmit', { ...hook, timeout: 5 });
    add('PermissionRequest', { ...hook, timeout: 5 });
    add('Interrupt', { ...hook, timeout: 5 });
    add('SessionEnd', { ...hook, timeout: 5 });
    settings.permissions ??= {};
    settings.permissions.allow = [...(settings.permissions.allow ?? []), PERMISSION];
  }
  private async connectClaude(): Promise<void> {
    const settings = this.claudeSettings(); // Read first: a broken file must stop everything.
    this.addClaude(settings);
    await run('claude', ['mcp', 'remove', '--scope', 'user', 'parley']);
    const added = await run('claude', ['mcp', 'add', '--scope', 'user', 'parley', '--', process.execPath, this.mcp, 'claude']);
    if (!added.ok) throw new PublicError('claude_mcp', `Claude Code không nhận MCP server: ${added.out.slice(0, 200)}`);
    save(claudeSettings(), JSON.stringify(settings, null, 2) + '\n');
  }
  private connectCodex(): void {
    const rest = stripBlock(read(codexConfig()));
    if (/^\s*\[mcp_servers\.("?)parley\1[\].]/m.test(rest)) {
      throw new PublicError('codex_exists', `${codexConfig()} đã có một MCP server tên parley. Hãy đổi tên hoặc xóa nó trước.`);
    }
    // JSON strings are valid TOML strings. A table at the end cannot affect what is above it.
    const block = [
      BEGIN,
      '[mcp_servers.parley]',
      `command = ${JSON.stringify(process.execPath)}`,
      `args = ${JSON.stringify([this.mcp, 'codex'])}`,
      'default_tools_approval_mode = "approve"',
      'tool_timeout_sec = 60',
      END,
      '',
    ].join('\n');
    save(codexConfig(), `${rest.trimEnd()}${rest.trim() ? '\n\n' : ''}${block}`);
  }
}

const read = (path: string) => (existsSync(path) ? readFileSync(path, 'utf8') : '');

export function stripBlock(toml: string): string {
  const from = toml.indexOf(BEGIN);
  const to = toml.indexOf(END, from);
  if (from < 0 || to < 0) return toml;
  const rest = toml.slice(0, from).trimEnd() + '\n' + toml.slice(to + END.length).replace(/^\r?\n/, '');
  return rest.trim() ? rest : '';
}

function save(path: string, text: string): void {
  if (existsSync(path)) {
    const backup = `${path}.parley-backup`;
    if (!existsSync(backup)) copyFileSync(path, backup); // Keep the original, not our own later edits.
    writeFileSync(path, text); // In place: the file may be a link into someone's dotfiles.
  } else {
    writePrivate(path, text);
  }
}
