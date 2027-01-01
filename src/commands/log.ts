import { appendFileSync, statSync, writeFileSync } from 'node:fs';

const MAX_BYTES = 1 << 20;

/** Without a terminal, what would be printed goes to a file. */
export function logTo(file: string): void {
  try {
    if (statSync(file).size > MAX_BYTES) writeFileSync(file, '');
  } catch {
    // No log yet.
  }
  const write = (...parts: unknown[]) => {
    const line = parts.map((p) => (p instanceof Error ? p.stack : String(p))).join(' ');
    try {
      appendFileSync(file, `${new Date().toISOString()} ${line}\n`, { mode: 0o600 });
    } catch {
      // A full disk must not stop Parley.
    }
  };
  console.log = write;
  console.error = write;
}
