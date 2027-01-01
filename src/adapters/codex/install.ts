import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { run } from '../../platform.ts';
import { PublicError } from '../../protocol/errors.ts';
import type { ToolInstaller, ToolState } from '../adapter.ts';
import type { Scripts } from '../scripts.ts';
import { readSettings, saveSettings } from '../settings-file.ts';
import { codexHome } from './home.ts';

const configPath = () => join(codexHome(), 'config.toml');
const BEGIN = '# >>> parley (added by Parley, removed with "parley disconnect")';
const END = '# <<< parley';

export class CodexInstaller implements ToolInstaller {
  private readonly scripts: Scripts;
  constructor(scripts: Scripts) {
    this.scripts = scripts;
  }

  async state(): Promise<ToolState> {
    return {
      tool: 'codex',
      name: 'Codex',
      installed: (await run('codex', ['--version'])).ok,
      connected: readSettings(configPath()).includes(BEGIN),
      changes: [`${configPath()}: MCP server parley`, 'File cũ được sao lưu trước'],
    };
  }
  async connect(): Promise<void> {
    this.scripts.refresh();
    const rest = stripBlock(readSettings(configPath()));
    if (/^\s*\[mcp_servers\.("?)parley\1[\].]/m.test(rest)) {
      throw new PublicError('codex_exists', `${configPath()} đã có một MCP server tên parley. Hãy đổi tên hoặc xóa nó trước.`);
    }
    // JSON strings are valid TOML strings. A table at the end cannot affect what is above it.
    const block = [
      BEGIN,
      '[mcp_servers.parley]',
      `command = ${JSON.stringify(process.execPath)}`,
      `args = ${JSON.stringify([this.scripts.mcp, 'codex'])}`,
      'default_tools_approval_mode = "approve"',
      'tool_timeout_sec = 60',
      END,
      '',
    ].join('\n');
    saveSettings(configPath(), `${rest.trimEnd()}${rest.trim() ? '\n\n' : ''}${block}`);
  }
  async disconnect(): Promise<void> {
    if (existsSync(configPath())) saveSettings(configPath(), stripBlock(readSettings(configPath())));
  }
  /** Its entry only names a script, which is refreshed for all tools. */
  refresh(): void {
    this.scripts.refresh();
  }
}

export function stripBlock(toml: string): string {
  const from = toml.indexOf(BEGIN);
  const to = toml.indexOf(END, from);
  if (from < 0 || to < 0) return toml;
  const rest = `${toml.slice(0, from).trimEnd()}\n${toml.slice(to + END.length).replace(/^\r?\n/, '')}`;
  return rest.trim() ? rest : '';
}
