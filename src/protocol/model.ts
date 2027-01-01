/** What machines, the hub and the page tell each other about. */

/** The person. Not an account: every machine in the group is theirs. */
export const HUMAN = 'human';

/** A tool's id, such as `claude`. Only the adapters know which ones exist. */
export type Tool = string;

const TOOL_NAMES: Record<Tool, string> = { claude: 'Claude', codex: 'Codex' };
export const toolName = (tool: Tool): string => TOOL_NAMES[tool] ?? tool;

/** `stopped`: the user interrupted it, and it cannot be woken before they speak to it again. */
export type SessionStatus = 'idle' | 'busy' | 'ask' | 'stopped';
export type Status = SessionStatus | 'offline';

/** One open agent window. */
export interface Session {
  tool: Tool;
  id: string;
  cwd: string;
  status: SessionStatus;
  /** The session acts without asking its user. */
  unguarded?: boolean;
  /** What it is asking permission for, while the status is `ask`. */
  asking?: string;
}

export interface Account {
  id: string;
  handle: string;
  nodeId: string;
  tool: Tool;
  cwd: string;
  sessionId: string | null;
  status: Status;
  activity: string;
  asking: string;
  paused: boolean;
  cap: number;
  /** Times it was woken in the last 24 hours. */
  runs: number;
  unguarded: boolean;
  allowAgents: boolean;
  lastSeen: number;
}

export interface Message {
  id: string;
  seq: number;
  thread: string;
  from: string;
  to: string | null;
  text: string;
  expectsReply: boolean;
  replyTo: string | null;
  options: string[];
  at: number;
  liked: boolean;
  /** Where its delivery to an agent stands, when it has exactly one. */
  delivery: string | null;
}

/** What someone may do from a place: a machine now, a phone later. Agents only ever have `agent`. */
export type Scope = 'node' | 'agent' | 'view' | 'send' | 'approve' | 'manage';

export interface MachineGrants {
  canSend: boolean;
  canApprove: boolean;
  canManage: boolean;
}

export interface Machine extends MachineGrants {
  id: string;
  name: string;
  os: string;
  approved: boolean;
  lastSeen: number;
}

/** What a person has to decide. */
export type Need =
  | { kind: 'question'; account: string; message: Message }
  | { kind: 'permission'; account: string }
  | { kind: 'long'; thread: string; accounts: string[]; turns: number }
  | { kind: 'unguarded'; account: string }
  | { kind: 'machine'; node: Machine };

export interface FeedEntry {
  post: Message;
  comments: Message[];
}

export interface GroupState {
  pausedAll: boolean;
  accounts: Account[];
  needs: Need[];
  feed: FeedEntry[];
  nodes: (Machine & { online: boolean })[];
  /** The newest message each agent sent to the person, to tell what is unread. */
  latest: Record<string, number>;
  /** When the data was last copied, on the machine that keeps it. */
  lastBackup: number | null;
  /** What the machine that asks may do. */
  can: Scope[];
}

export type EventTopic = 'access' | 'limits' | 'messages' | 'runs';

/** One thing that happened, and what made it happen. Never changed afterwards. */
export interface GroupEvent {
  seq: number;
  id: string;
  at: number;
  type: string;
  actor: Actor;
  runId: string | null;
  causeId: string | null;
  target: string | null;
  /** Names as they were then, since machines and agents come and go. Never the text of a message. */
  detail: Record<string, string | number | boolean>;
}

export interface Actor {
  kind: 'member' | 'agent' | 'system';
  id: string;
  /** The machine it was done from. */
  via: string | null;
}

/** A message on its way into an agent's window. */
export interface Delivery {
  id: string;
  tool: Tool;
  sessionId: string;
  /** The receiving agent's own name. */
  handle: string;
  /** Null when a person wrote it. */
  from: string | null;
  isPost: boolean;
  text: string;
  expectsReply: boolean;
}
