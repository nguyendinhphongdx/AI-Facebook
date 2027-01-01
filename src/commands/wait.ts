export const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

export async function until<T>(fn: () => Promise<T | null>, ms: number): Promise<T | null> {
  for (const end = Date.now() + ms; Date.now() < end; await wait(250)) {
    const v = await fn();
    if (v) return v;
  }
  return null;
}
