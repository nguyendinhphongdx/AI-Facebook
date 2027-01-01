import { randomUUID } from 'node:crypto';
import type { Actor, EventTopic, GroupEvent } from '../../protocol/model.ts';
import type { Db } from '../../storage/db.ts';

interface Row {
  seq: number;
  id: string;
  at: number;
  type: string;
  actor_kind: string;
  actor_id: string;
  via: string | null;
  run_id: string | null;
  cause_id: string | null;
  target: string | null;
  detail: string;
}

/** Every kind of event, by topic. The names are kept forever, so they may be added to but not changed. */
const TOPICS = {
  access: ['invite.created', 'machine.joined', 'machine.asked', 'machine.approved', 'machine.removed', 'machine.granted'],
  limits: [
    'agent.paused',
    'agent.resumed',
    'agent.limited',
    'group.paused',
    'group.resumed',
    'thread.held',
    'thread.continued',
    'thread.stopped',
  ],
  messages: ['message.sent'],
  runs: ['run.started', 'run.ended'],
} as const satisfies Record<EventTopic, readonly string[]>;
export type EventType = (typeof TOPICS)[EventTopic][number];

export interface NewEvent {
  type: EventType;
  actor: Actor;
  target?: string;
  runId?: string;
  /** The event that led to this one. */
  cause?: string | null;
  detail?: GroupEvent['detail'];
}

export const SYSTEM: Actor = { kind: 'system', id: 'hub', via: null };

const toEvent = (r: Row): GroupEvent => ({
  seq: r.seq,
  id: r.id,
  at: r.at,
  type: r.type,
  actor: { kind: r.actor_kind as Actor['kind'], id: r.actor_id, via: r.via },
  runId: r.run_id,
  causeId: r.cause_id,
  target: r.target,
  detail: JSON.parse(r.detail) as GroupEvent['detail'],
});

/** What happened and why, only ever added to. */
export class Events {
  private readonly db: Db;
  constructor(db: Db) {
    this.db = db;
  }

  add(e: NewEvent): string {
    const id = randomUUID();
    this.db.run(
      `INSERT INTO events (id, at, type, actor_kind, actor_id, via, run_id, cause_id, target, detail) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      id,
      this.db.now(),
      e.type,
      e.actor.kind,
      e.actor.id,
      e.actor.via,
      e.runId ?? null,
      e.cause ?? null,
      e.target ?? null,
      JSON.stringify(e.detail ?? {}),
    );
    return id;
  }
  /** The latest event of a kind about something. */
  idOf(type: EventType, target: string): string | null {
    return (
      this.db.get<{ id: string }>('SELECT id FROM events WHERE target = ? AND type = ? ORDER BY seq DESC LIMIT 1', target, type)
        ?.id ?? null
    );
  }
  list(topics: EventTopic[], before: number, limit: number): GroupEvent[] {
    const types = topics.flatMap((t) => [...TOPICS[t]]);
    return this.db
      .all<Row>(
        `SELECT * FROM events WHERE seq < ? AND type IN (${types.map(() => '?').join(', ')}) ORDER BY seq DESC LIMIT ?`,
        before,
        ...types,
        limit,
      )
      .map(toEvent);
  }
}
