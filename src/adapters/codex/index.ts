import type { ToolAdapter, TurnLog } from '../adapter.ts';
import type { Scripts } from '../scripts.ts';
import { CodexInstaller } from './install.ts';
import { CodexWindows } from './windows.ts';

export const createCodex = (scripts: Scripts, turns: TurnLog): ToolAdapter => ({
  id: 'codex',
  name: 'Codex',
  installer: new CodexInstaller(scripts),
  windows: new CodexWindows(turns),
});
