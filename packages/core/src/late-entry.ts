import type { MatchLifecycleStatus } from './match-lifecycle.ts';
import { OTHER_DISPUTE_REASON, type DisputeReason } from './settings.ts';
import { seededShuffle } from './round-robin.ts';

// A team that joins a division after its schedule is published (design doc section 5; M-68,
// maintainer, 12 December 2026). It plays every entry once, from a week until mid-season at the
// latest, with at most `maxPerWeek` matches a week; an opponent plays at most
// `opponentExtraPerWeek` match more than its week holds, and one resting that week is asked
// first. Staff may add weeks and redraw the weeks nothing has started in, never a week under way.
// A team that takes over a slot withdrawn before mid-season replays every match the slot played.

export interface Pair<T> {
  a: T;
  b: T;
}

/** A play week and the matches it holds; a week staff added holds none. */
export interface WeekMatches<T> {
  week: number;
  matches: readonly Pair<T>[];
}

/**
 * The latest week a late team may play its first match in: the season's setting, else half the
 * weeks rounded up (so the weeks left hold the rest without a week more; maintainer, 12 December
 * 2026), else, with two legs, the first week after the first leg and its break.
 */
export function latestStartWeek(input: {
  weeks: number;
  /** The first leg's weeks with two legs; null with one. */
  firstLegWeeks: number | null;
  setting: number | null;
}): number {
  if (input.setting !== null) return input.setting;
  if (input.firstLegWeeks !== null) return input.firstLegWeeks + 1;
  return Math.ceil(input.weeks / 2);
}

/** What a match of a week has started: a redraw moves only matches with nothing started. */
export interface MatchProgress {
  status: MatchLifecycleStatus;
  timeAgreed: boolean;
  vetoStarted: boolean;
  channelOpen: boolean;
}

/** A week no match has started in: no channel, no time, no veto, no result. */
export function isUntouchedWeek(matches: readonly MatchProgress[]): boolean {
  return matches.every(
    (match) =>
      match.status === 'scheduled' && !match.timeAgreed && !match.vetoStarted && !match.channelOpen,
  );
}

export interface LateLimits {
  /** `scheduling.rounds_per_week`: the matches a week holds for each entry. */
  perWeek: number;
  maxPerWeek: number;
  opponentExtraPerWeek: number;
  /** The stored seed: the same seed gives the same draft. */
  seed: number;
}

export type LatePlacement<T> =
  { ok: true; matches: { opponent: T; week: number }[] } | { ok: false; error: 'does_not_fit' };

const count = <T>(matches: readonly Pair<T>[], team: T) =>
  matches.filter((match) => match.a === team || match.b === team).length;

// The draft's costs: an opponent asked to play a match more weighs most, then a newcomer's
// second or third match of a week, then a later week. Infeasible is a cost no draft reaches.
const EXTRA_COST = 10_000;
const SECOND_MATCH_COST = 100;
const INFEASIBLE = 1e9;

/**
 * The cheapest assignment of every row to its own column (rows ≤ columns), by the Hungarian
 * method; the column of each row.
 */
function assign(cost: readonly (readonly number[])[], columns: number): number[] {
  const rows = cost.length;
  const u = new Array<number>(rows + 1).fill(0);
  const v = new Array<number>(columns + 1).fill(0);
  const rowOf = new Array<number>(columns + 1).fill(0);
  const way = new Array<number>(columns + 1).fill(0);
  const at = (i: number, j: number) => cost[i - 1]?.[j - 1] ?? INFEASIBLE;
  for (let i = 1; i <= rows; i += 1) {
    rowOf[0] = i;
    let j0 = 0;
    const least = new Array<number>(columns + 1).fill(Infinity);
    const used = new Array<boolean>(columns + 1).fill(false);
    do {
      used[j0] = true;
      const i0 = rowOf[j0] ?? 0;
      let delta = Infinity;
      let j1 = 0;
      for (let j = 1; j <= columns; j += 1) {
        if (used[j]) continue;
        const reduced = at(i0, j) - (u[i0] ?? 0) - (v[j] ?? 0);
        if (reduced < (least[j] ?? Infinity)) {
          least[j] = reduced;
          way[j] = j0;
        }
        if ((least[j] ?? Infinity) < delta) {
          delta = least[j] ?? Infinity;
          j1 = j;
        }
      }
      for (let j = 0; j <= columns; j += 1) {
        if (used[j]) {
          const row = rowOf[j] ?? 0;
          u[row] = (u[row] ?? 0) + delta;
          v[j] = (v[j] ?? 0) - delta;
        } else {
          least[j] = (least[j] ?? 0) - delta;
        }
      }
      j0 = j1;
    } while ((rowOf[j0] ?? 0) !== 0);
    do {
      const j1 = way[j0] ?? 0;
      rowOf[j0] = rowOf[j1] ?? 0;
      j0 = j1;
    } while (j0 !== 0);
  }
  const columnOf = new Array<number>(rows).fill(-1);
  for (let j = 1; j <= columns; j += 1) {
    const row = rowOf[j] ?? 0;
    if (row > 0) columnOf[row - 1] = j - 1;
  }
  return columnOf;
}

/**
 * The newcomer's match against each opponent, in the weeks given (those it may still play in,
 * then any staff added), the existing matches left where they are, the newcomer's own included.
 */
export function placeLateMatches<T>(
  input: { newcomer: T; opponents: readonly T[]; weeks: readonly WeekMatches<T>[] } & LateLimits,
): LatePlacement<T> {
  const { weeks, perWeek, maxPerWeek, opponentExtraPerWeek } = input;
  const opponents = seededShuffle(input.opponents, input.seed);
  // A column per match the newcomer may still play: week by week, its first, second… of the
  // week, after the matches it already has there (a slot taken over keeps those to come).
  const slots = weeks.flatMap((week, index) => {
    const held = count(week.matches, input.newcomer);
    return Array.from({ length: Math.max(0, maxPerWeek - held) }, (_, nth) => ({
      week,
      index,
      nth: nth + held,
    }));
  });
  if (opponents.length > slots.length) return { ok: false, error: 'does_not_fit' };
  const cost = opponents.map((opponent) =>
    slots.map(({ week, index, nth }) => {
      const load = count(week.matches, opponent);
      if (load + 1 > perWeek + opponentExtraPerWeek) return INFEASIBLE;
      return (load + 1 > perWeek ? EXTRA_COST : 0) + nth * SECOND_MATCH_COST + index;
    }),
  );
  const columns = assign(cost, slots.length);
  const matches: { opponent: T; week: number }[] = [];
  for (const [row, opponent] of opponents.entries()) {
    const column = columns[row] ?? -1;
    const slot = slots[column];
    if (!slot || (cost[row]?.[column] ?? INFEASIBLE) >= INFEASIBLE) {
      return { ok: false, error: 'does_not_fit' };
    }
    matches.push({ opponent, week: slot.week.week });
  }
  matches.sort((x, y) => x.week - y.week);
  return { ok: true, matches };
}

/** A match to draw again: its week now, or null for a newcomer's match not placed yet. */
export interface ScheduledPair<T> extends Pair<T> {
  week: number | null;
}

export type Reroll<T> =
  { ok: true; pairs: (Pair<T> & { week: number })[] } | { ok: false; error: 'does_not_fit' };

/** Steps the search may take before it gives up; a division of 20 needs far fewer. */
const SEARCH_BUDGET = 200_000;

/**
 * The untouched weeks drawn again with the newcomer's matches, in the weeks given (the untouched
 * ones and any staff added), in the input's order. Every entry first keeps to its weekly
 * matches, the newcomer to `maxPerWeek`; only when no such draw exists may an opponent play one
 * match more a week. A match stays in its week when the draw allows. `does_not_fit` also when
 * the search finds no draw within its budget.
 */
export function rerollUntouched<T>(
  input: { newcomer: T; pairs: readonly ScheduledPair<T>[]; weeks: readonly number[] } & LateLimits,
): Reroll<T> {
  for (const extra of [0, input.opponentExtraPerWeek]) {
    const drawn = drawWeeks(input, extra);
    if (drawn)
      return {
        ok: true,
        pairs: input.pairs.map((pair, i) => ({ a: pair.a, b: pair.b, week: drawn[i] ?? 0 })),
      };
    if (input.opponentExtraPerWeek === 0) break;
  }
  return { ok: false, error: 'does_not_fit' };
}

function drawWeeks<T>(
  input: { newcomer: T; pairs: readonly ScheduledPair<T>[]; weeks: readonly number[] } & LateLimits,
  extra: number,
): number[] | null {
  const { pairs, newcomer } = input;
  const weeks = seededShuffle(input.weeks, input.seed);
  const load = new Map<string, number>();
  const key = (team: T, week: number) => `${String(team)}@${String(week)}`;
  const loadOf = (team: T, week: number) => load.get(key(team, week)) ?? 0;
  const limit = (team: T) => (team === newcomer ? input.maxPerWeek : input.perWeek + extra);
  const fits = (pair: Pair<T>, week: number) =>
    loadOf(pair.a, week) < limit(pair.a) && loadOf(pair.b, week) < limit(pair.b);
  const move = (pair: Pair<T>, week: number, by: number) => {
    load.set(key(pair.a, week), loadOf(pair.a, week) + by);
    load.set(key(pair.b, week), loadOf(pair.b, week) + by);
  };
  // A team with more matches than its weeks hold: no search needed.
  const teams = new Set(pairs.flatMap((pair) => [pair.a, pair.b]));
  for (const team of teams) {
    if (count(pairs, team) > weeks.length * limit(team)) return null;
  }
  const chosen = new Array<number | null>(pairs.length).fill(null);
  let steps = 0;

  const search = (left: number): boolean => {
    if (left === 0) return true;
    steps += 1;
    if (steps > SEARCH_BUDGET) return false;
    // The pair with the fewest weeks open goes next.
    let next = -1;
    let open: number[] = [];
    for (const [i, pair] of pairs.entries()) {
      if (chosen[i] !== null) continue;
      const here = weeks.filter((week) => fits(pair, week));
      if (next === -1 || here.length < open.length) {
        next = i;
        open = here;
        if (here.length === 0) return false;
      }
    }
    const pair = pairs[next];
    if (!pair) return false;
    // Its own week first, then the weeks where both teams play least.
    open.sort(
      (x, y) =>
        Number(y === pair.week) - Number(x === pair.week) ||
        loadOf(pair.a, x) + loadOf(pair.b, x) - (loadOf(pair.a, y) + loadOf(pair.b, y)),
    );
    for (const week of open) {
      chosen[next] = week;
      move(pair, week, 1);
      if (search(left - 1)) return true;
      move(pair, week, -1);
      chosen[next] = null;
      if (steps > SEARCH_BUDGET) return false;
    }
    return false;
  };
  return search(pairs.length) ? chosen.map((week) => week ?? 0) : null;
}

/** A match of a slot a new team takes over. */
export interface SlotMatch<M, T> {
  id: M;
  opponent: T;
  status: MatchLifecycleStatus;
}

/**
 * Taking over a slot withdrawn before mid-season (the fairest rule, maintainer, 12 December
 * 2026): every result of the old team is voided, its matches to come pass to the new team as
 * they are, and the new team plays again each opponent the slot no longer has a match to come
 * against.
 */
export function takeoverPlan<M, T>(
  matches: readonly SlotMatch<M, T>[],
): { voided: M[]; kept: M[]; replay: T[] } {
  const kept = matches.filter((match) => match.status === 'scheduled');
  const played = matches.filter((match) => match.status !== 'scheduled');
  return {
    voided: played.filter((match) => match.status !== 'void').map((match) => match.id),
    kept: kept.map((match) => match.id),
    replay: played.map((match) => match.opponent),
  };
}

/**
 * A reason to refuse a catch-up match: one of the league's (`late_entry.cancel_reasons`), or
 * "other" with details, as with disputes.
 */
export function checkRefusalReason(
  reasons: readonly DisputeReason[],
  key: string,
  details: string,
): { ok: true } | { ok: false; error: 'unknown_reason' | 'details_required' } {
  if (key === OTHER_DISPUTE_REASON) {
    return details.trim() === '' ? { ok: false, error: 'details_required' } : { ok: true };
  }
  return reasons.some((reason) => reason.key === key)
    ? { ok: true }
    : { ok: false, error: 'unknown_reason' };
}
