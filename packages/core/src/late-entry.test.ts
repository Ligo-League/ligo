import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  checkRefusalReason,
  isUntouchedWeek,
  latestStartWeek,
  placeLateMatches,
  rerollUntouched,
  takeoverPlan,
  type LatePlacement,
  type MatchProgress,
  type ScheduledPair,
  type WeekMatches,
} from './late-entry.ts';
import { roundRobin } from './round-robin.ts';
import { lateEntrySchema, rulesetSchema, seasonSettingsSchema } from './settings.ts';

// A team that joins a published division (M-68, maintainer, 12 December 2026): it may start
// until mid-season, plays every entry once, at most `max_per_week` matches a week, each
// opponent at most one match more than its week holds; staff may add a week and redraw the weeks
// nothing has started in. A team taking over a withdrawn slot replays every match of the slot.

const NEW = 99;

/** One leg of `n` teams (1 to n), a round a week. */
function schedule(n: number, seed = 1): WeekMatches<number>[] {
  const drawn = roundRobin(
    Array.from({ length: n }, (_, i) => i + 1),
    { seed, legs: 1 },
  );
  if (!drawn.ok) throw new Error(drawn.error);
  return drawn.rounds.map((round) => ({ week: round.round, matches: round.matches }));
}

const restOf = (week: WeekMatches<number>, teams: readonly number[]) =>
  teams.find((team) => !week.matches.some((m) => m.a === team || m.b === team));

const placed = (reply: LatePlacement<number>) => {
  if (!reply.ok) throw new Error(reply.error);
  return reply.matches;
};

describe('latestStartWeek', () => {
  it('is half the weeks rounded up, or the first week after the break with two legs', () => {
    expect(latestStartWeek({ weeks: 7, firstLegWeeks: null, setting: null })).toBe(4);
    expect(latestStartWeek({ weeks: 9, firstLegWeeks: null, setting: null })).toBe(5);
    expect(latestStartWeek({ weeks: 10, firstLegWeeks: null, setting: null })).toBe(5);
    expect(latestStartWeek({ weeks: 18, firstLegWeeks: 9, setting: null })).toBe(10);
  });

  it('follows the season’s own setting when staff set one', () => {
    expect(latestStartWeek({ weeks: 7, firstLegWeeks: null, setting: 2 })).toBe(2);
  });
});

describe('isUntouchedWeek', () => {
  const fresh: MatchProgress = {
    status: 'scheduled',
    timeAgreed: false,
    vetoStarted: false,
    channelOpen: false,
  };

  it('is a week where no match has a channel, a time, a veto or a result', () => {
    expect(isUntouchedWeek([])).toBe(true);
    expect(isUntouchedWeek([fresh, fresh])).toBe(true);
    expect(isUntouchedWeek([fresh, { ...fresh, timeAgreed: true }])).toBe(false);
    expect(isUntouchedWeek([{ ...fresh, vetoStarted: true }])).toBe(false);
    expect(isUntouchedWeek([{ ...fresh, channelOpen: true }])).toBe(false);
    expect(isUntouchedWeek([{ ...fresh, status: 'forfeit' }])).toBe(false);
  });
});

describe('placeLateMatches', () => {
  const settings = { perWeek: 1, maxPerWeek: 2, opponentExtraPerWeek: 1 };

  it('gives each week’s resting team the newcomer first, then spreads the rest', () => {
    // Five teams, weeks 3 to 5 left: one rests each week.
    const weeks = schedule(5).slice(2);
    const teams = [1, 2, 3, 4, 5];
    const matches = placed(
      placeLateMatches({ newcomer: NEW, opponents: teams, weeks, seed: 7, ...settings }),
    );
    expect(matches.map((m) => m.opponent).sort()).toEqual(teams);
    for (const week of weeks) {
      const rest = restOf(week, teams);
      expect(matches).toContainEqual({ opponent: rest, week: week.week });
    }
    // Five matches in three weeks: two, two and one.
    const perWeek = weeks.map((week) => matches.filter((m) => m.week === week.week).length);
    expect(perWeek.sort()).toEqual([1, 2, 2]);
  });

  it('uses a week staff added, which no one plays in yet', () => {
    const weeks = [...schedule(4).slice(2), { week: 4, matches: [] }];
    const matches = placed(
      placeLateMatches({ newcomer: NEW, opponents: [1, 2, 3, 4], weeks, seed: 1, ...settings }),
    );
    expect(matches.filter((m) => m.week === 4)).toHaveLength(2);
  });

  it('counts the matches the newcomer already has in a week, as a takeover keeps them', () => {
    // Weeks 3 to 5 of five teams; the slot taken over still plays team 1 in week 3 and 2 in 4.
    const weeks = schedule(5)
      .slice(2)
      .map((week, i) => ({
        ...week,
        matches: i < 2 ? [...week.matches, { a: NEW, b: i + 1 }] : week.matches,
      }));
    const input = { newcomer: NEW, opponents: [3, 4, 5], weeks, seed: 1, perWeek: 1 };
    // One match a week at most: weeks 3 and 4 are full, week 5 cannot hold three.
    expect(placeLateMatches({ ...input, maxPerWeek: 1, opponentExtraPerWeek: 1 })).toEqual({
      ok: false,
      error: 'does_not_fit',
    });
    // Two a week: one more in weeks 3 and 4, two in week 5 at most.
    const matches = placed(placeLateMatches({ ...input, maxPerWeek: 2, opponentExtraPerWeek: 1 }));
    for (const week of weeks) {
      const held = week.matches.filter((m) => m.a === NEW).length;
      expect(matches.filter((m) => m.week === week.week).length + held).toBeLessThanOrEqual(2);
    }
  });

  it('does not fit more opponents than its weeks hold, nor an opponent with no room', () => {
    const weeks = schedule(6).slice(3);
    expect(
      placeLateMatches({
        newcomer: NEW,
        opponents: [1, 2, 3, 4, 5, 6],
        weeks,
        seed: 1,
        ...settings,
      }),
    ).toEqual({ ok: false, error: 'does_not_fit' });
    // Six teams play every week: no one can play a match more.
    expect(
      placeLateMatches({
        newcomer: NEW,
        opponents: [1, 2],
        weeks,
        seed: 1,
        ...settings,
        opponentExtraPerWeek: 0,
      }),
    ).toEqual({ ok: false, error: 'does_not_fit' });
  });

  it('keeps every rule, fits exactly when the weeks hold every opponent, and repeats a seed', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 3, max: 12 }),
        fc.integer({ min: 1, max: 3 }),
        fc.integer({ min: 0, max: 1 }),
        fc.integer(),
        (n, maxPerWeek, added, seed) => {
          const all = schedule(n, seed);
          const from = Math.ceil(all.length / 2);
          const extra = Array.from({ length: added }, (_, i) => ({
            week: all.length + 1 + i,
            matches: [],
          }));
          const weeks = [...all.slice(from - 1), ...extra];
          const teams = Array.from({ length: n }, (_, i) => i + 1);
          const input = { newcomer: NEW, opponents: teams, weeks, seed, perWeek: 1, maxPerWeek };
          const reply = placeLateMatches({ ...input, opponentExtraPerWeek: 1 });
          expect(reply.ok).toBe(n <= weeks.length * maxPerWeek);
          if (!reply.ok) return;
          expect(reply.matches.map((m) => m.opponent).sort((x, y) => x - y)).toEqual(teams);
          for (const week of weeks) {
            const here = reply.matches.filter((m) => m.week === week.week);
            expect(here.length).toBeLessThanOrEqual(maxPerWeek);
          }
          expect(placeLateMatches({ ...input, opponentExtraPerWeek: 1 })).toEqual(reply);
        },
      ),
    );
  });
});

describe('rerollUntouched', () => {
  /** Weeks 3 to 5 of five teams untouched, a sixth team's five matches, and a week added. */
  function lateFive() {
    const untouched = schedule(5).slice(2);
    const pairs: ScheduledPair<number>[] = [
      ...untouched.flatMap((week) => week.matches.map((m) => ({ ...m, week: week.week }))),
      ...[1, 2, 3, 4, 5].map((team) => ({ a: team, b: NEW, week: null })),
    ];
    return { pairs, weeks: [3, 4, 5, 6] };
  }

  it('redraws the untouched weeks so that no existing team plays twice in a week', () => {
    const { pairs, weeks } = lateFive();
    const reply = rerollUntouched({
      newcomer: NEW,
      pairs,
      weeks,
      perWeek: 1,
      maxPerWeek: 2,
      opponentExtraPerWeek: 1,
      seed: 3,
    });
    if (!reply.ok) throw new Error(reply.error);
    expect(reply.pairs).toHaveLength(pairs.length);
    for (const week of weeks) {
      const here = reply.pairs.filter((pair) => pair.week === week);
      const teams = here.flatMap((pair) => [pair.a, pair.b]);
      for (const team of [1, 2, 3, 4, 5]) {
        expect(teams.filter((one) => one === team).length).toBeLessThanOrEqual(1);
      }
      expect(teams.filter((one) => one === NEW).length).toBeLessThanOrEqual(2);
    }
  });

  it('does not fit when the weeks are too few', () => {
    const { pairs } = lateFive();
    expect(
      rerollUntouched({
        newcomer: NEW,
        pairs,
        weeks: [3, 4],
        perWeek: 1,
        maxPerWeek: 2,
        opponentExtraPerWeek: 1,
        seed: 3,
      }),
    ).toEqual({ ok: false, error: 'does_not_fit' });
  });

  it('places every pair once, in the weeks given, within each team’s limit, the same for a seed', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 3, max: 12 }),
        fc.integer({ min: 2, max: 3 }),
        fc.integer(),
        (n, maxPerWeek, seed) => {
          const all = schedule(n, seed);
          const from = Math.ceil(all.length / 2);
          const untouched = all.slice(from - 1);
          const teams = Array.from({ length: n }, (_, i) => i + 1);
          const pairs: ScheduledPair<number>[] = [
            ...untouched.flatMap((week) => week.matches.map((m) => ({ ...m, week: week.week }))),
            ...teams.map((team) => ({ a: team, b: NEW, week: null })),
          ];
          const weeks = [...untouched.map((week) => week.week), all.length + 1];
          const input = { newcomer: NEW, pairs, weeks, perWeek: 1, maxPerWeek, seed };
          const reply = rerollUntouched({ ...input, opponentExtraPerWeek: 1 });
          // From mid-season with a week added, every count fits: a draw exists and is found.
          if (!reply.ok) throw new Error(`No draw for ${String(n)} teams, seed ${String(seed)}`);
          expect(reply.pairs.map(({ a, b }) => ({ a, b }))).toEqual(
            pairs.map(({ a, b }) => ({ a, b })),
          );
          for (const week of weeks) {
            const here = reply.pairs.filter((pair) => pair.week === week);
            const count = (team: number) =>
              here.filter((pair) => pair.a === team || pair.b === team).length;
            expect(count(NEW)).toBeLessThanOrEqual(maxPerWeek);
            for (const team of teams) expect(count(team)).toBeLessThanOrEqual(2);
          }
          expect(reply.pairs.every((pair) => weeks.includes(pair.week))).toBe(true);
          expect(rerollUntouched({ ...input, opponentExtraPerWeek: 1 })).toEqual(reply);
        },
      ),
      { numRuns: 100 },
    );
  });

  it('finds a draw for LFV’s case: nine teams from week 4 of 7, one week added', () => {
    const all = schedule(8, 11);
    const untouched = all.slice(3);
    const pairs: ScheduledPair<number>[] = [
      ...untouched.flatMap((week) => week.matches.map((m) => ({ ...m, week: week.week }))),
      ...[1, 2, 3, 4, 5, 6, 7, 8].map((team) => ({ a: team, b: NEW, week: null })),
    ];
    const reply = rerollUntouched({
      newcomer: NEW,
      pairs,
      weeks: [4, 5, 6, 7, 8],
      perWeek: 1,
      maxPerWeek: 3,
      opponentExtraPerWeek: 1,
      seed: 5,
    });
    expect(reply.ok).toBe(true);
  });
});

describe('takeoverPlan', () => {
  it('voids the old team’s results, keeps its matches to come, and replays every match played', () => {
    expect(
      takeoverPlan([
        { id: 1, opponent: 'Minions', status: 'validated' },
        { id: 2, opponent: 'Crimson', status: 'forfeit' },
        { id: 3, opponent: 'Lunaria', status: 'reported' },
        { id: 4, opponent: 'Uniplay', status: 'void' },
        { id: 5, opponent: 'Timelyx', status: 'scheduled' },
      ]),
    ).toEqual({
      voided: [1, 2, 3],
      kept: [5],
      replay: ['Minions', 'Crimson', 'Lunaria', 'Uniplay'],
    });
  });
});

describe('late entry settings', () => {
  it('default to two matches a week, one more for an opponent, one week added, mid-season', () => {
    expect(lateEntrySchema.parse({})).toEqual({
      max_per_week: 2,
      opponent_extra_per_week: 1,
      max_added_weeks: 1,
      latest_start_week: null,
    });
    const season = seasonSettingsSchema.parse({
      points: { outcomes: { win: 3, loss: 0 }, forfeit: { winner: 3, loser: 0 } },
      tiebreak: { criteria: ['points'], unresolved_tie: 'shared' },
      forfeit_score: { winner: [7, 3], loser: [0, 7] },
      map_pool: [],
    });
    expect(season.late_entry.max_per_week).toBe(2);
  });
});

describe('refusing a catch-up match', () => {
  const reasons = [{ key: 'force_majeure', label: { fr: 'Force majeure' } }];

  it('takes a reason of the league’s list, or “other” with details', () => {
    expect(checkRefusalReason(reasons, 'force_majeure', '')).toEqual({ ok: true });
    expect(checkRefusalReason(reasons, 'other', '  Deux joueurs en LAN  ')).toEqual({ ok: true });
    expect(checkRefusalReason(reasons, 'other', '  ')).toEqual({
      ok: false,
      error: 'details_required',
    });
    expect(checkRefusalReason(reasons, 'too_tired', 'x')).toEqual({
      ok: false,
      error: 'unknown_reason',
    });
  });

  it('has default reasons a league may change, “other” always offered last', () => {
    const { late_entry } = rulesetSchema.parse({ result_validation: 'staff' });
    expect(late_entry.cancel_reasons.map((reason) => reason.key)).toEqual([
      'roster_unavailable',
      'force_majeure',
      'technical',
    ]);
    expect(
      accepts({
        result_validation: 'staff',
        late_entry: { cancel_reasons: [{ key: 'other', label: { fr: 'x' } }] },
      }),
    ).toBe(false);
  });
});

function accepts(value: unknown): boolean {
  return rulesetSchema.safeParse(value).success;
}
