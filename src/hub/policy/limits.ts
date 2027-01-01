const HOUR = 3_600_000;
export const DAY = 24 * HOUR;

export const LIMITS = {
  /** Agent messages in a conversation before a person has to let it go on. */
  threadTurns: 12,
  /** After this much quiet a conversation starts counting again. */
  threadResetMs: HOUR,
  /** Times an agent is woken per rolling 24 hours, unless changed on its profile. */
  runsPerDay: 200,
  postsPerHour: 10,
  textLength: 8000,
  /** How long a message waits for its agent. */
  expireMs: 7 * DAY,
  /** A turn that takes longer no longer holds up the next message. */
  stuckMs: 15 * 60_000,
  deliveryAttempts: 3,
  activityLength: 80,
  askingLength: 600,
  inviteMs: 10 * 60_000,
};
