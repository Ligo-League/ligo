import type { SchedulingSettings } from '@ligo/core';
import { and, asc, desc, eq, inArray, isNull, lte, or, sql } from 'drizzle-orm';
import type { Db } from '../client.ts';
import {
  competition,
  division,
  evidence,
  game,
  match,
  matchSlot,
  player,
  season,
  slot,
  stage,
  stageEntry,
  team,
} from '../schema/index.ts';

type MatchRow = typeof match.$inferSelect;
type GameRow = typeof game.$inferSelect;
type StageRow = typeof stage.$inferSelect;

export interface MatchTeam {
  teamId: number;
  name: string;
  tag: string;
}

export interface LeagueMatch {
  id: number;
  competitionId: number;
  seasonId: number;
  stageId: number;
  /** A league's round robin, or a bracket such as the cup (`single_elim`). */
  stageKind: StageRow['kind'];
  /** The match's place in a bracket (`r{round}-{position}`, core `singleElimination`). */
  bracketNode: string | null;
  /** Null for a stage that spans divisions, such as a cup. */
  division: {
    id: number;
    name: string;
    categoryPrefix: string;
    /** Its own results channel, when it has one. */
    resultsChannelId: string | null;
  } | null;
  week: number | null;
  bestOf: number;
  status: MatchRow['status'];
  a: MatchTeam;
  b: MatchTeam;
  /** The planned week of play: `start` included, `end` excluded. */
  window: { start: number; end: number };
  /** The agreed or automatic start of the match, when one is set. */
  scheduledAt: number | null;
  autoScheduled: boolean;
  /** When the result came to count (validated or forfeit); null before. */
  validatedAt: number | null;
  /** The players who reported and confirmed the result, when a team did. */
  reportedBy: number | null;
  confirmedBy: number | null;
  /** The first game, which is the whole match in a best of 1. */
  game: Pick<GameRow, 'id' | 'scoreA' | 'scoreB' | 'forfeitSide' | 'status'> | null;
  /** Every game of the match by its number, void ones aside: one per map of a series. */
  games: Pick<GameRow, 'id' | 'n' | 'map' | 'scoreA' | 'scoreB' | 'forfeitSide' | 'status'>[];
  /**
   * In a series (best of 3 or 5), the maps each side won so far, from its games with a decided
   * score, reported or final; null in a best of 1, whose score is its one game's.
   */
  series: { a: number; b: number } | null;
}

/**
 * Matches between two known teams, for one season or one match ID, ordered by division, week and
 * ID. A match whose sides are not both stage entries yet (a bracket slot waiting for a winner)
 * is left out.
 */
export function listLeagueMatches(
  db: Pick<Db, 'select'>,
  filter: { seasonId: number } | { matchId: number },
): LeagueMatch[] {
  const rows = db
    .select({
      match,
      competitionId: season.competitionId,
      seasonId: season.id,
      stageKind: stage.kind,
      division,
    })
    .from(match)
    .innerJoin(stage, eq(match.stageId, stage.id))
    .innerJoin(season, eq(stage.seasonId, season.id))
    .leftJoin(division, eq(stage.divisionId, division.id))
    .where('seasonId' in filter ? eq(season.id, filter.seasonId) : eq(match.id, filter.matchId))
    .orderBy(asc(division.level), asc(match.week), asc(match.id))
    .all();
  const matchIds = rows.map((row) => row.match.id);

  const sides = db
    .select({
      matchId: matchSlot.matchId,
      side: matchSlot.side,
      teamId: team.id,
      name: team.name,
      tag: team.tag,
    })
    .from(matchSlot)
    .innerJoin(stageEntry, eq(matchSlot.sourceRef, stageEntry.id))
    // The team that played the side when its place moved on since; else the place's team; a
    // team invited to a cup is entered directly.
    .leftJoin(slot, eq(stageEntry.slotId, slot.id))
    .innerJoin(
      team,
      sql`${team.id} = coalesce(${matchSlot.teamId}, ${slot.teamId}, ${stageEntry.teamId})`,
    )
    .where(and(inArray(matchSlot.matchId, matchIds), eq(matchSlot.sourceKind, 'entry')))
    .all();
  const games = db
    .select()
    .from(game)
    .where(inArray(game.matchId, matchIds))
    .orderBy(asc(game.n))
    .all();

  const matches: LeagueMatch[] = [];
  for (const row of rows) {
    const side = (which: 'a' | 'b') =>
      sides.find((candidate) => candidate.matchId === row.match.id && candidate.side === which);
    const a = side('a');
    const b = side('b');
    if (!a || !b) continue;
    // The first game even when void (a refused report): it is reused, never inserted again.
    const first = games.find(
      (candidate) => candidate.matchId === row.match.id && candidate.n === 1,
    );
    const own = games.filter(
      (candidate) => candidate.matchId === row.match.id && candidate.status !== 'void',
    );
    const decided = own.filter((one) => one.forfeitSide === null && one.scoreA !== one.scoreB);
    matches.push({
      id: row.match.id,
      competitionId: row.competitionId,
      seasonId: row.seasonId,
      stageId: row.match.stageId,
      stageKind: row.stageKind,
      bracketNode: row.match.bracketNode,
      division: row.division && {
        id: row.division.id,
        name: row.division.name,
        categoryPrefix: row.division.categoryPrefix,
        resultsChannelId: row.division.resultsChannelId,
      },
      week: row.match.week,
      bestOf: row.match.bestOf,
      status: row.match.status,
      a: { teamId: a.teamId, name: a.name, tag: a.tag },
      b: { teamId: b.teamId, name: b.name, tag: b.tag },
      window: { start: row.match.windowStart, end: row.match.windowEnd },
      scheduledAt: row.match.scheduledAt,
      autoScheduled: row.match.autoScheduled,
      validatedAt: row.match.validatedAt,
      reportedBy: row.match.reportedBy,
      confirmedBy: row.match.confirmedBy,
      game: first
        ? {
            id: first.id,
            scoreA: first.scoreA,
            scoreB: first.scoreB,
            forfeitSide: first.forfeitSide,
            status: first.status,
          }
        : null,
      games: own.map((one) => ({
        id: one.id,
        n: one.n,
        map: one.map,
        scoreA: one.scoreA,
        scoreB: one.scoreB,
        forfeitSide: one.forfeitSide,
        status: one.status,
      })),
      series:
        row.match.bestOf > 1
          ? {
              a: decided.filter((one) => one.scoreA > one.scoreB).length,
              b: decided.filter((one) => one.scoreB > one.scoreA).length,
            }
          : null,
    });
  }
  return matches;
}

/**
 * The latest score screenshot of a match: the one the current report rests on. Its ID also
 * marks which report a button belongs to. A series' report has one screenshot per map, written
 * together; the first map's names it, so the other maps' rows are passed over.
 */
export function latestScoreEvidence(db: Pick<Db, 'select'>, matchId: number) {
  return db
    .select({ evidence })
    .from(evidence)
    .leftJoin(game, eq(evidence.gameId, game.id))
    .where(
      and(
        eq(evidence.matchId, matchId),
        eq(evidence.kind, 'score_screenshot'),
        or(isNull(game.n), eq(game.n, 1)),
      ),
    )
    .orderBy(desc(evidence.id))
    .get()?.evidence;
}

export interface MapScreenshot {
  evidence: typeof evidence.$inferSelect;
  /** The map's number in the match; null for a row kept without its game. */
  n: number | null;
  map: string | null;
}

/**
 * The screenshots of the match's current report, one per map played, in map order: the rows
 * written with the one `latestScoreEvidence` names, by the same person at the same time.
 */
export function reportScreenshots(db: Pick<Db, 'select'>, matchId: number): MapScreenshot[] {
  const first = latestScoreEvidence(db, matchId);
  if (!first) return [];
  return db
    .select({ evidence, n: game.n, map: game.map })
    .from(evidence)
    .leftJoin(game, eq(evidence.gameId, game.id))
    .where(
      and(
        eq(evidence.matchId, matchId),
        eq(evidence.kind, 'score_screenshot'),
        eq(evidence.at, first.at),
        eq(evidence.uploadedBy, first.uploadedBy),
      ),
    )
    .orderBy(asc(sql`coalesce(${game.n}, 1)`), asc(evidence.id))
    .all();
}

/**
 * Every score screenshot of a match, for its league's staff, whatever became of the report:
 * the newest report first, each in map order, with who sent it.
 */
export function matchScreenshots(
  db: Pick<Db, 'select'>,
  matchId: number,
): (MapScreenshot & { uploadedBy: string })[] {
  return db
    .select({ evidence, n: game.n, map: game.map, uploadedBy: player.displayName })
    .from(evidence)
    .leftJoin(game, eq(evidence.gameId, game.id))
    .innerJoin(player, eq(evidence.uploadedBy, player.id))
    .where(and(eq(evidence.matchId, matchId), eq(evidence.kind, 'score_screenshot')))
    .orderBy(desc(evidence.at), asc(sql`coalesce(${game.n}, 1)`), asc(evidence.id))
    .all();
}

/**
 * Matches still to play with no time set whose week of play has ended by `now`, in any league,
 * with the scheduling settings of their competition: what the clock looks at.
 */
export function listMatchesWithoutTime(
  db: Pick<Db, 'select'>,
  now: number,
): { matchId: number; competitionId: number; scheduling: SchedulingSettings }[] {
  return db
    .select({
      matchId: match.id,
      competitionId: competition.id,
      scheduling: competition.schedulingJson,
    })
    .from(match)
    .innerJoin(stage, eq(match.stageId, stage.id))
    .innerJoin(season, eq(stage.seasonId, season.id))
    .innerJoin(competition, eq(season.competitionId, competition.id))
    .where(
      and(
        eq(match.status, 'scheduled'),
        isNull(match.scheduledAt),
        lte(match.windowEnd, now),
        // A cup match has no extension: staff set the time when the teams did not agree one.
        eq(stage.kind, 'round_robin'),
      ),
    )
    .orderBy(asc(match.id))
    .all();
}
