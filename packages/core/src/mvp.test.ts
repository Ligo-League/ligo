import { describe, expect, it } from 'vitest';
import { mvpRanking, mvpScore, type MvpPlayer } from './mvp.ts';
import { rulesetSchema } from './settings.ts';

// The MVP of a map and of a match (maintainer, 17 December 2026): a weighted score over a
// player's totals. A map's MVP is its best player, from either team; a match's comes from the team
// that won it. The SVP is the best player of the other team.

const WEIGHTS = rulesetSchema.parse({ result_validation: 'staff' }).mvp;
const player = (key: string, side: 'a' | 'b', totals: MvpPlayer['totals']): MvpPlayer => ({
  key,
  side,
  totals,
});

describe('mvpScore', () => {
  it('adds each figure times its weight, LFR’s by default', () => {
    expect(
      mvpScore(
        {
          rounds_played: 12,
          kills: 10,
          clutch_wins: 1,
          opening_kills: 2,
          rounds_kost: 9,
          assists: 3,
          trade_kills: 2,
          deaths: 6,
          opening_deaths: 1,
        },
        WEIGHTS,
      ),
    ).toBe(10 + 1 + 1 + 4.5 + 0.75 + 0.5 - 3 - 0.25);
  });

  it('counts a missing figure as zero, and keeps two decimals', () => {
    expect(mvpScore({}, WEIGHTS)).toBe(0);
    expect(mvpScore({ kills: 3 }, { ...WEIGHTS, kills: 0.1 })).toBe(0.3);
  });
});

describe('mvpRanking', () => {
  const players = [
    player('a1', 'a', { kills: 8 }),
    player('b1', 'b', { kills: 12 }),
    player('a2', 'a', { kills: 5 }),
    player('b2', 'b', { kills: 10 }),
  ];

  it('gives a map’s MVP to its best player, the SVP to the other team’s best', () => {
    const ranking = mvpRanking(players, WEIGHTS, null);
    expect(ranking.players.map((row) => row.key)).toEqual(['b1', 'b2', 'a1', 'a2']);
    expect(ranking).toMatchObject({ mvp: 'b1', svp: 'a1' });
  });

  it('gives a match’s MVP to the winners, even when a loser scored more', () => {
    expect(mvpRanking(players, WEIGHTS, 'a')).toMatchObject({ mvp: 'a1', svp: 'b1' });
  });

  it('breaks an equal score by kills, then deaths, then KOST rounds', () => {
    const order = (list: MvpPlayer[]) =>
      mvpRanking(list, WEIGHTS, null).players.map((row) => row.key);
    // 10 points each.
    expect(
      order([player('x', 'a', { kills: 10 }), player('y', 'b', { kills: 11, deaths: 2 })]),
    ).toEqual(['y', 'x']);
    expect(
      order([
        player('x', 'a', { kills: 9, deaths: 2, clutch_wins: 1 }),
        player('y', 'b', { kills: 9 }),
      ]),
    ).toEqual(['y', 'x']);
    expect(
      order([
        player('x', 'a', { kills: 9, clutch_wins: 1 }),
        player('y', 'b', { kills: 9, rounds_kost: 2 }),
      ]),
    ).toEqual(['y', 'x']);
  });

  it('names nobody without players, and no SVP when one team has none', () => {
    expect(mvpRanking([], WEIGHTS, null)).toEqual({ players: [], mvp: null, svp: null });
    const alone = [player('a1', 'a', { kills: 1 })];
    expect(mvpRanking(alone, WEIGHTS, null)).toMatchObject({ mvp: 'a1', svp: null });
    expect(mvpRanking(alone, WEIGHTS, 'b')).toMatchObject({ mvp: null, svp: 'a1' });
  });
});
