import {
  latestScoreEvidence,
  listLeagueMatches,
  reportScreenshots,
  schema,
  type Db,
  type League,
  type LeagueMatch,
} from '@ligo/db';
import { and, asc, eq, inArray, isNull } from 'drizzle-orm';
import { reportingSide, type DisputeDetails } from './reports.ts';
import { pendingRequests, type RequestView } from './requests.ts';

// What waits for league staff (design doc section 7, `/staff`): results to validate, disputes and
// team requests; for a division's staff (M-05), those of their divisions only. Read only:
// decisions go through the same services as the bot's buttons, which check again.

const { dispute, player, slot } = schema;

export interface QueuedDispute extends DisputeDetails {
  id: number;
  /** Who disputed, by name. */
  raisedBy: string;
  at: number;
}

export interface QueuedReport {
  match: LeagueMatch;
  /**
   * The screenshot the result rests on: `kept` when the server has its own copy, shown on the
   * page; `url` is the bot's post in the staff queue. The buttons name its ID, so a decision
   * applies to this report and not a newer one.
   */
  evidence: { id: number; url: string | null; at: number; kept: boolean } | null;
  /** The copies the server kept to show: one per map played in a series. */
  screenshots: { evidenceId: number; n: number | null; map: string | null }[];
  /** Who reported, and for which team. */
  reportedBy: string | null;
  reportingTeam: string | null;
  /** The disputes still open about it, oldest first. */
  disputes: QueuedDispute[];
}

export interface StaffQueue {
  /** Reported or confirmed by the opponent: a staff validation is all that is missing. */
  reports: QueuedReport[];
  disputed: QueuedReport[];
  requests: RequestView[];
}

const nameOf = (db: Pick<Db, 'select'>, playerId: number | null) =>
  playerId === null
    ? null
    : (db.select({ name: player.displayName }).from(player).where(eq(player.id, playerId)).get()
        ?.name ?? null);

function queuedReport(
  db: Pick<Db, 'select'>,
  league: Pick<League, 'competition'>,
  found: LeagueMatch,
): QueuedReport {
  const reasons = league.competition.rulesetJson.dispute_reasons;
  const shot = latestScoreEvidence(db, found.id);
  const side = reportingSide(db, found);
  const open = db
    .select({ row: dispute, raisedBy: player.displayName })
    .from(dispute)
    .innerJoin(player, eq(dispute.raisedBy, player.id))
    .where(and(eq(dispute.matchId, found.id), isNull(dispute.resolution)))
    .orderBy(asc(dispute.id))
    .all();
  return {
    match: found,
    evidence: shot
      ? { id: shot.id, url: shot.url, at: shot.at, kept: shot.objectKey !== null }
      : null,
    screenshots: reportScreenshots(db, found.id)
      .filter((row) => row.evidence.objectKey !== null)
      .map((row) => ({ evidenceId: row.evidence.id, n: row.n, map: row.map })),
    reportedBy: nameOf(db, found.reportedBy),
    reportingTeam: side === null ? null : found[side].name,
    disputes: open.map(({ row, raisedBy }) => ({
      id: row.id,
      reason: row.reason,
      label: reasons.find((reason) => reason.key === row.reason)?.label ?? null,
      details: row.details,
      raisedBy,
      at: row.at,
    })),
  };
}

/**
 * Everything of the league's current season waiting for its staff, oldest first; with
 * `divisions`, only their matches and their teams' requests.
 */
export function staffQueue(
  db: Pick<Db, 'select'>,
  league: League,
  divisions: readonly number[] | null = null,
): StaffQueue {
  const matches = league.season ? listLeagueMatches(db, { seasonId: league.season.id }) : [];
  const inScope = (found: LeagueMatch) =>
    divisions === null || (found.division !== null && divisions.includes(found.division.id));
  // A division's staff see the requests of its teams this season (M-05).
  const teams =
    divisions === null || !league.season || divisions.length === 0
      ? null
      : new Set(
          db
            .select({ teamId: slot.teamId })
            .from(slot)
            .where(inArray(slot.divisionId, [...divisions]))
            .all()
            .map((row) => row.teamId),
        );
  const waiting = (statuses: readonly string[]) =>
    matches
      .filter((found) => statuses.includes(found.status) && inScope(found))
      .map((found) => queuedReport(db, league, found))
      .sort((x, y) => (x.evidence?.at ?? 0) - (y.evidence?.at ?? 0));
  return {
    reports: waiting(['reported', 'confirmed']),
    disputed: waiting(['disputed']),
    requests: pendingRequests(db, league).filter(
      (entry) => divisions === null || (teams?.has(entry.team.teamId) ?? false),
    ),
  };
}
