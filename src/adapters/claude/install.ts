import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { run } from '../../platform.ts';
import { PublicError } from '../../protocol/errors.ts';
import type { ToolInstaller, ToolState } from '../adapter.ts';
import type { Foreign } from '../foreign.ts';
import type { Scripts } from '../scripts.ts';
import { readSettings, saveSettings } from '../settings-file.ts';

const settingsPath = () => join(process.env.CLAUDE_CONFIG_DIR ?? join(homedir(), '.claude'), 'settings.json');
const PERMISSION = 'mcp__parley';

export class ClaudeInstaller implements ToolInstaller {
  private readonly scripts: Scripts;
  constructor(scripts: Scripts) {
    this.scripts = scripts;
  }

  async state(): Promise<ToolState> {
    return {
      tool: 'claude',
      name: 'Claude Code',
      installed: (await run('claude', ['--version'])).ok,
      connected: this.connected(),
      changes: [
        `${settingsPath()}: 6 hook, cho phép công cụ parley`,
        'claude mcp add: MCP server parley',
        'File cũ được sao lưu trước',
      ],
    };
  }
  async connect(): Promise<void> {
    this.scripts.refresh();
    const settings = this.read(); // First: a broken file must stop everything.
    this.add(settings);
    await run('claude', ['mcp', 'remove', '--scope', 'user', 'parley']);
    const added = await run('claude', [
      'mcp',
      'add',
      '--scope',
      'user',
      'parley',
      '--',
      process.execPath,
      this.scripts.mcp,
      'claude',
    ]);
    if (!added.ok) throw new PublicError('claude_mcp', `Claude Code không nhận MCP server: ${added.out.slice(0, 200)}`);
    this.write(settings);
  }
  async disconnect(): Promise<void> {
    const settings = this.read();
    this.strip(settings);
    if (existsSync(settingsPath())) this.write(settings);
    await run('claude', ['mcp', 'remove', '--scope', 'user', 'parley']);
  }
  refresh(): void {
    this.scripts.refresh();
    if (!this.connected()) return;
    const settings = this.read();
    const before = JSON.stringify(settings);
    this.add(settings);
    if (JSON.stringify(settings) !== before) this.write(settings);
  }

  private connected(): boolean {
    try {
      return JSON.stringify(this.read().hooks ?? {}).includes(JSON.stringify(this.scripts.hook));
    } catch {
      return false;
    }
  }
  private read(): Foreign {
    const raw = readSettings(settingsPath());
    if (!raw.trim()) return {};
    try {
      const v = JSON.parse(raw);
      if (v && typeof v === 'object' && !Array.isArray(v)) return v;
    } catch {
      // Reported below. Never overwrite a file that cannot be understood.
    }
    throw new PublicError('bad_settings', `Không đọc được ${settingsPath()}. Hãy sửa file này trước.`);
  }
  private write(settings: Foreign): void {
    saveSettings(settingsPath(), `${JSON.stringify(settings, null, 2)}\n`);
  }

  private add(settings: Foreign): void {
    this.strip(settings);
    settings.hooks ??= {};
    const hook = { type: 'command', command: process.execPath, args: [this.scripts.hook] };
    const wait = { ...hook, asyncRewake: true, timeout: 86_400 };
    const quick = { ...hook, timeout: 5 };
    for (const [event, h] of [
      ['SessionStart', wait],
      ['Stop', wait],
      ['UserPromptSubmit', quick],
      ['PermissionRequest', quick],
      ['Interrupt', quick],
      ['SessionEnd', quick],
    ] as const) {
      settings.hooks[event] = [...(settings.hooks[event] ?? []), { hooks: [h] }];
    }
    settings.permissions ??= {};
    settings.permissions.allow = [...(settings.permissions.allow ?? []), PERMISSION];
  }
  /** Takes out our entries, and what is empty without them. */
  private strip(settings: Foreign): void {
    const isOurs = (h: Foreign) => h?.args?.includes?.(this.scripts.hook);
    for (const [event, groups] of Object.entries<Foreign>(settings.hooks ?? {})) {
      if (!Array.isArray(groups)) continue;
      const kept = groups.flatMap((g) => {
        if (!Array.isArray(g?.hooks) || !g.hooks.some(isOurs)) return [g];
        const hooks = g.hooks.filter((h: Foreign) => !isOurs(h));
        return hooks.length ? [{ ...g, hooks }] : [];
      });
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
}
