// The veto's timer (M-59, maintainer, 6 December 2026; two teams asked): a veto may start days
// before its match, and the teams then take their steps when they like during the week. Steps are
// timed only from `timer_minutes_before` minutes before the match, and never while the match has
// no time; a league that sets it to null times every step from the start, as before.

export interface VetoClock {
  /** When the last step was taken, or the veto started. */
  lastAt: number;
  stepSeconds: number;
  /** Minutes before the match from which steps are timed; null: every step, from the start. */
  timerMinutesBefore: number | null;
  scheduledAt: number | null;
  /**
   * When the server's clock first saw the timer due, while it still is. A match time agreed late
   * then gives the step under way its full time from that moment, not a deadline already past.
   */
  armedAt: number | null;
}

export type VetoTimer =
  | { kind: 'running'; deadline: number }
  /** No timer yet: it starts at `from`. */
  | { kind: 'waiting'; from: number }
  /** No timer: the match has no time. */
  | { kind: 'no_time' };

/** Where the step under way stands against the clock at `now`. */
export function vetoTimer(clock: VetoClock, now: number): VetoTimer {
  const step = clock.stepSeconds * 1000;
  if (clock.timerMinutesBefore === null) return { kind: 'running', deadline: clock.lastAt + step };
  if (clock.scheduledAt === null) return { kind: 'no_time' };
  const from = clock.scheduledAt - clock.timerMinutesBefore * 60_000;
  if (now < from) return { kind: 'waiting', from };
  // A sighting from before `from` belongs to an earlier, later-moved time: `from` bounds it.
  const start = Math.max(clock.lastAt, clock.armedAt ?? now, from);
  return { kind: 'running', deadline: start + step };
}
