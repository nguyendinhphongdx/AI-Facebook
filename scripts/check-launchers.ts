// Starts the real CLIs the way the bridge does on Windows.
import { execFileSync } from 'node:child_process';
import { resolveCommand } from '../src/adapters.ts';

for (const name of ['codex', 'claude']) {
  const { file, args } = resolveCommand(name);
  console.log(name, file, args, execFileSync(file, [...args, '--version'], { encoding: 'utf8' }).trim());
}
