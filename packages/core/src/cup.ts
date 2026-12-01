import type { ProposeRefusal } from './scheduling.ts';
import type { CupRound } from './settings.ts';
import { zonedDateTime, zonedMidnight } from './time.ts';

// When a cup match is played (Coupe de France, maintainer, 1 December 2026). Unlike a league
// week there is no extension and no automatic time: the teams agree a time in the round's first
// days, and staff set it when they did not. The grand final has a set time.

export interface CupRoundTimes {
  /** The round's first midnight, included. */
  start: number;
  /** The midnight after its last day, excluded. */
  end: number;
  /** The end of the days to agree a time, excluded; never after `end`. */
  agreeBy: number;
  /** The set start of every match of the round, or null when the teams agree it. */
  fixedAt: number | null;
}

/** The instants of a round, in the league's time zone. */
export function cupRoundTimes(round: CupRound, timeZone: string): CupRoundTimes {
  const start = zonedMidnight(round.starts_on, timeZone);
  const end = zonedMidnight(round.ends_on, timeZone, 1);
  if (round.fixed_time !== null) {
    const fixed = zonedDateTime(round.starts_on, round.fixed_time, timeZone);
    // A time the clocks skip that night: none is set, and staff set it like any other.
    return { start, end, agreeBy: start, fixedAt: fixed.ok ? fixed.at : null };
  }
  const agreeBy = Math.min(zonedMidnight(round.starts_on, timeZone, round.agree_days), end);
  return { start, end, agreeBy, fixedAt: null };
}

/** The settings of round `number` (from 1), or null when the cup has no such round. */
export function cupRoundAt(rounds: readonly CupRound[], number: number): CupRound | null {
  return (number >= 1 && rounds[number - 1]) || null;
}

/**
 * Whether the teams may agree to play at `when`: while their days to agree last, for a time in
 * the future inside the round. A round with a set time takes no proposal.
 */
export function canProposeInCup(
  when: number,
  times: CupRoundTimes,
  now: number,
): { ok: true } | { ok: false; error: ProposeRefusal | 'agreement_closed' } {
  if (times.fixedAt !== null || now >= times.agreeBy) {
    return { ok: false, error: 'agreement_closed' };
  }
  if (when <= now) return { ok: false, error: 'in_past' };
  if (when < times.start || when >= times.end) return { ok: false, error: 'outside_period' };
  return { ok: true };
}
