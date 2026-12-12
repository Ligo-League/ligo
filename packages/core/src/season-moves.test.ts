import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  planSeasonMoves,
  type MovesDivision,
  type MovesRow,
  type SeasonMovesInput,
  type TeamMove,
} from './season-moves.ts';
import { promotionSchema, type PromotionSettings } from './settings.ts';

// End of season (design doc section 5, "Promotion, relegation and barrages"; maintainer,
// 13 November and 12 December 2026, O-43): the last 2 of a division with a lower one go down,
// the lower's first 2 go up, the team just above the relegated plays the lower's 3rd. A team
// that left (excluded or withdrawn) counts as relegated: it fills the last places, barrage place
// included, and has no place next season. A barrage whose team is gone is won by the other.

const LFR: PromotionSettings = promotionSchema.parse({});

/** Teams numbered from `first`, ranked in that order, none shared, the last `gone` gone. */
function division(id: number, level: number, size: number, first: number, gone = 0): MovesDivision {
  const rows: MovesRow[] = Array.from({ length: size }, (_row, index) => ({
    team: first + index,
    rank: index + 1,
    shared: false,
    gone: index >= size - gone,
  }));
  return { id, level, rows };
}

function plan(input: Partial<SeasonMovesInput> & Pick<SeasonMovesInput, 'divisions'>) {
  const result = planSeasonMoves({ rules: LFR, barrages: 'played', results: [], ...input });
  if (!result.ok) throw new Error(`unexpected error: ${JSON.stringify(result.error)}`);
  return result;
}

const moveOf = (moves: readonly TeamMove[], team: number) => moves.find((m) => m.team === team);

describe('planSeasonMoves', () => {
  it('full divisions: champion, 9th and 10th down, Ligue 2 first 2 up, 8th against 3rd', () => {
    const result = plan({ divisions: [division(1, 1, 10, 101), division(2, 2, 12, 201)] });
    expect(moveOf(result.moves, 101)).toEqual({ team: 101, from: 1, to: 1, outcome: 'champion' });
    expect(moveOf(result.moves, 107)).toEqual({ team: 107, from: 1, to: 1, outcome: 'stays' });
    expect(moveOf(result.moves, 109)).toEqual({ team: 109, from: 1, to: 2, outcome: 'relegated' });
    expect(moveOf(result.moves, 110)).toEqual({ team: 110, from: 1, to: 2, outcome: 'relegated' });
    expect(moveOf(result.moves, 201)).toEqual({ team: 201, from: 2, to: 1, outcome: 'promoted' });
    expect(moveOf(result.moves, 202)).toEqual({ team: 202, from: 2, to: 1, outcome: 'promoted' });
    expect(moveOf(result.moves, 204)).toEqual({ team: 204, from: 2, to: 2, outcome: 'stays' });
    expect(result.barrages).toEqual([
      { upper: { division: 1, team: 108 }, lower: { division: 2, team: 203 }, state: 'pending' },
    ]);
    expect(moveOf(result.moves, 108)?.outcome).toBe('barrage_pending');
    expect(moveOf(result.moves, 203)?.outcome).toBe('barrage_pending');
    expect(moveOf(result.moves, 108)?.to).toBeNull();
  });

  it('a barrage played: the winner takes the upper place, the loser the lower', () => {
    const divisions = [division(1, 1, 10, 101), division(2, 2, 12, 201)];
    const lowerWins = plan({ divisions, results: [{ winner: 203, loser: 108 }] });
    expect(moveOf(lowerWins.moves, 203)).toEqual({
      team: 203,
      from: 2,
      to: 1,
      outcome: 'barrage_won',
    });
    expect(moveOf(lowerWins.moves, 108)).toEqual({
      team: 108,
      from: 1,
      to: 2,
      outcome: 'barrage_lost',
    });
    expect(lowerWins.barrages[0]?.state).toBe('played');

    const upperWins = plan({ divisions, results: [{ winner: 108, loser: 203 }] });
    expect(moveOf(upperWins.moves, 108)?.to).toBe(1);
    expect(moveOf(upperWins.moves, 203)?.to).toBe(2);
  });

  it('Season 3: three excluded teams in Ligue 1 fill its last 3 places, so nobody who played goes down', () => {
    // Ligue 1: 7 teams played to the end, 3 excluded; Ligue 2: 10 played, 2 excluded.
    const result = plan({ divisions: [division(1, 1, 10, 101, 3), division(2, 2, 12, 201, 2)] });
    for (let team = 101; team <= 107; team++) expect(moveOf(result.moves, team)?.to).toBe(1);
    for (const team of [108, 109, 110, 211, 212]) {
      expect(moveOf(result.moves, team)).toMatchObject({ to: null, outcome: 'left' });
    }
    // The barrage place is an excluded team's: Ligue 2's 3rd wins it without playing.
    expect(result.barrages).toEqual([
      { upper: { division: 1, team: 108 }, lower: { division: 2, team: 203 }, state: 'walkover' },
    ]);
    expect(moveOf(result.moves, 203)).toEqual({
      team: 203,
      from: 2,
      to: 1,
      outcome: 'barrage_won',
    });
    expect(moveOf(result.moves, 201)?.outcome).toBe('promoted');
    expect(moveOf(result.moves, 202)?.outcome).toBe('promoted');
    expect(result.next).toEqual([
      { division: 1, teams: [101, 102, 103, 104, 105, 106, 107, 201, 202, 203] },
      { division: 2, teams: [204, 205, 206, 207, 208, 209, 210] },
    ]);
  });

  it('a team gone from a place that stays frees that place', () => {
    const result = plan({ divisions: [division(1, 1, 10, 101, 4), division(2, 2, 12, 201)] });
    expect(moveOf(result.moves, 107)).toMatchObject({ to: null, outcome: 'left' });
    expect(result.next[0]?.teams).toHaveLength(9);
  });

  it('a barrage whose lower team is gone is won by the upper team', () => {
    // A Ligue 2 of 3, its 3rd gone.
    const result = plan({ divisions: [division(1, 1, 10, 101), division(2, 2, 3, 201, 1)] });
    expect(result.barrages[0]?.state).toBe('walkover');
    expect(moveOf(result.moves, 108)).toEqual({
      team: 108,
      from: 1,
      to: 1,
      outcome: 'barrage_won',
    });
  });

  it('a division with no lower one sends nobody down; the lowest relegates nobody', () => {
    const result = plan({ divisions: [division(1, 1, 10, 101)] });
    expect(result.moves.every((move) => move.to === 1)).toBe(true);
    expect(result.barrages).toEqual([]);
  });

  it('three levels: each pair of neighbouring divisions exchanges its teams', () => {
    const result = plan({
      divisions: [division(1, 1, 10, 101), division(2, 2, 10, 201), division(3, 3, 10, 301)],
    });
    expect(moveOf(result.moves, 210)?.to).toBe(3);
    expect(moveOf(result.moves, 301)?.to).toBe(2);
    expect(moveOf(result.moves, 201)?.to).toBe(1);
    expect(result.barrages).toHaveLength(2);
  });

  it('settings: 3 down and no barrage', () => {
    const rules = promotionSchema.parse({
      relegated: 3,
      relegation_barrage: 0,
      barrage_opponent_place: 4,
    });
    const result = plan({ rules, divisions: [division(1, 1, 10, 101), division(2, 2, 12, 201)] });
    expect(moveOf(result.moves, 108)?.outcome).toBe('relegated');
    expect(moveOf(result.moves, 203)?.outcome).toBe('promoted');
    expect(result.barrages).toEqual([]);
  });

  it('settings: nobody goes up or down', () => {
    const rules = promotionSchema.parse({ relegated: 0, relegation_barrage: 0 });
    const result = plan({ rules, divisions: [division(1, 1, 10, 101), division(2, 2, 12, 201)] });
    expect(result.moves.every((move) => move.to === move.from)).toBe(true);
  });

  describe('a season that skips its barrages', () => {
    const divisions = [division(1, 1, 10, 101), division(2, 2, 12, 201)];

    it('upper_stays: the upper team keeps its place, the lower one stays below', () => {
      const rules = promotionSchema.parse({ barrage_skipped: 'upper_stays' });
      const result = plan({ rules, divisions, barrages: 'skipped' });
      expect(result.barrages[0]?.state).toBe('skipped');
      expect(moveOf(result.moves, 108)).toEqual({ team: 108, from: 1, to: 1, outcome: 'stays' });
      expect(moveOf(result.moves, 203)).toEqual({ team: 203, from: 2, to: 2, outcome: 'stays' });
    });

    it('lower_goes_up: the lower team goes up, the upper one down', () => {
      const rules = promotionSchema.parse({ barrage_skipped: 'lower_goes_up' });
      const result = plan({ rules, divisions, barrages: 'skipped' });
      expect(moveOf(result.moves, 203)).toEqual({ team: 203, from: 2, to: 1, outcome: 'promoted' });
      expect(moveOf(result.moves, 108)).toEqual({
        team: 108,
        from: 1,
        to: 2,
        outcome: 'relegated',
      });
    });

    it('staff: both teams wait for staff', () => {
      const rules = promotionSchema.parse({ barrage_skipped: 'staff' });
      const result = plan({ rules, divisions, barrages: 'skipped' });
      expect(moveOf(result.moves, 108)).toEqual({ team: 108, from: 1, to: null, outcome: 'staff' });
      expect(moveOf(result.moves, 203)).toEqual({ team: 203, from: 2, to: null, outcome: 'staff' });
    });

    it('a barrage won without playing (a team gone) is not skipped', () => {
      const result = plan({
        divisions: [division(1, 1, 10, 101, 3), division(2, 2, 12, 201)],
        barrages: 'skipped',
      });
      expect(result.barrages[0]?.state).toBe('walkover');
      expect(moveOf(result.moves, 203)?.to).toBe(1);
    });
  });

  describe('a shared rank across a place that matters (O-40: never guessed)', () => {
    it('two teams tied on the relegation line both wait for staff', () => {
      const upper = division(1, 1, 10, 101);
      const rows = upper.rows.map((row) =>
        row.team === 108 || row.team === 109 ? { ...row, rank: 8, shared: true } : row,
      );
      const result = plan({ divisions: [{ ...upper, rows }, division(2, 2, 12, 201)] });
      expect(moveOf(result.moves, 108)).toEqual({ team: 108, from: 1, to: null, outcome: 'tie' });
      expect(moveOf(result.moves, 109)).toEqual({ team: 109, from: 1, to: null, outcome: 'tie' });
      expect(result.ties).toEqual([{ division: 1, teams: [108, 109], places: [8, 9] }]);
      // Its upper team is not known, so the barrage waits too.
      expect(result.barrages[0]).toEqual({
        upper: { division: 1, team: null },
        lower: { division: 2, team: 203 },
        state: 'tie',
      });
    });

    it('a tie inside one zone settles nothing and is not reported', () => {
      const upper = division(1, 1, 10, 101);
      const rows = upper.rows.map((row) =>
        row.team === 104 || row.team === 105 ? { ...row, rank: 4, shared: true } : row,
      );
      const result = plan({ divisions: [{ ...upper, rows }, division(2, 2, 12, 201)] });
      expect(result.ties).toEqual([]);
      expect(moveOf(result.moves, 104)?.outcome).toBe('stays');
    });

    it('a tie for first place of the top division is reported', () => {
      const upper = division(1, 1, 10, 101);
      const rows = upper.rows.map((row) =>
        row.team === 101 || row.team === 102 ? { ...row, rank: 1, shared: true } : row,
      );
      const result = plan({ divisions: [{ ...upper, rows }] });
      expect(result.ties).toEqual([{ division: 1, teams: [101, 102], places: [1, 2] }]);
    });
  });

  it('refuses two divisions on one level (regional divisions need their own rule)', () => {
    const result = planSeasonMoves({
      rules: LFR,
      barrages: 'played',
      results: [],
      divisions: [division(1, 2, 10, 101), division(2, 2, 10, 201)],
    });
    expect(result).toEqual({ ok: false, error: { kind: 'shared_level', level: 2 } });
  });

  it('property: every team gets one move, and no division gets more teams than it had places', () => {
    // Sizes where a middle division's zones cannot overlap (8 places hold 2 up, a barrage
    // opponent at most 4th, a barrage 6th, 2 down): a smaller division is not a real league.
    const sizes = fc.array(
      fc.record({ size: fc.integer({ min: 8, max: 14 }), gone: fc.integer({ min: 0, max: 14 }) }),
      { minLength: 1, maxLength: 4 },
    );
    const rules = fc
      .record({
        relegated: fc.integer({ min: 0, max: 2 }),
        relegation_barrage: fc.integer({ min: 0, max: 1 }),
        extra: fc.integer({ min: 1, max: 2 }),
        barrage_skipped: fc.constantFrom('upper_stays', 'lower_goes_up', 'staff'),
      })
      .map(({ extra, ...rest }) =>
        promotionSchema.parse({ ...rest, barrage_opponent_place: rest.relegated + extra }),
      );
    fc.assert(
      fc.property(sizes, rules, fc.constantFrom('played', 'skipped'), (shape, rule, barrages) => {
        let first = 100;
        const divisions = shape.map(({ size, gone }, index) => {
          const made = division(index + 1, index + 1, size, first, Math.min(gone, size));
          first += 100;
          return made;
        });
        const result = planSeasonMoves({ rules: rule, barrages, results: [], divisions });
        if (!result.ok) return false;
        const teams = divisions.flatMap((d) => d.rows.map((row) => row.team));
        const moved = result.moves.map((move) => move.team);
        if (moved.length !== teams.length || new Set(moved).size !== teams.length) return false;
        return divisions.every((d) => {
          const next = result.next.find((entry) => entry.division === d.id);
          return (next?.teams.length ?? 0) <= d.rows.length;
        });
      }),
    );
  });
});
