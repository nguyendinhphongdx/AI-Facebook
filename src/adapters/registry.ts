import type { ToolAdapter, TurnLog } from './adapter.ts';
import { createClaude } from './claude/index.ts';
import { createCodex } from './codex/index.ts';
import type { Scripts } from './scripts.ts';

/** The only place that lists the tools. A new one is a folder beside these and a line here. */
export const createAdapters = (scripts: Scripts, turns: TurnLog): ToolAdapter[] => [
  createClaude(scripts, turns),
  createCodex(scripts, turns),
];
