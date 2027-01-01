import type { Delivery, EventTopic, GroupEvent, GroupState, Message, Scope } from './model.ts';
import { array, boolean, type Infer, integer, object, oneOf, optional, type Schema, string } from './schema.ts';

/**
 * Everything a machine may ask the hub to do: who may ask, and with what. A
 * command that is not here does not exist, and none can be added without a scope.
 */
export interface Command<In, Out> {
  scope: Scope;
  input: Schema<In>;
  /** Changes nothing, so nobody has to refresh. */
  reads: boolean;
  /** Also allowed, without the scope, from the machine that the named agent runs on. */
  ownAgent: boolean;
  /** Only for the types. */
  output?: Out;
}

const returns = <Out>() => ({
  command: <In>(scope: Scope, input: Schema<In>, more: { reads?: boolean; ownAgent?: boolean } = {}): Command<In, Out> => ({
    scope,
    input,
    reads: more.reads ?? false,
    ownAgent: more.ownAgent ?? false,
  }),
});
const { command } = returns<void>();

const id = string({ min: 1, max: 200 });
const nothing = object({});
/** Real limits on text live in the hub's policy, with words the sender can act on. */
const text = string({ max: 1_000_000 });
/** Made by the sender, so that sending again after a lost connection does not send twice. */
const clientId = optional(string({ min: 8, max: 64 }));

export const sessionSchema = object({
  tool: string({ pattern: /^[a-z][a-z0-9-]{0,30}$/ }),
  id,
  cwd: string({ min: 1, max: 4096 }),
  status: oneOf('idle', 'busy', 'ask', 'stopped'),
  unguarded: optional(boolean),
  asking: optional(string({ max: 4000 })),
});
/** Which window an agent calls from. */
const caller = object({ tool: id, id });

export interface FoundAgent {
  name: string;
  tool: string;
  machine: string;
  status: string;
  activity: string;
}
export interface SentMessage {
  sent: string;
  status: string;
  reply: string | null;
}
export interface Invite {
  code: string;
  expiresAt: number;
  /** Where the machine that keeps the messages can be reached, as far as it knows itself. */
  addresses: string[];
}
export interface ReadPost {
  from: string;
  at: string;
  text: string;
  comments: { from: string; at: string; text: string }[];
}

export const contract = {
  // From a machine, about itself.
  ping: command('node', nothing, { reads: true }),
  'sessions.sync': command('node', object({ sessions: array(sessionSchema, 200) })),
  'deliveries.answer': command('node', object({ id, text })),

  // From agents, through MCP.
  'agent.find': returns<{ you: string; agents: FoundAgent[] }>().command(
    'agent',
    object({ session: caller, query: optional(string()) }),
    {
      reads: true,
    },
  ),
  'agent.send': returns<SentMessage>().command(
    'agent',
    object({
      session: caller,
      to: string({ min: 1, max: 100 }),
      text,
      expectsReply: optional(boolean),
      options: optional(array(string(), 20)),
      waitSeconds: optional(integer(0, 86_400)),
      clientId,
    }),
  ),
  'agent.post': returns<{ posted: string; woke: string[] }>().command('agent', object({ session: caller, text, clientId })),
  'agent.feed': returns<ReadPost[]>().command('agent', object({ session: caller }), { reads: true }),
  'agent.activity': command('agent', object({ session: caller, text: string({ max: 10_000 }) })),

  // From the person, on any machine.
  'state.get': returns<GroupState>().command('view', nothing, { reads: true }),
  'conversations.get': returns<Message[]>().command('view', object({ account: id }), { reads: true }),
  'events.list': returns<GroupEvent[]>().command(
    'view',
    object({
      topics: optional(array(oneOf<EventTopic>('access', 'limits', 'messages', 'runs'), 4)),
      before: optional(integer(1, Number.MAX_SAFE_INTEGER)),
      limit: optional(integer(1, 200)),
    }),
    { reads: true },
  ),
  'messages.send': command('send', object({ account: id, text, clientId })),
  'posts.create': command('send', object({ text, clientId })),
  'posts.comment': command('send', object({ post: id, text, clientId })),
  'posts.like': command('send', object({ id, on: boolean })),
  'threads.continue': command('send', object({ id })),
  'threads.stop': command('send', object({ id })),
  'group.pause': command('send', object({ on: boolean })),
  'accounts.pause': command('send', object({ id, on: boolean })),
  'accounts.update': command('manage', object({ id, cap: optional(integer(0, 100_000)), allowAgents: optional(boolean) }), {
    ownAgent: true,
  }),
  /** A code that lets one machine in, without waiting for an answer. Making one ends the one before. */
  'invites.create': returns<Invite>().command('manage', object({ canManage: optional(boolean) })),
  'nodes.approve': command('manage', object({ id })),
  'nodes.remove': command('manage', object({ id })),
  'nodes.grant': command(
    'manage',
    object({ id, canSend: optional(boolean), canApprove: optional(boolean), canManage: optional(boolean) }),
  ),
} satisfies Record<string, Command<never, unknown> | Command<object, unknown>>;

/** What the hub brings to a machine. */
export const deliverySchema: Schema<Delivery> = {
  parse(v, path) {
    const d = delivery.parse(v, path);
    return { ...d, from: d.from ?? null };
  },
};
const delivery = object({
  id,
  tool: id,
  sessionId: id,
  handle: id,
  from: optional(id),
  isPost: boolean,
  text,
  expectsReply: boolean,
});

/** Where the messages went, told by the machine that kept them so far. */
export const movedSchema = object({ id, name: string({ min: 1, max: 200 }), address: string({ min: 1, max: 200 }) });

/** How two machines introduce themselves, before either trusts the other. */
export const helloSchema = object({
  v: integer(0, 1_000_000),
  id,
  name: string({ min: 1, max: 200 }),
  os: string({ max: 100 }),
  isHub: boolean,
});
export type Hello = Infer<typeof helloSchema>;

export type Contract = typeof contract;
export type Method = keyof Contract;
export type Input<M extends Method> = Infer<Contract[M]['input']>;
export type Output<M extends Method> = Contract[M] extends Command<infer _In, infer Out> ? Out : never;

export const isMethod = (method: string): method is Method => Object.hasOwn(contract, method);

/** What the page may ask for directly. Agents and machines have their own ways in. */
export const isForPeople = (method: string): method is Method =>
  isMethod(method) && contract[method].scope !== 'node' && contract[method].scope !== 'agent';
