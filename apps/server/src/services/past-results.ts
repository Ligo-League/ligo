import { schema, type Db } from '@ligo/db';
import { and, asc, eq } from 'drizzle-orm';
import { z } from 'zod';
import { openCompetition } from './admin-competitions.ts';
import type { OrgUser } from './orgs.ts';
import { bySeasonName } from './team-results.ts';

// The results of seasons played before Ligo (maintainer, 15 December 2026), such as LFR's Season
// 2: league staff type each team's division, final rank and cup result, and the team's page shows
// them as typed. One form holds a whole season, a line per team; a line emptied is removed.

const { auditLog, pastResult, season, team } = schema;

type Reader = Pick<Db, 'select'>;
type Key = { orgSlug: string; compSlug: string; staffIds: readonly number[] };

/** A team's line as typed; an empty text is unknown. */
export interface PastResultLine {
  teamId: number;
  division: string;
  rank: string;
  cup: string;
}

export interface PastResultsDraft {
  /** The name the season had when the form was opened; empty for a new one. */
  was: string;
  season: string;
  rows: PastResultLine[];
}

export type PastResultsView =
  | {
      ok: true;
      org: { name: string; slug: string };
      competition: { name: string; slug: string };
      /** The seasons typed so far, the latest name first. */
      seasons: string[];
      /** The one asked for, or null to type a new one. */
      season: string | null;
      /** Every team of the league's game, by name. */
      rows: (PastResultLine & { team: string })[];
    }
  | { ok: false; error: 'not_found' | 'not_allowed' };

export type SavePastResultsReply =
  | { ok: true; season: string }
  | {
      ok: false;
      error: 'not_found' | 'not_allowed' | 'no_name' | 'on_ligo' | 'season_exists' | 'empty';
    }
  | { ok: false; error: 'invalid_row'; team: string };

const NAME_MAX = 60;
export const DIVISION_MAX = 40;
const unknown = z.literal('').transform(() => null);
const lineSchema = z.object({
  division: z.union([unknown, z.string().max(DIVISION_MAX)]),
  rank: z.union([
    unknown,
    z
      .string()
      .regex(/^[1-9]\d{0,2}$/)
      .transform(Number),
  ]),
  cup: z.union([unknown, z.enum(schema.CUP_RESULTS)]),
});

const resultsOf = (db: Reader, competitionId: number) =>
  db.select().from(pastResult).where(eq(pastResult.competitionId, competitionId)).all();

/** The teams that may have played the competition: those of its organisation, in its game. */
const teamsOf = (db: Reader, row: typeof schema.competition.$inferSelect) =>
  db
    .select({ id: team.id, name: team.name })
    .from(team)
    .where(and(eq(team.orgId, row.orgId), eq(team.title, row.title)))
    .orderBy(asc(team.name))
    .all();

const sameName = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

/** The page where staff type a past season, for the competition's staff and its owner. */
export function pastResults(
  db: Reader,
  user: OrgUser,
  key: Key,
  wanted: string | null,
): PastResultsView {
  const access = openCompetition(db, user, key.orgSlug, key.compSlug, key.staffIds);
  if (!access.ok) return access;
  const { orgRow, row } = access;
  const known = resultsOf(db, row.id);
  const seasons = [...new Set(known.map((one) => one.seasonName))].sort((a, b) =>
    bySeasonName(b, a),
  );
  const shown = seasons.find((name) => name === wanted) ?? null;
  return {
    ok: true,
    org: { name: orgRow.name, slug: orgRow.slug },
    competition: { name: row.name, slug: row.slug },
    seasons,
    season: shown,
    rows: teamsOf(db, row).map(({ id, name }) => {
      const line = known.find((one) => one.teamId === id && one.seasonName === shown);
      return {
        teamId: id,
        team: name,
        division: line?.division ?? '',
        rank: line?.rank ? String(line.rank) : '',
        cup: line?.cup ?? '',
      };
    }),
  };
}

/** What the audit log keeps of a line. */
const snapshot = (line: typeof pastResult.$inferSelect | undefined) =>
  line
    ? { season: line.seasonName, division: line.division, rank: line.rank, cup: line.cup }
    : null;

/**
 * Saves a past season: the teams the form lists take what it says, and the others keep theirs.
 * Nothing is saved when a line cannot be read.
 */
export function savePastResults(
  db: Db,
  user: OrgUser,
  key: Key,
  draft: PastResultsDraft,
  now: number,
): SavePastResultsReply {
  const access = openCompetition(db, user, key.orgSlug, key.compSlug, key.staffIds);
  if (!access.ok) return access;
  const competitionId = access.row.id;
  const name = draft.season.trim().replace(/\s+/g, ' ');
  if (name === '' || name.length > NAME_MAX) return { ok: false, error: 'no_name' };

  return db.transaction((tx): SavePastResultsReply => {
    const played = tx
      .select({ name: season.name })
      .from(season)
      .where(eq(season.competitionId, competitionId))
      .all();
    // A season on Ligo has its matches: its results are worked out, never typed.
    if (played.some((one) => sameName(one.name, name))) return { ok: false, error: 'on_ligo' };
    const known = resultsOf(tx, competitionId);
    if (known.some((one) => one.seasonName !== draft.was && sameName(one.seasonName, name)))
      return { ok: false, error: 'season_exists' };
    const before = known.filter((one) => one.seasonName === draft.was);
    const teams = new Map(teamsOf(tx, access.row).map((one) => [one.id, one.name]));

    const next = new Map(
      before.map((one) => [one.teamId, { division: one.division, rank: one.rank, cup: one.cup }]),
    );
    for (const line of draft.rows) {
      const teamName = teams.get(line.teamId);
      if (teamName === undefined) continue;
      const read = lineSchema.safeParse({
        division: line.division.trim(),
        rank: line.rank.trim(),
        cup: line.cup,
      });
      if (!read.success) return { ok: false, error: 'invalid_row', team: teamName };
      const { division, rank, cup } = read.data;
      if (division === null && rank === null && cup === null) next.delete(line.teamId);
      else next.set(line.teamId, read.data);
    }
    if (before.length === 0 && next.size === 0) return { ok: false, error: 'empty' };

    for (const teamId of new Set([...before.map((one) => one.teamId), ...next.keys()])) {
      const old = before.find((one) => one.teamId === teamId);
      const line = next.get(teamId);
      const same =
        old &&
        line &&
        old.seasonName === name &&
        old.division === line.division &&
        old.rank === line.rank &&
        old.cup === line.cup;
      if (same) continue;
      if (old) tx.delete(pastResult).where(eq(pastResult.id, old.id)).run();
      const saved =
        line &&
        tx
          .insert(pastResult)
          .values({ competitionId, seasonName: name, teamId, ...line })
          .returning()
          .get();
      tx.insert(auditLog)
        .values({
          actorPlayerId: user.playerId,
          actorKind: 'user',
          action: 'past_result.save',
          entity: 'team',
          entityId: String(teamId),
          beforeJson: snapshot(old),
          afterJson: snapshot(saved),
          at: now,
        })
        .run();
    }
    return { ok: true, season: name };
  });
}
