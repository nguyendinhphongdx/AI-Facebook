import { HUMAN } from '../../protocol/model.ts';

/** The name an agent goes by: that of its folder, in letters that are easy to type after an @. */
export function freeHandle(cwd: string, taken: (handle: string) => boolean): string {
  const folder = cwd.split(/[\\/]/).filter(Boolean).at(-1) ?? '';
  const base =
    folder
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[đĐ]/g, 'd')
      .toLowerCase()
      .replace(/[^a-z0-9_-]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 40) || 'du-an';
  for (let n = 1; ; n++) {
    const handle = n === 1 ? base : `${base}-${n}`;
    if (handle !== HUMAN && !taken(handle)) return handle;
  }
}
