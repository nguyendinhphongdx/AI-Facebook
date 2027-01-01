import type { ToolAdapter, TurnLog } from '../adapter.ts';
import type { Scripts } from '../scripts.ts';
import { ClaudeInstaller } from './install.ts';
import { ClaudeWindows } from './windows.ts';

export const createClaude = (scripts: Scripts, turns: TurnLog): ToolAdapter => ({
  id: 'claude',
  name: 'Claude Code',
  installer: new ClaudeInstaller(scripts),
  windows: new ClaudeWindows(turns),
});
