import {
  clearReplayStats,
  enqueueJob,
  listLeagueMatches,
  schema,
  writeReplayStats,
  type Db,
  type LeagueMatch,
  type Tx,
} from '@ligo/db';
import { and, asc, eq, inArray } from 'drizzle-orm';
import { requireStaff, type Actor } from './permissions.ts';
import { ensurePlayer } from './players.ts';
import {
  linkAccounts,
  replayAccounts,
  unlinkAccount,
  type AccountLink,
  type LinkError,
  type ReplayAccounts,
} from './replay-accounts.ts';
import { replayGaps, type ReplayGap } from './validation-gates.ts';

// The staff's replay review page (design doc section 8, "Stitching re-hosted games"; 5-11): each
// game's stitch plan with its checks and rounds, the match's lobbies and their files, and what
// the replays told staff. Staff apply a plan the checks left to them, hand a game back to Ligo,
// ignore a lobby or restore it, say which team called a re-host, and have the raw files read
// again with the current parser build, and link the game accounts of players Ligo does not know
// (M-64). Each change is audited and
// stitches the match again; a game staff applied keeps its plan until they hand it back.

const { auditLog, game, gameRound, replayAlert, replayFile, replaySegment } = schema;

type Side = 'a' | 'b';

export interface ReviewGame {
  id: number;
  n: number;
  map: string | null;
  score: { a: number; b: number };
  stitchStatus: (typeof game.$inferSelect)['stitchStatus'];
  statsSource: (typeof game.$inferSelect)['statsSource'];
  checks: { code: string; ok: boolean | null }[];
  rounds: {
    n: number | null;
    lobbyId: string | null;
    localN: number | null;
    winner: Side | null;
    reason: string | null;
  }[];
  /** The rounds the plan counts for each team. */
  planScore: { a: number; b: number };
}

export interface ReviewLobby {
  id: number;
  lobbyId: string;
  status: (typeof replaySegment.$inferSelect)['status'];
  issue: string | null;
  gameN: number | null;
  rehostCalledBy: Side | null;
  files: number;
  /** Files each team's own players recorded. */
  recorded: { a: number; b: number };
  mismatches: number;
}

export interface ReplayReview {
  games: ReviewGame[];
  lobbies: ReviewLobby[];
  /** Each game a team still owes its own recording of, where the league requires replays. */
  gaps: ReplayGap[] | null;
  alerts: (typeof replayAlert.$inferSelect)[];
  /** Who played, by game account, for staff to link to Ligo's players. */
  players: ReplayAccounts;
  /** Players of a team to recognise it by (`replays.min_known_players`). */
  minKnown: number;
}

const minKnownOf = (db: Pick<Db, 'select'>, found: LeagueMatch): number =>
  db
    .select({ ruleset: schema.competition.rulesetJson })
    .from(schema.competition)
    .where(eq(schema.competition.id, found.competitionId))
    .get()?.ruleset.replays.min_known_players ?? 1;

export function replayReview(db: Pick<Db, 'select'>, found: LeagueMatch): ReplayReview {
  const games = db.select().from(game).where(eq(game.matchId, found.id)).orderBy(asc(game.n)).all();
  const segments = db
    .select()
    .from(replaySegment)
    .where(eq(replaySegment.matchId, found.id))
    .orderBy(asc(replaySegment.startedAt))
    .all();
  const lobbyOf = new Map(segments.map((s) => [s.id, s.lobbyId]));
  const rounds =
    games.length === 0
      ? []
      : db
          .select()
          .from(gameRound)
          .where(
            inArray(
              gameRound.gameId,
              games.map((g) => g.id),
            ),
          )
          .orderBy(asc(gameRound.id))
          .all();
  const files = db
    .select({
      lobbyId: replayFile.lobbyId,
      recordedSide: replayFile.recordedSide,
      verified: replayFile.verified,
    })
    .from(replayFile)
    .where(eq(replayFile.matchId, found.id))
    .all();

  return {
    games: games.map((row) => {
      const own = rounds.filter((r) => r.gameId === row.id);
      const counted = own.filter((r) => r.n !== null);
      return {
        id: row.id,
        n: row.n,
        map: row.map,
        score: { a: row.scoreA, b: row.scoreB },
        stitchStatus: row.stitchStatus,
        statsSource: row.statsSource,
        checks: row.stitchChecksJson ?? [],
        rounds: own.map((r) => ({
          n: r.n,
          lobbyId: r.segmentId === null ? null : (lobbyOf.get(r.segmentId) ?? null),
          localN: r.localN,
          winner: r.winnerSide,
          reason: r.reason,
        })),
        planScore: {
          a: counted.filter((r) => r.winnerSide === 'a').length,
          b: counted.filter((r) => r.winnerSide === 'b').length,
        },
      };
    }),
    lobbies: segments.map((s) => {
      const own = files.filter((f) => f.lobbyId === s.lobbyId);
      return {
        id: s.id,
        lobbyId: s.lobbyId,
        status: s.status,
        issue: s.issue,
        gameN: games.find((g) => g.id === s.gameId)?.n ?? null,
        rehostCalledBy: s.rehostCalledBy,
        files: own.length,
        recorded: {
          a: own.filter((f) => f.recordedSide === 'a').length,
          b: own.filter((f) => f.recordedSide === 'b').length,
        },
        mismatches: own.filter((f) => f.verified === 'mismatch').length,
      };
    }),
    players: replayAccounts(db, found),
    minKnown: minKnownOf(db, found),
    gaps: replayGaps(db, found),
    alerts: db
      .select()
      .from(replayAlert)
      .where(eq(replayAlert.matchId, found.id))
      .orderBy(asc(replayAlert.id))
      .all(),
  };
}

export type ReviewAction =
  | { kind: 'reparse' }
  | { kind: 'link'; links: AccountLink[] }
  | { kind: 'unlink'; account: string }
  | { kind: 'apply'; gameId: number }
  | { kind: 'reset'; gameId: number }
  | { kind: 'ignore'; segmentId: number }
  | { kind: 'restore'; segmentId: number }
  | { kind: 'called_by'; segmentId: number; side: Side | null };

export type ReviewError = 'not_linked' | 'not_staff' | 'not_found' | 'no_plan' | LinkError;

export function reviewReplays(
  db: Db,
  actor: Actor,
  matchId: number,
  action: ReviewAction,
  now: number,
): { ok: true } | { ok: false; error: ReviewError } {
  const staff = requireStaff(db, actor, { matchId });
  if (!staff.ok) return staff;
  const { league } = staff;
  return db.transaction((tx): { ok: true } | { ok: false; error: ReviewError } => {
    const [found] = listLeagueMatches(tx, { matchId });
    if (found?.competitionId !== league.competition.id) return { ok: false, error: 'not_found' };
    const staffPlayer = ensurePlayer(
      tx,
      { orgId: league.org.id, discordUserId: actor.user.id, displayName: actor.user.displayName },
      now,
    );
    const audit = (
      name: string,
      entity: string,
      id: number,
      before: Record<string, unknown>,
      after: Record<string, unknown>,
    ) => {
      tx.insert(auditLog)
        .values({
          actorPlayerId: staffPlayer.id,
          actorKind: 'user',
          action: name,
          entity,
          entityId: String(id),
          beforeJson: before,
          afterJson: after,
          at: now,
        })
        .run();
    };

    if (action.kind === 'reparse') {
      // Every stored raw file read again by the worker's build, then stitched (5-12).
      enqueueJob(tx, { kind: 'reparse_game', payload: { matchId: found.id } }, now);
      audit('match.replays_reparse', 'match', found.id, {}, {});
      return { ok: true };
    }
    if (action.kind === 'link') {
      return linkAccounts(tx, found, action.links, staffPlayer.id, now);
    }
    if (action.kind === 'unlink') {
      return unlinkAccount(tx, found, action.account, staffPlayer.id, now);
    }
    if (action.kind === 'apply' || action.kind === 'reset') {
      const row = tx
        .select()
        .from(game)
        .where(and(eq(game.id, action.gameId), eq(game.matchId, found.id)))
        .get();
      if (!row) return { ok: false, error: 'not_found' };
      if (action.kind === 'apply') {
        if (row.stitchStatus === 'staff') return { ok: false, error: 'wrong_status' };
        const planned = tx.select().from(gameRound).where(eq(gameRound.gameId, row.id)).get();
        if (!planned) return { ok: false, error: 'no_plan' };
        tx.update(game).set({ stitchStatus: 'staff' }).where(eq(game.id, row.id)).run();
        writeReplayStats(tx, row.id);
      } else {
        if (row.stitchStatus !== 'staff') return { ok: false, error: 'wrong_status' };
        tx.update(game).set({ stitchStatus: 'none' }).where(eq(game.id, row.id)).run();
        clearReplayStats(tx, row.id);
        stitchAgain(tx, found.id, now);
      }
      audit(
        action.kind === 'apply' ? 'game.stitch_apply' : 'game.stitch_reset',
        'game',
        row.id,
        { stitchStatus: row.stitchStatus },
        { stitchStatus: action.kind === 'apply' ? 'staff' : 'none' },
      );
      return { ok: true };
    }

    const segment = tx
      .select()
      .from(replaySegment)
      .where(and(eq(replaySegment.id, action.segmentId), eq(replaySegment.matchId, found.id)))
      .get();
    if (!segment) return { ok: false, error: 'not_found' };
    if (action.kind === 'called_by') {
      tx.update(replaySegment)
        .set({ rehostCalledBy: action.side })
        .where(eq(replaySegment.id, segment.id))
        .run();
      audit(
        'replay_segment.called_by',
        'replay_segment',
        segment.id,
        { calledBy: segment.rehostCalledBy },
        { calledBy: action.side },
      );
    } else {
      const ignore = action.kind === 'ignore';
      if (ignore === (segment.status === 'ignored')) return { ok: false, error: 'wrong_status' };
      // Restored, the lobby is placed again by the next stitch.
      tx.update(replaySegment)
        .set({
          status: ignore ? 'ignored' : 'unassigned',
          issue: null,
          gameId: null,
          teamMapJson: null,
        })
        .where(eq(replaySegment.id, segment.id))
        .run();
      audit(
        ignore ? 'replay_segment.ignore' : 'replay_segment.restore',
        'replay_segment',
        segment.id,
        { status: segment.status },
        { status: ignore ? 'ignored' : 'unassigned' },
      );
    }
    stitchAgain(tx, found.id, now);
    return { ok: true };
  });
}

function stitchAgain(tx: Tx, matchId: number, now: number) {
  enqueueJob(tx, { kind: 'stitch_game', payload: { matchId } }, now);
}
