import type { Migration } from '../../storage/migrate.ts';
import { up as group } from './001-group.ts';
import { up as trace } from './002-trace.ts';

export const MIGRATIONS: readonly Migration[] = [group, trace];
