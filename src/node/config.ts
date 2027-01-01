import { randomBytes, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { homedir, hostname } from 'node:os';
import { join } from 'node:path';
import { writePrivate } from '../storage/private-file.ts';

export interface HubPlace {
  id: string;
  name: string;
  address?: string;
  /** False from choosing it until being let in. Older files do not say, and were in. */
  joined?: boolean;
}

export interface Config {
  id: string;
  name: string;
  /** Derived from the shared password, hex. Empty until the machine is set up. */
  groupKey: string;
  /** The machine that keeps the messages. `id` is empty while only its address is known. */
  hub: HubPlace | null;
  /** This machine keeps the messages, but has handed them out for another one to take over. */
  moving: boolean;
  /** This machine's own key, once the hub's person let it in. Hex. */
  deviceKey: string;
  /** Addresses typed by hand, for networks that block discovery. */
  peers: string[];
  /** Protects the local page, hooks and MCP on 127.0.0.1. */
  token: string;
}

export const defaultHome = () => process.env.PARLEY_HOME ?? join(homedir(), '.parley');

export function loadConfig(home: string): Config {
  const fresh: Config = {
    id: randomUUID(),
    name: hostname().replace(/\.local$/, ''),
    groupKey: '',
    hub: null,
    moving: false,
    deviceKey: '',
    peers: [],
    token: randomBytes(32).toString('base64url'),
  };
  let raw: string;
  try {
    raw = readFileSync(join(home, 'config.json'), 'utf8');
  } catch {
    saveConfig(home, fresh);
    return fresh;
  }
  // A damaged file must not silently become a new identity.
  return { ...fresh, ...JSON.parse(raw) };
}

export const saveConfig = (home: string, c: Config) => writePrivate(join(home, 'config.json'), JSON.stringify(c, null, 2));
