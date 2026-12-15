import { lineupAt, startersLeft, zonedDate, zonedMidnight } from '@ligo/core';
import { schema, type Db } from '@ligo/db';
import { and, asc, desc, eq, inArray, isNull, ne, or } from 'drizzle-orm';
import { z } from 'zod';
import { cupPage, type BracketRoundView } from './cup-page.ts';
import { seasonPath, seasonSlug } from './paths.ts';
import { rankIn, type CareerLine } from './player-page.ts';
import { lineupStays, roleEdits, type HistoryPerson } from './team-history.ts';

// A team's past seasons (maintainer, 15 December 2026; design doc section 17, "Results tab"): its
// final rank, how far it went in the cup, its lineup as the season ended, and how many of those
// starters are in the team now, which is what the RCS looks at. Derived from the closed seasons'
// matches and lineups; a season played before Ligo is what league staff typed (past-results.ts).

const { auditLog, competition, division, match, matchSlot, org, player, rosterEntry } = schema;
const { pastResult, rosterPlayer, season, slot, stage, stageEntry } = schema;

type Reader = Pick<Db, 'select'>;
export type CupResult = (typeof schema.CUP_RESULTS)[number];

export interface PastLineup {
  /** The captain first. */
  starters: HistoryPerson[];
  subs: HistoryPerson[];
  /** The starters who are in the team now, whatever their place in it. */
  left: HistoryPerson[];
}

export interface PastSeason {
  competition: string;
  season: string;
  /** Null for a season played before Ligo. */
  path: string | null;
  /** Typed by league staff, not worked out from matches. */
  typed: boolean;
  /** Null for a team invited to the cup only. */
  division: { name: string | null; rank: CareerLine['rank'] } | null;
  /** How far it went: the round of its last match, and whether it won the cup. */
  cup: { won: boolean; round: Pick<BracketRoundView, 'fromEnd' | 'partial'> } | null;
  /** Null when Ligo had no lineup of the team as the season ended. */
  lineup: PastLineup | null;
}

/** The closed seasons the team has a place in, or played in before its place changed hands. */
function closedSeasons(db: Reader, teamId: number) {
  const placed = db
    .select({ id: division.seasonId })
    .from(slot)
    .innerJoin(division, eq(slot.divisionId, division.id))
    .where(eq(slot.teamId, teamId));
  const invited = db
    .select({ id: stage.seasonId })
    .from(stageEntry)
    .innerJoin(stage, eq(stageEntry.stageId, stage.id))
    .where(eq(stageEntry.teamId, teamId));
  const played = db
    .select({ id: stage.seasonId })
    .from(matchSlot)
    .innerJoin(match, eq(matchSlot.matchId, match.id))
    .innerJoin(stage, eq(match.stageId, stage.id))
    .where(eq(matchSlot.teamId, teamId));
  return db
    .select({ season, competition, orgSlug: org.slug })
    .from(season)
    .innerJoin(competition, eq(season.competitionId, competition.id))
    .innerJoin(org, eq(competition.orgId, org.id))
    .where(
      and(
        eq(season.status, 'closed'),
        or(inArray(season.id, placed), inArray(season.id, invited), inArray(season.id, played)),
      ),
    )
    .orderBy(desc(season.startsOn), desc(season.id))
    .all();
}

/**
 * The team's division and its final rank there. A place that changed hands counts for the team
 * the final table shows: the one that played its last match.
 */
function finalRank(db: Reader, seasonId: number, teamId: number): PastSeason['division'] {
  const divisions = db
    .select({ id: division.id, name: division.name })
    .from(division)
    .where(eq(division.seasonId, seasonId))
    .orderBy(asc(division.level), asc(division.id))
    .all();
  for (const { id, name } of divisions) {
    const rank = rankIn(db, id, teamId);
    if (rank) return { name, rank };
  }
  return null;
}

/** How far the team went in the season's cup, as its bracket page shows it. */
function cupRun(
  db: Reader,
  key: { org: string; competition: string },
  seasonRow: { id: number; name: string },
  slug: string,
): PastSeason['cup'] {
  const cup = cupPage(db, key, seasonSlug(seasonRow));
  // A cup never played says nothing of anyone.
  if (!cup.ok || cup.matches.every((one) => one.result === null)) return null;
  const last = cup.matches
    .filter((one) => [one.a, one.b].some((side) => side.kind === 'team' && side.team.slug === slug))
    .sort((a, b) => b.round - a.round)[0];
  const round = cup.rounds.find((one) => one.number === last?.round);
  if (!round) return null;
  return {
    won: cup.champion?.slug === slug,
    round: { fromEnd: round.fromEnd, partial: round.partial },
  };
}

const statusChange = z.object({ status: z.string() });

/**
 * When the season ended: the end of its last day, or of its last match's day when that is later,
 * or when staff closed it if sooner. Staff may close it long after the final, and who leaves in
 * between did finish the season.
 */
function endOf(db: Reader, row: typeof season.$inferSelect, timeZone: string): number {
  const last = db
    .select({ at: match.scheduledAt })
    .from(match)
    .innerJoin(stage, eq(match.stageId, stage.id))
    .where(and(eq(stage.seasonId, row.id), inArray(match.status, ['validated', 'forfeit'])))
    .orderBy(desc(match.scheduledAt))
    .get()?.at;
  const lastDay = typeof last === 'number' ? zonedDate(last, timeZone).date : row.endsOn;
  const ended = zonedMidnight(lastDay > row.endsOn ? lastDay : row.endsOn, timeZone, 1);
  const closed = db
    .select({ at: auditLog.at, after: auditLog.afterJson })
    .from(auditLog)
    .where(
      and(
        eq(auditLog.entity, 'season'),
        eq(auditLog.entityId, String(row.id)),
        eq(auditLog.action, 'season.status'),
      ),
    )
    .all()
    .find((one) => statusChange.safeParse(one.after).data?.status === 'closed');
  return Math.min(ended, closed?.at ?? ended);
}

/** Who is in the team now: on its own list, or in its lineup of a season not over. */
function presentNow(db: Reader, teamId: number): Set<number> {
  const listed = db
    .select({ id: rosterPlayer.playerId })
    .from(rosterPlayer)
    .where(and(eq(rosterPlayer.teamId, teamId), isNull(rosterPlayer.leftAt)))
    .all();
  const playing = db
    .select({ id: rosterEntry.playerId })
    .from(rosterEntry)
    .innerJoin(season, eq(rosterEntry.seasonId, season.id))
    .where(
      and(
        eq(rosterEntry.teamId, teamId),
        ne(rosterEntry.role, 'coach'),
        isNull(rosterEntry.validTo),
        ne(season.status, 'closed'),
      ),
    )
    .all();
  return new Set([...listed, ...playing].map((row) => row.id));
}

/** How far each typed cup result says the team went, as a bracket names its rounds. */
export function cupOfResult(result: CupResult): NonNullable<PastSeason['cup']> {
  const FROM_END = { won: 0, final: 0, semi: 1, quarter: 2, eighth: 3, sixteenth: 4 } as const;
  return {
    won: result === 'won',
    round:
      result === 'preliminary'
        ? { fromEnd: 5, partial: true }
        : { fromEnd: FROM_END[result], partial: false },
  };
}

/** The team's results in seasons played before Ligo, the latest name first. */
function typedSeasons(db: Reader, teamId: number): PastSeason[] {
  return db
    .select({ result: pastResult, competition: competition.name })
    .from(pastResult)
    .innerJoin(competition, eq(pastResult.competitionId, competition.id))
    .where(eq(pastResult.teamId, teamId))
    .all()
    .sort((a, b) => bySeasonName(b.result.seasonName, a.result.seasonName))
    .map(({ result, competition: name }) => ({
      competition: name,
      season: result.seasonName,
      path: null,
      typed: true,
      division:
        result.division === null && result.rank === null
          ? null
          : {
              name: result.division,
              rank:
                result.rank === null
                  ? null
                  : { place: result.rank, shared: false, excluded: false },
            },
      cup: result.cup && cupOfResult(result.cup),
      lineup: null,
    }));
}

/** "Saison 2" before "Saison 10". */
export const bySeasonName = (a: string, b: string): number =>
  a.localeCompare(b, 'fr', { numeric: true });

/** The team's closed seasons, the latest first, then those played before Ligo. */
export function pastSeasons(db: Reader, found: { teamId: number; slug: string }): PastSeason[] {
  const seasons = closedSeasons(db, found.teamId);
  const stays = {
    lineup: lineupStays(db, found.teamId).map((row) => row.stint),
    edits: roleEdits(db, found.teamId),
  };
  const present = presentNow(db, found.teamId);
  const ids = [...new Set(stays.lineup.map((stint) => stint.playerId))];
  const people = new Map(
    db
      .select({ id: player.id, name: player.displayName, slug: player.slug })
      .from(player)
      .where(inArray(player.id, ids))
      .all()
      .map(({ id, ...person }) => [id, person]),
  );
  const named = (playerIds: number[]) => playerIds.flatMap((id) => people.get(id) ?? []);

  const played = seasons.flatMap((row): PastSeason[] => {
    const timeZone = row.competition.schedulingJson.time_zone;
    const key = { org: row.orgSlug, competition: row.competition.slug };
    const rank = finalRank(db, row.season.id, found.teamId);
    const cup = cupRun(db, key, row.season, found.slug);
    // A place given up during the season: the history tells it.
    if (!rank && !cup) return [];
    const lineup = lineupAt(stays, row.season.id, endOf(db, row.season, timeZone));
    return [
      {
        competition: row.competition.name,
        season: row.season.name,
        path: seasonPath(row.orgSlug, row.competition.slug, row.season),
        typed: false,
        division: rank,
        cup,
        lineup:
          lineup.length === 0
            ? null
            : {
                starters: named(
                  lineup.filter((one) => one.role === 'player').map((one) => one.playerId),
                ),
                subs: named(lineup.filter((one) => one.role === 'sub').map((one) => one.playerId)),
                left: named(startersLeft(lineup, present).left),
              },
      },
    ];
  });
  return [...played, ...typedSeasons(db, found.teamId)];
}
