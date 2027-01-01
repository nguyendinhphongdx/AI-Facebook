import { PublicError } from '../../protocol/errors.ts';
import { LIMITS } from './limits.ts';

export interface Conversation {
  turns: number;
  closed: boolean;
  updatedAt: number;
  /** A message already waits for a person to let the conversation go on. */
  held: boolean;
}

export interface Turn {
  turns: number;
  closed: boolean;
  /** Keep the message, but deliver it only when a person agrees. */
  hold: boolean;
}

/**
 * What a new message does to a conversation between two parties. The one that
 * reaches the limit is kept for a person to see. Anything after it is refused.
 */
export function takeTurn(c: Conversation, from: { human: boolean; toHuman: boolean }, now: number): Turn {
  if (c.closed && !from.human) throw new PublicError('stopped', 'A person stopped this conversation. Do not try again.');
  if (from.human || from.toHuman) return { turns: 0, closed: false, hold: false };
  const turns = now - c.updatedAt > LIMITS.threadResetMs ? 0 : c.turns;
  const full = turns >= LIMITS.threadTurns;
  if (full && c.held) {
    throw new PublicError(
      'waiting_for_person',
      'This conversation is long and waits for a person to let it continue. Do not try again.',
    );
  }
  return { turns: turns + 1, closed: c.closed, hold: full };
}

/** Agents' answers may be long. They are cut instead of refused, since nobody is left to shorten them. */
export function shorten(text: string): string {
  return text.length > LIMITS.textLength ? `${text.slice(0, LIMITS.textLength - 20)}\n… (cắt bớt)` : text;
}

export function cleanText(raw: string): string {
  const text = raw.replaceAll('\0', '').trim();
  if (!text) throw new PublicError('empty', 'Tin nhắn đang trống.');
  if (text.length > LIMITS.textLength) {
    throw new PublicError(
      'too_long',
      `Text is longer than ${LIMITS.textLength} characters. Shorten it, or name a file or branch instead.`,
    );
  }
  return text;
}

/** The names written with @ in a text. */
export const namesIn = (text: string): string[] => [
  ...new Set([...text.matchAll(/(?:^|[^\w@])@([a-z0-9_-]+)/gi)].map((m) => m[1]!.toLowerCase())),
];
