import { checkSeries, type GameScoreSettings } from '@ligo/core';
import { schema, type Db, type LeagueMatch } from '@ligo/db';
import { and, eq, ne } from 'drizzle-orm';

// Results of matches played over several maps (BO3, BO5; Coupe de France, maintainer,
// 2 December 2026). Each map is a game, numbered from 1; the veto may have created them already
// with their map and bans, which are kept.

const { game, season } = schema;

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

/** The season's map pool (`settings.map_pool`): empty where it has none. */
export function seasonMapPool(db: Pick<Db, 'select'>, seasonId: number): readonly string[] {
  return (
    db.select({ settings: season.settingsJson }).from(season).where(eq(season.id, seasonId)).get()
      ?.settings.map_pool ?? []
  );
}

/**
 * Each game's map as stored, void games included: a refused report voids its games, which keep
 * the veto's maps for the next report.
 */
export function storedMapNames(db: Pick<Db, 'select'>, matchId: number): Map<number, string> {
  const rows = db.select({ n: game.n, map: game.map }).from(game).where(eq(game.matchId, matchId));
  return new Map(rows.all().flatMap((row) => (row.map === null ? [] : [[row.n, row.map]])));
}

type NamesRead = { ok: true; names: (string | null)[] };
/** A name outside the season's pool. */
type UnknownMap = { ok: false; error: 'unknown_map' };
export type MapNames = NamesRead | UnknownMap | { ok: false; error: 'map_required' };

/**
 * The names given to a series' maps played whose game has none, as the veto did not run on Ligo,
 * in map order: each from the season's pool, and required of a team (`required`) so that the
 * replays find their game. A map the veto named keeps its name: a name sent for it is ignored
 * (null here). Without a pool, no name is asked or taken.
 */
export function readMapNames(
  db: Pick<Db, 'select'>,
  found: Pick<LeagueMatch, 'id' | 'seasonId'>,
  maps: readonly MapScore[],
  names: readonly (string | null)[] | null | undefined,
  required: true,
): MapNames;
export function readMapNames(
  db: Pick<Db, 'select'>,
  found: Pick<LeagueMatch, 'id' | 'seasonId'>,
  maps: readonly MapScore[],
  names: readonly (string | null)[] | null | undefined,
  required: false,
): NamesRead | UnknownMap;
export function readMapNames(
  db: Pick<Db, 'select'>,
  found: Pick<LeagueMatch, 'id' | 'seasonId'>,
  maps: readonly MapScore[],
  names: readonly (string | null)[] | null | undefined,
  required: boolean,
): MapNames {
  const pool = seasonMapPool(db, found.seasonId);
  const named = storedMapNames(db, found.id);
  const read: (string | null)[] = [];
  for (const [index] of maps.entries()) {
    if (pool.length === 0 || named.has(index + 1)) {
      read.push(null);
      continue;
    }
    const name = names?.[index] ?? null;
    if (name === null && required) return { ok: false, error: 'map_required' };
    if (name !== null && !pool.includes(name)) return { ok: false, error: 'unknown_map' };
    read.push(name);
  }
  return { ok: true, names: read };
}

/**
 * Writes a series' maps as games 1 to n with `status`, keeping each map's name and bans, and
 * makes void the games after the last map played (a BO3 won 2-0 never plays its third map, whose
 * replays are then owed by nobody). A map without a name takes the one in `names` (`readMapNames`),
 * if any. Returns the games' IDs, in map order.
 */
export function writeSeriesGames(
  tx: Tx,
  matchId: number,
  maps: readonly MapScore[],
  status: 'pending' | 'final',
  names: readonly (string | null)[] = [],
): number[] {
  const existing = tx.select().from(game).where(eq(game.matchId, matchId)).all();
  const ids = maps.map((map, index) => {
    const n = index + 1;
    const row = existing.find((candidate) => candidate.n === n);
    const name = names[index] ?? null;
    const values = {
      scoreA: map.a,
      scoreB: map.b,
      forfeitSide: null,
      forfeitCounts: true,
      status,
      // The veto's name, when it ran, is never replaced.
      ...(name !== null && (row?.map ?? null) === null ? { map: name } : {}),
    };
    if (row) {
      tx.update(game).set(values).where(eq(game.id, row.id)).run();
      return row.id;
    }
    return tx
      .insert(game)
      .values({ matchId, n, bansJson: [], ...values })
      .returning({ id: game.id })
      .get().id;
  });
  for (const row of existing) {
    if (row.n > maps.length && row.status !== 'void') {
      tx.update(game).set({ status: 'void' }).where(eq(game.id, row.id)).run();
    }
  }
  return ids;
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
