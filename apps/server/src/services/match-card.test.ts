import { schema } from '@ligo/db';
import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { cupMatchDatabase, leagueDatabase } from '../testing.ts';
import { matchCardFacts } from './match-card.ts';
import { writeSeriesGames } from './series.ts';

// What a match's picture is drawn from: a cup match's round and seeds, and a series' maps.

const { game, match } = schema;

describe('matchCardFacts', () => {
  it("gives a cup match its round, in the bracket's shape, and each team's seed", () => {
    const { db, id } = cupMatchDatabase();
    expect(matchCardFacts(db, id)).toMatchObject({
      cupRound: { round: 2, rounds: 3, firstRoundMatches: 1 },
      seeds: { a: 2, b: 3 },
      maps: [],
    });
  });

  it("lists a series' maps in order, with their names and whether they went to overtime", () => {
    const { db, id } = cupMatchDatabase();
    db.transaction((tx) => {
      writeSeriesGames(
        tx,
        id,
        [
          { a: 7, b: 5 },
          { a: 4, b: 7 },
          { a: 8, b: 6 },
        ],
        'final',
      );
    });
    db.update(game).set({ map: 'Clubhouse' }).where(eq(game.matchId, id)).run();
    db.update(game)
      .set({ map: 'Bank' })
      .where(eq(game.id, db.select().from(game).where(eq(game.matchId, id)).all()[1]?.id ?? 0))
      .run();
    db.update(match).set({ status: 'validated' }).where(eq(match.id, id)).run();
    expect(matchCardFacts(db, id)?.maps).toEqual([
      { name: 'Clubhouse', scoreA: 7, scoreB: 5, overtime: false },
      { name: 'Bank', scoreA: 4, scoreB: 7, overtime: false },
      { name: 'Clubhouse', scoreA: 8, scoreB: 6, overtime: true },
    ]);
  });

  it('gives a league match no round, no seeds and no list of maps', () => {
    expect(matchCardFacts(leagueDatabase(), 1)).toMatchObject({
      cupRound: null,
      seeds: null,
      maps: [],
    });
  });
});
