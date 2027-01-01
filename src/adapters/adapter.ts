import type { ServerResponse } from 'node:http';
import type { Delivery, Session, Tool } from '../protocol/model.ts';

/** One AI tool. Everything that is special about it stays behind this. */
export interface ToolAdapter {
  readonly id: Tool;
  readonly name: string;
  readonly installer: ToolInstaller;
  readonly windows: Windows;
}

/** The tool's windows that are open on this machine. */
export interface Windows {
  /** The list, or something in it, has changed. */
  onChange: () => void;
  /** The turn that a delivery started is over. Empty when its words are not for the sender. */
  onAnswer: (deliveryId: string, text: string) => void;
  start(): void;
  stop(): void;
  list(): Session[];
  /** Resolves once the window has the message. Rejects with `busy` when it should wait, which is not a failure. */
  deliver(d: Delivery): Promise<void>;
  /** For tools that report through hooks. */
  hook?(body: unknown, res: ServerResponse): void;
}

export interface ToolState {
  tool: Tool;
  name: string;
  installed: boolean;
  connected: boolean;
  /** What connecting changes, for the person to read first. */
  changes: string[];
}

/** Adds Parley to the tool's own settings, and takes it out again. */
export interface ToolInstaller {
  state(): Promise<ToolState>;
  connect(): Promise<void>;
  disconnect(): Promise<void>;
  /** Bring our own entries up to date after an update. Does nothing where Parley is not connected. */
  refresh(): void;
}

/** Remembers, across restarts, which turns Parley started. */
export interface TurnLog {
  startTurn(delivery: string, tool: Tool, session: string): void;
  endTurn(delivery: string): void;
  turns(tool: Tool): { delivery: string; session: string }[];
}
