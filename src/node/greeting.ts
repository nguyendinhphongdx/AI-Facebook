import { type Hello, helloSchema } from '../protocol/contract.ts';
import type { Link } from '../protocol/rpc.ts';
import { object } from '../protocol/schema.ts';

const TIMEOUT_MS = 5000;
const greeting = object({ hello: helloSchema });

export interface Introduction {
  /** Null when the other side said nothing that makes sense. */
  hello: Hello | null;
  /** What follows a greeting can arrive in the same packet, before anyone listens. Call this once someone does. */
  replay: () => void;
}

/** Both sides say who they are, before either decides what the connection is for. */
export async function introduce(link: Link, mine: Hello): Promise<Introduction> {
  const early: unknown[] = [];
  let closed = false;
  const hello = await new Promise<Hello | null>((resolve) => {
    const timer = setTimeout(() => resolve(null), TIMEOUT_MS);
    const done = (h: Hello | null) => {
      clearTimeout(timer);
      resolve(h);
    };
    link.onClose = () => {
      closed = true;
      done(null);
    };
    link.onMessage = (m) => {
      link.onMessage = (next) => void early.push(next);
      try {
        done(greeting.parse(m, '').hello);
      } catch {
        done(null);
      }
    };
    link.send({ hello: mine });
  });
  return {
    hello,
    replay: () => {
      for (const m of early) link.onMessage(m);
      if (closed) link.onClose();
    },
  };
}
