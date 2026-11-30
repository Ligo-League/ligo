import type { MossGap } from '@ligo/core';
import { schema, type Db, type LeagueMatch } from '@ligo/db';
import { and, asc, eq, isNull, ne } from 'drizzle-orm';
import { mossCheck } from './moss.ts';

// What a result waits for before it can count (design doc section 4, "Invariants"): every MOSS
// file where the league asks for them (M-47; 5-10), and both teams' replays where it asks for
// those (M-49; 5-11). The teams can never get past them; league staff may, with a written reason
// that the audit log keeps. A forfeit waits for nothing.

const { competition, game, replayFile, replaySegment, season } = schema;

/** A game a team owes its own recording of (M-49): none of its files is in that game yet. */
export interface ReplayGap {
  game: number;
  side: 'a' | 'b';
}

export type ValidationBlocker =
  { kind: 'moss'; gaps: MossGap[] } | { kind: 'replays'; gaps: ReplayGap[] };

export const WAIVER_MAX_LENGTH = 500;

/**
 * Where the league requires replays, each team's own recording of each game played: a file its
 * player's game recorded, in a lobby the stitch put in that game. A forfeited game owes none.
 */
export function replayGaps(db: Pick<Db, 'select'>, found: LeagueMatch): ReplayGap[] | null {
  const rules = db
    .select({ ruleset: competition.rulesetJson })
    .from(season)
    .innerJoin(competition, eq(season.competitionId, competition.id))
    .where(eq(season.id, found.seasonId))
    .get();
  if (!rules?.ruleset.replays.required) return null;
  const games = db
    .select({ id: game.id, n: game.n })
    .from(game)
    .where(and(eq(game.matchId, found.id), ne(game.status, 'void'), isNull(game.forfeitSide)))
    .orderBy(asc(game.n))
    .all();
  const recorded = db
    .select({ gameId: replaySegment.gameId, side: replayFile.recordedSide })
    .from(replayFile)
    .innerJoin(
      replaySegment,
      and(
        eq(replaySegment.matchId, replayFile.matchId),
        eq(replaySegment.lobbyId, replayFile.lobbyId),
      ),
    )
    .where(and(eq(replayFile.matchId, found.id), eq(replaySegment.status, 'ok')))
    .all();
  const has = (gameId: number, side: 'a' | 'b') =>
    recorded.some((row) => row.gameId === gameId && row.side === side);
  return games.flatMap((row) =>
    (['a', 'b'] as const).flatMap((side) => (has(row.id, side) ? [] : [{ game: row.n, side }])),
  );
}

export function validationBlockers(
  db: Pick<Db, 'select'>,
  found: LeagueMatch,
): ValidationBlocker[] {
  const blockers: ValidationBlocker[] = [];
  const moss = mossCheck(db, found);
  if (moss.required && moss.gaps.length > 0) blockers.push({ kind: 'moss', gaps: moss.gaps });
  const replays = replayGaps(db, found);
  if (replays && replays.length > 0) blockers.push({ kind: 'replays', gaps: replays });
  return blockers;
}

/** Staff's reason for validating anyway, trimmed; null when none was written. */
export function readWaiver(raw: string | null | undefined): string | null {
  const reason = raw?.trim().slice(0, WAIVER_MAX_LENGTH) ?? '';
  return reason === '' ? null : reason;
}
