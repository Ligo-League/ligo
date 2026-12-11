import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  bracketRows,
  drawSeeds,
  nodeRound,
  resolveBracket,
  seedOrder,
  singleElimination,
  type BracketMatch,
  type BracketOutcome,
} from './bracket.ts';

// Single elimination (design doc section 5, "Brackets"): byes to the top seeds, the classic
// order where seed 1 meets the last seed, and winners filling the next round.

function built(count: number): { rounds: number; matches: BracketMatch[] } {
  const result = singleElimination(count);
  if (!result.ok) throw new Error(result.error);
  return result;
}

const pair = (m: BracketMatch) => [m.a, m.b].map((s) => (s.kind === 'seed' ? s.seed : s.node));

/** Every outcome where the better seed (the smaller number) wins. */
function favourites(matches: readonly BracketMatch[]): Map<string, BracketOutcome> {
  const outcomes = new Map<string, BracketOutcome>();
  for (let round = 1; outcomes.size < matches.length; round += 1) {
    const resolved = resolveBracket(matches, outcomes);
    if (!resolved.ok) throw new Error(resolved.error);
    for (const m of matches.filter((candidate) => candidate.round === round)) {
      const state = resolved.nodes.get(m.node);
      if (state?.a.kind !== 'seed' || state.b.kind !== 'seed') throw new Error('not ready');
      outcomes.set(m.node, state.a.seed < state.b.seed ? 'a' : 'b');
    }
  }
  return outcomes;
}

const sizes = fc.integer({ min: 2, max: 70 });

describe('seedOrder', () => {
  it('puts each seed against the last one in the classic order', () => {
    expect(seedOrder(2)).toEqual([1, 2]);
    expect(seedOrder(8)).toEqual([1, 8, 4, 5, 2, 7, 3, 6]);
    expect(seedOrder(16)).toEqual([1, 16, 8, 9, 4, 13, 5, 12, 2, 15, 7, 10, 3, 14, 6, 11]);
  });
});

describe('singleElimination', () => {
  it('gives the Coupe de France of Season 3 (17 teams) one preliminary match, 16 against 17', () => {
    const { rounds, matches } = built(17);
    expect(rounds).toBe(5);
    expect(matches).toHaveLength(16);
    const first = matches.filter((m) => m.round === 1);
    expect(first.map(pair)).toEqual([[16, 17]]);
    expect(matches.filter((m) => m.round === 2).map(pair)).toEqual([
      [1, first[0]?.node],
      [8, 9],
      [4, 13],
      [5, 12],
      [2, 15],
      [7, 10],
      [3, 14],
      [6, 11],
    ]);
    expect(matches.filter((m) => m.round === 5)).toHaveLength(1);
  });

  it('plays a full first round when the count is a power of two', () => {
    const { rounds, matches } = built(16);
    expect(rounds).toBe(4);
    expect(matches.filter((m) => m.round === 1)).toHaveLength(8);
  });

  it('names nodes by round and position, top to bottom', () => {
    const { matches } = built(4);
    expect(matches.map((m) => m.node)).toEqual(['r1-1', 'r1-2', 'r2-1']);
    expect(matches.map((m) => m.position)).toEqual([1, 2, 1]);
  });

  it('refuses fewer than two entries, or a count that is not a whole number', () => {
    expect(singleElimination(1)).toEqual({ ok: false, error: 'too_few_entries' });
    expect(singleElimination(0)).toEqual({ ok: false, error: 'too_few_entries' });
    expect(singleElimination(4.5)).toEqual({ ok: false, error: 'too_few_entries' });
  });

  it('makes n − 1 matches, places every seed once and feeds every match but the final once', () => {
    fc.assert(
      fc.property(sizes, (n) => {
        const { rounds, matches } = built(n);
        expect(matches).toHaveLength(n - 1);
        const placed = matches.flatMap((m) =>
          [m.a, m.b].flatMap((s) => (s.kind === 'seed' ? [s.seed] : [])),
        );
        expect([...placed].sort((x, y) => x - y)).toEqual(
          Array.from({ length: n }, (_, i) => i + 1),
        );
        const fed = matches.flatMap((m) =>
          [m.a, m.b].flatMap((s) => (s.kind === 'winner_of' ? [s.node] : [])),
        );
        const finals = matches.filter((m) => m.round === rounds);
        expect(finals).toHaveLength(1);
        expect([...fed].sort()).toEqual(
          matches
            .filter((m) => m.round < rounds)
            .map((m) => m.node)
            .sort(),
        );
        // A match is only fed by the round just before it.
        for (const m of matches)
          for (const s of [m.a, m.b])
            if (s.kind === 'winner_of')
              expect(matches.find((x) => x.node === s.node)?.round).toBe(m.round - 1);
      }),
    );
  });

  it('gives byes to the best seeds only', () => {
    fc.assert(
      fc.property(sizes, (n) => {
        const { matches } = built(n);
        const firstRound = matches
          .filter((m) => m.round === 1)
          .flatMap((m) => [m.a, m.b].map((s) => (s.kind === 'seed' ? s.seed : 0)));
        const byes = n - firstRound.length;
        // The seeds that play the first round are exactly the last ones.
        expect([...firstRound].sort((x, y) => x - y)).toEqual(
          Array.from({ length: firstRound.length }, (_, i) => byes + i + 1),
        );
      }),
    );
  });

  it('puts the better seed on side A whenever both sides are seeds', () => {
    fc.assert(
      fc.property(sizes, (n) => {
        for (const m of built(n).matches)
          if (m.a.kind === 'seed' && m.b.kind === 'seed') expect(m.a.seed).toBeLessThan(m.b.seed);
      }),
    );
  });

  it('brings seeds 1 to 4 to the semi-finals, and 1 and 2 to the final, when favourites win', () => {
    fc.assert(
      fc.property(fc.integer({ min: 4, max: 70 }), (n) => {
        const { rounds, matches } = built(n);
        const resolved = resolveBracket(matches, favourites(matches));
        if (!resolved.ok) throw new Error(resolved.error);
        const seedsOf = (round: number) =>
          matches
            .filter((m) => m.round === round)
            .flatMap((m) => {
              const state = resolved.nodes.get(m.node);
              return [state?.a, state?.b].map((p) => (p?.kind === 'seed' ? p.seed : 0));
            })
            .sort((x, y) => x - y);
        expect(seedsOf(rounds - 1)).toEqual([1, 2, 3, 4]);
        expect(seedsOf(rounds)).toEqual([1, 2]);
        expect(resolved.champion).toEqual({ kind: 'seed', seed: 1 });
      }),
    );
  });
});

describe('bracketRows', () => {
  const rowsOf = (count: number) => {
    const { matches } = built(count);
    const rows = bracketRows(matches);
    return matches.map((m) => [m.node, rows.get(m.node)]);
  };

  it('is the match’s position where every round is full', () => {
    expect(rowsOf(8)).toEqual([
      ['r1-1', 1],
      ['r1-2', 2],
      ['r1-3', 3],
      ['r1-4', 4],
      ['r2-1', 1],
      ['r2-2', 2],
      ['r3-1', 1],
    ]);
  });

  it('leaves the rows of the byes empty in a preliminary round', () => {
    // Seeds 1, 3 and 2 have byes; 4 v 5 meets seed 1, in the second of the four rows.
    expect(rowsOf(5)).toEqual([
      ['r1-1', 2],
      ['r2-1', 1],
      ['r2-2', 2],
      ['r3-1', 1],
    ]);
    // Six seeds: 4 v 5 feeds the upper semi-final, 3 v 6 the lower one.
    const six = built(6).matches;
    const rows = bracketRows(six);
    for (const m of six.filter((match) => match.round === 1)) {
      const parent = six.find((next) =>
        [next.a, next.b].some((side) => side.kind === 'winner_of' && side.node === m.node),
      );
      expect(Math.ceil((rows.get(m.node) ?? 0) / 2)).toBe(rows.get(parent?.node ?? ''));
    }
  });

  it('gives each match of a round its own row, under the match it leads to', () => {
    fc.assert(
      fc.property(sizes, (count) => {
        const { rounds, matches } = built(count);
        const rows = bracketRows(matches);
        for (let round = 1; round <= rounds; round += 1) {
          const inRound = matches
            .filter((m) => m.round === round)
            .map((m) => rows.get(m.node) ?? 0);
          expect(new Set(inRound).size).toBe(inRound.length);
          expect(Math.min(...inRound)).toBeGreaterThanOrEqual(1);
          expect(Math.max(...inRound)).toBeLessThanOrEqual(2 ** (rounds - round));
        }
        for (const m of matches) {
          for (const [index, side] of [m.a, m.b].entries()) {
            if (side.kind !== 'winner_of') continue;
            expect(rows.get(side.node)).toBe(2 * (rows.get(m.node) ?? 0) - 1 + index);
          }
        }
      }),
    );
  });
});

describe('resolveBracket', () => {
  const { matches } = built(17);

  it('fills the next match with each winner, and waits for the other side', () => {
    const resolved = resolveBracket(matches, new Map([['r1-1', 'b']]));
    if (!resolved.ok) throw new Error(resolved.error);
    expect(resolved.nodes.get('r1-1')).toMatchObject({ state: 'decided', winner: 'b' });
    expect(resolved.nodes.get('r2-1')).toMatchObject({
      state: 'ready',
      a: { kind: 'seed', seed: 1 },
      b: { kind: 'seed', seed: 17 },
    });
    expect(resolved.nodes.get('r3-1')).toMatchObject({ state: 'waiting' });
    expect(resolved.champion).toEqual({ kind: 'pending' });
  });

  it('lets the next opponent through when neither team showed up', () => {
    const resolved = resolveBracket(matches, new Map([['r1-1', 'none']]));
    if (!resolved.ok) throw new Error(resolved.error);
    expect(resolved.nodes.get('r2-1')).toMatchObject({
      state: 'walkover',
      a: { kind: 'seed', seed: 1 },
      b: { kind: 'none' },
      winner: 'a',
    });
    // Seed 1 now waits for the winner of 8 against 9 in the quarter-final.
    const r2 = new Map<string, BracketOutcome>([
      ['r1-1', 'none'],
      ['r2-2', 'a'],
    ]);
    const next = resolveBracket(matches, r2);
    if (!next.ok) throw new Error(next.error);
    expect(next.nodes.get('r3-1')).toMatchObject({
      state: 'ready',
      a: { kind: 'seed', seed: 1 },
      b: { kind: 'seed', seed: 8 },
    });
  });

  it('leaves a match empty when both of its feeders sent nobody, and passes the walkover on', () => {
    const { matches: four } = built(4);
    const resolved = resolveBracket(
      four,
      new Map<string, BracketOutcome>([
        ['r1-1', 'none'],
        ['r1-2', 'none'],
      ]),
    );
    if (!resolved.ok) throw new Error(resolved.error);
    expect(resolved.nodes.get('r2-1')).toMatchObject({ state: 'empty', winner: null });
    expect(resolved.champion).toEqual({ kind: 'none' });
  });

  it('refuses an outcome for a match whose teams are not both known', () => {
    expect(resolveBracket(matches, new Map([['r2-1', 'a']]))).toEqual({
      ok: false,
      error: 'outcome_before_ready',
      node: 'r2-1',
    });
  });

  it('refuses an outcome for a node the bracket does not have', () => {
    expect(resolveBracket(matches, new Map([['r9-9', 'a']]))).toEqual({
      ok: false,
      error: 'unknown_node',
      node: 'r9-9',
    });
  });
});

describe('nodeRound', () => {
  it('reads the round of a node, and nothing from other text', () => {
    expect(nodeRound('r3-2')).toBe(3);
    expect(nodeRound('r12-1')).toBe(12);
    expect(nodeRound('3-2')).toBeNull();
    expect(nodeRound(null)).toBeNull();
  });
});

// A random draw instead of the ranking (maintainer, 1 December 2026: the players want the cup's
// seeds drawn at random): the teams chosen are placed in a random order, which decides the
// pairings and who has a bye.
describe('drawSeeds', () => {
  it('keeps every team once, whatever the random numbers', () => {
    fc.assert(
      fc.property(
        fc.uniqueArray(fc.integer(), { minLength: 0, maxLength: 40 }),
        fc.array(fc.double({ min: 0, max: 1, maxExcluded: true, noNaN: true }), {
          minLength: 40,
          maxLength: 40,
        }),
        (teams, numbers) => {
          let call = 0;
          const drawn = drawSeeds(teams, () => numbers[call++] ?? 0);
          expect([...drawn].sort((x, y) => x - y)).toEqual([...teams].sort((x, y) => x - y));
        },
      ),
    );
  });

  it('does not change the list it is given', () => {
    const teams = ['a', 'b', 'c', 'd'];
    drawSeeds(teams, () => 0);
    expect(teams).toEqual(['a', 'b', 'c', 'd']);
  });

  it('follows the random numbers (Fisher–Yates from the end)', () => {
    // 0 every time: each position swaps with the first, so the last team ends first.
    expect(drawSeeds(['a', 'b', 'c', 'd'], () => 0)).toEqual(['b', 'c', 'd', 'a']);
    // Just under 1: each position keeps its team.
    expect(drawSeeds(['a', 'b', 'c', 'd'], () => 0.999)).toEqual(['a', 'b', 'c', 'd']);
  });
});
