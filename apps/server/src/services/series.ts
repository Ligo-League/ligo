import { checkSeries, type GameScoreSettings } from '@ligo/core';
import { schema, type Db, type LeagueMatch } from '@ligo/db';
import { and, eq, ne } from 'drizzle-orm';

// Results of matches played over several maps (BO3, BO5; Coupe de France, maintainer,
// 2 December 2026). Each map is a game, numbered from 1; the veto may have created them already
// with their map and bans, which are kept.

const { game } = schema;

type Tx = Parameters<Parameters<Db['transaction']>[0]>[0];

export interface MapScore {
  a: number;
  b: number;
}

export type ScoreEntry =
  | { ok: true; score: MapScore; maps: MapScore[] | null }
  | { ok: false; error: 'invalid_score' | 'invalid_series' | 'unsupported_series' }
  | { ok: false; error: 'impossible_score'; rule: GameScoreSettings };

/**
 * The score a result entry gives a match: its one map's rounds in a best of 1, the maps won in a
 * series, whose maps must make a finished result (core `checkSeries`). A series entered without
 * its maps (the Discord command) is refused: it is entered map by map on the website.
 */
export function readScoreEntry(
  found: Pick<LeagueMatch, 'bestOf'>,
  rule: GameScoreSettings | null,
  entry: { scoreA: number; scoreB: number; maps?: readonly MapScore[] | null },
): ScoreEntry {
  if (found.bestOf === 1) {
    const { scoreA, scoreB } = entry;
    const whole = [scoreA, scoreB].every((score) => Number.isSafeInteger(score) && score >= 0);
    if (!whole || scoreA === scoreB) return { ok: false, error: 'invalid_score' };
    if (rule && !checkSeries(1, [{ a: scoreA, b: scoreB }], rule).ok) {
      return { ok: false, error: 'impossible_score', rule };
    }
    return { ok: true, score: { a: scoreA, b: scoreB }, maps: null };
  }
  if (!entry.maps) return { ok: false, error: 'unsupported_series' };
  const maps = entry.maps.map((one) => ({ a: one.a, b: one.b }));
  const checked = checkSeries(found.bestOf, maps, rule);
  if (checked.ok) return { ok: true, score: checked.maps, maps };
  if (checked.error === 'impossible_score') {
    // Without a rule, an impossible map is a draw or not a whole number.
    return rule
      ? { ok: false, error: 'impossible_score', rule }
      : { ok: false, error: 'invalid_score' };
  }
  return { ok: false, error: 'invalid_series' };
}

/**
 * Writes a series' maps as games 1 to n with `status`, keeping each map's name and bans, and
 * makes void the games after the last map played (a BO3 won 2-0 never plays its third map, whose
 * replays are then owed by nobody). Returns the first game's ID.
 */
export function writeSeriesGames(
  tx: Tx,
  matchId: number,
  maps: readonly MapScore[],
  status: 'pending' | 'final',
): number {
  const existing = tx.select().from(game).where(eq(game.matchId, matchId)).all();
  let firstId = 0;
  maps.forEach((map, index) => {
    const n = index + 1;
    const row = existing.find((candidate) => candidate.n === n);
    const values = {
      scoreA: map.a,
      scoreB: map.b,
      forfeitSide: null,
      forfeitCounts: true,
      status,
    };
    const id = row
      ? (tx.update(game).set(values).where(eq(game.id, row.id)).run(), row.id)
      : tx
          .insert(game)
          .values({ matchId, n, bansJson: [], ...values })
          .returning({ id: game.id })
          .get().id;
    if (n === 1) firstId = id;
  });
  for (const row of existing) {
    if (row.n > maps.length && row.status !== 'void') {
      tx.update(game).set({ status: 'void' }).where(eq(game.id, row.id)).run();
    }
  }
  return firstId;
}

/**
 * Sets every game of the match that is not void: `final` when its result counts, `void` when a
 * report is refused. In a best of 1, its one game.
 */
export function setGamesStatus(tx: Tx, matchId: number, status: 'final' | 'void'): void {
  tx.update(game)
    .set({ status })
    .where(and(eq(game.matchId, matchId), ne(game.status, 'void')))
    .run();
}

/**
 * The score shown for a match, reported or final: a best of 1's rounds, a series' maps won, and
 * who forfeited, if anyone. Null before any result.
 */
export function shownScore(found: Pick<LeagueMatch, 'game' | 'series'>): {
  scoreA: number;
  scoreB: number;
  forfeitSide: LeagueMatch['games'][number]['forfeitSide'];
} | null {
  if (!found.game) return null;
  const { forfeitSide } = found.game;
  if (found.series && forfeitSide === null) {
    return { scoreA: found.series.a, scoreB: found.series.b, forfeitSide };
  }
  return { scoreA: found.game.scoreA, scoreB: found.game.scoreB, forfeitSide };
}
