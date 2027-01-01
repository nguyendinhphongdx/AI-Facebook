import type { ToolState } from '../adapters/adapter.ts';
import type { Daemon } from '../node/daemon.ts';
import { type Input, isForPeople, type Method } from '../protocol/contract.ts';
import { PublicError } from '../protocol/errors.ts';
import type { GroupState } from '../protocol/model.ts';
import { boolean, object, optional, type Schema, string } from '../protocol/schema.ts';

/** What only the running program can do for itself. */
export interface System {
  state(): Promise<SystemState>;
  setAutostart(on: boolean): Promise<void>;
  quit(): void;
}
export interface SystemState {
  build: string;
  background: boolean;
  autostart: boolean;
}

export type PageState = ReturnType<Daemon['status']> & {
  /** Null while the machine that keeps the messages cannot be reached. */
  group: GroupState | null;
};

interface LocalCommand {
  input: Schema<unknown>;
  run(input: unknown): unknown;
}
const local = <In>(input: Schema<In>, run: (input: In) => unknown): LocalCommand => ({ input, run: run as LocalCommand['run'] });
const nothing = object({});
const address = string({ max: 200 });
const path = string({ min: 1, max: 4096 });

/**
 * What the page on this machine may ask. The first kind concerns this machine
 * alone and never leaves it. Everything else goes to the hub, which decides.
 */
export function createPageApi(daemon: Daemon, system?: System): (method: string, input: unknown) => Promise<unknown> {
  const adapter = (id: string) => {
    const found = daemon.adapters.find((a) => a.id === id);
    if (!found) throw new PublicError('unknown_tool', 'Parley không biết công cụ này.');
    return found;
  };
  const commands: Record<string, LocalCommand> = {
    state: local(nothing, async (): Promise<PageState> => ({ ...daemon.status(), group: await daemon.groupState() })),
    tools: local(nothing, (): Promise<ToolState[]> => Promise.all(daemon.adapters.map((a) => a.installer.state()))),
    'setup.group': local(object({ name: string(), password: string() }), (p) => daemon.setGroup(p.name, p.password)),
    'setup.hub': local(object({ self: optional(boolean), id: optional(string()), address: optional(address) }), (p) =>
      daemon.chooseHub(p),
    ),
    'setup.invite': local(object({ name: optional(string()), address, code: string({ max: 50 }) }), (p) => daemon.joinInvited(p)),
    'hub.backup': local(object({ file: path }), (p) => daemon.exportTo(p.file)),
    'hub.move': local(object({ file: path }), (p) => daemon.exportTo(p.file, true)),
    'hub.resume': local(nothing, () => daemon.cancelMove()),
    'setup.peer': local(object({ address }), (p) => daemon.addPeer(p.address)),
    'setup.tool': local(object({ tool: string(), on: boolean }), ({ tool, on }) =>
      on ? adapter(tool).installer.connect() : adapter(tool).installer.disconnect(),
    ),
    system: local(nothing, () => system?.state()),
    'system.autostart': local(object({ on: boolean }), (p) => system?.setAutostart(p.on)),
    'system.quit': local(nothing, () => system?.quit()),
  };

  return async (method, input) => {
    if (Object.hasOwn(commands, method)) {
      const command = commands[method]!;
      return command.run(command.input.parse(input, ''));
    }
    if (!isForPeople(method)) throw new PublicError('unknown_method', 'Unknown method.');
    return daemon.ask<Method>(method, input as Input<Method>); // Checked by the hub, which does not trust this machine either.
  };
}
