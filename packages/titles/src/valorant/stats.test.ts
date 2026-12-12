import { describe, expect, it } from 'vitest';
import {
  checkStatRow,
  computeDerived,
  gameFilledValues,
  manualMetrics,
  statsOf,
} from '../stats.ts';
import { VALORANT_STATS } from './stats.ts';

// Valorant's stats (maintainer, 12 December 2026): the grid asks for kills, deaths and assists
// per player and map, as R6's did before replays; the rounds played come from the map's score;
// the rest is computed from totals. A map of 24 rounds, as 13-11.

const MAP = { rounds: 24 };

describe('the Valorant metric schema', () => {
  it('asks for kills, deaths and assists, and is Valorant’s', () => {
    expect(manualMetrics(VALORANT_STATS).map((metric) => metric.key)).toEqual([
      'kills',
      'deaths',
      'assists',
    ]);
    expect(statsOf('valorant')).toBe(VALORANT_STATS);
    for (const metric of [...VALORANT_STATS.metrics, ...VALORANT_STATS.derived]) {
      expect(metric.label.fr).not.toBe('');
      expect(metric.label.en).not.toBe('');
    }
  });

  it('fills the rounds played from the map’s score', () => {
    expect(gameFilledValues(VALORANT_STATS, MAP)).toEqual({ rounds_played: 24 });
  });

  it('refuses what cannot happen, revives counted: two deaths a round at most', () => {
    const values = { kills: 20, deaths: 15, assists: 6 };
    expect(checkStatRow(VALORANT_STATS, MAP, values)).toEqual([]);
    expect(checkStatRow(VALORANT_STATS, MAP, { ...values, deaths: 49 })).toEqual([
      { metric: 'deaths', error: 'above_max', limit: 48 },
    ]);
    expect(checkStatRow(VALORANT_STATS, MAP, { ...values, assists: null })).toEqual([
      { metric: 'assists', error: 'required' },
    ]);
  });

  it('computes K/D, KDA, kills per round and +/- from totals', () => {
    expect(
      computeDerived(VALORANT_STATS, { kills: 20, deaths: 16, assists: 8, rounds_played: 24 }),
    ).toEqual({ kd: 1.25, kda: 1.75, kpr: 20 / 24, plus_minus: 4 });
    // Kills alone, and kills with assists, when the player never died.
    expect(
      computeDerived(VALORANT_STATS, { kills: 5, deaths: 0, assists: 2, rounds_played: 13 }),
    ).toMatchObject({ kd: 5, kda: 7 });
  });
});
