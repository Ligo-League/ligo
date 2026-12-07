import { schema } from '@ligo/db';
import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { leagueDatabase } from '../testing.ts';
import { createCup } from './cup.ts';
import { matchCardFacts } from './match-card.ts';
import { ensurePlayer } from './players.ts';
import { writeSeriesGames } from './series.ts';

// What a match's picture is drawn from: a cup match's round and seeds, and a series' maps.

const { game, match, slot, team } = schema;

const slotOf = (db: ReturnType<typeof leagueDatabase>, tag: string) =>
  db
    .select({ id: slot.id })
    .from(slot)
    .innerJoin(team, eq(slot.teamId, team.id))
    .where(eq(team.tag, tag))
    .get()?.id ?? 0;

/** Five seeds: a preliminary round (4 v 5), the semi-finals in best of 3, then the final. */
function cupMatch() {
  const db = leagueDatabase();
  const owner = {
    discordUserId: '994597181476569170',
    playerId: ensurePlayer(
      db,
      { orgId: 1, discordUserId: '994597181476569170', displayName: 'X' },
      1,
    ).id,
  };
  const created = createCup(
    db,
    owner,
    { orgSlug: 'mlb-group', compSlug: 'lfr', seasonId: 1, staffIds: [] },
    {
      seeds: ['ALP', 'BRV', 'CHA', 'XRA', 'YAN'].map((tag) => ({ slotId: slotOf(db, tag) })),
      rounds: [
        { best_of: 1, starts_on: '2026-12-02', ends_on: '2026-12-06' },
        { best_of: 3, starts_on: '2026-12-07', ends_on: '2026-12-10' },
        { best_of: 5, starts_on: '2026-12-20', ends_on: '2026-12-20', fixed_time: '20:00' },
      ],
    },
    5000,
  );
  if (!created.ok) throw new Error(created.error);
  // Seeds 2 and 3 meet in the second semi-final.
  const id =
    db
      .select()
      .from(match)
      .where(eq(match.stageId, created.stageId))
      .all()
      .find((row) => row.bracketNode === 'r2-2')?.id ?? 0;
  return { db, id };
}

describe('matchCardFacts', () => {
  it("gives a cup match its round, in the bracket's shape, and each team's seed", () => {
    const { db, id } = cupMatch();
    expect(matchCardFacts(db, id)).toMatchObject({
      cupRound: { round: 2, rounds: 3, firstRoundMatches: 1 },
      seeds: { a: 2, b: 3 },
      maps: [],
    });
  });

  it("lists a series' maps in order, with their names and whether they went to overtime", () => {
    const { db, id } = cupMatch();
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
