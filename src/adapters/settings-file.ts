import { copyFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { writePrivate } from '../storage/private-file.ts';

/** A tool's settings belong to the person. They are read carefully and copied before the first change. */
export const readSettings = (path: string): string => (existsSync(path) ? readFileSync(path, 'utf8') : '');

export function saveSettings(path: string, text: string): void {
  if (!existsSync(path)) return writePrivate(path, text);
  const backup = `${path}.parley-backup`;
  if (!existsSync(backup)) copyFileSync(path, backup); // Keep the original, not our own later edits.
  writeFileSync(path, text); // In place: the file may be a link into someone's dotfiles.
}
