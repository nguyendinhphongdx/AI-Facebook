import { copyFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

/** The programs that the tools start. Kept outside the package, whose own path changes with every npx run. */
export class Scripts {
  readonly hook: string;
  readonly mcp: string;
  private readonly folder: string;

  constructor(home: string) {
    this.folder = join(home, 'bin');
    this.hook = join(this.folder, 'hook.cjs');
    this.mcp = join(this.folder, 'mcp.cjs');
  }

  refresh(): void {
    mkdirSync(this.folder, { recursive: true });
    for (const [name, target] of [
      ['hook', this.hook],
      ['mcp', this.mcp],
    ] as const) {
      copyFileSync(fileURLToPath(new URL(`../../agent/${name}.cjs`, import.meta.url)), target);
    }
  }
}
