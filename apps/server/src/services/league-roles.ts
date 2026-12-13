import {
  divisionGroup,
  leagueRolePlan,
  type DesiredRole,
  type DiscordSettings,
  type LeagueRoleHolders,
} from '@ligo/core';
import { schema, type Db } from '@ligo/db';
import { and, desc, eq, inArray, ne } from 'drizzle-orm';
import { commentatorDiscordIds } from './accreditations.ts';
import { lineupDiscordIds, officialDiscordIds, rosterDiscordIds } from './team-roles.ts';

// League roles (M-69, maintainer, 12 December 2026): besides the team roles, a role per
// division, the cup's, the captains', the owners' and the team staff's, so staff can mention each
// group. Who holds each comes from the current season; `leagueRolePlan` names them. Pure reads:
// the reconciler compares this with the server and makes the changes.

const { division, match, season, slot, stage, stageEntry, team } = schema;
type Reader = Pick<Db, 'select'>;

/** The slots of a team still playing, as for its team role. */
const HOLDING_SLOTS = ['active', 'frozen'] as const;
/** A match whose result is settled: a cup is over once all its matches are. */
const SETTLED = ['validated', 'forfeit', 'void'] as const;

/**
 * The season the league roles follow: the latest one that has left registration and is not
 * closed, or, when there is none, the latest one in registration (maintainer, 13 December 2026).
 * So while Season 3 runs its roles follow it, and once it is closed they follow Season 4's teams.
 */
export function roleSeasonOf(db: Reader, competitionId: number) {
  const open = db
    .select()
    .from(season)
    .where(and(eq(season.competitionId, competitionId), ne(season.status, 'closed')))
    .orderBy(desc(season.id))
    .all();
  return open.find((row) => row.status !== 'registration') ?? open[0];
}

interface SeasonTeam {
  teamId: number;
  clubId: number;
}

const sorted = (ids: Iterable<string>) => [...new Set(ids)].sort();

/** Who holds each league role now. */
export function leagueRoleHolders(
  db: Reader,
  competitionId: number,
  now: number,
): LeagueRoleHolders {
  // Casters hold their role through their accreditation, whatever the season.
  const caster = [...new Set(commentatorDiscordIds(db, competitionId))];
  const current = roleSeasonOf(db, competitionId);
  if (!current) return { divisions: [], cup: null, captain: [], owner: [], team_staff: [], caster };
  const seasonIds = [current.id];

  const divisions = db
    .select()
    .from(division)
    .where(eq(division.seasonId, current.id))
    .orderBy(division.level, division.id)
    .all();
  const placed = db
    .select({ teamId: team.id, clubId: team.clubId, divisionId: slot.divisionId })
    .from(slot)
    .innerJoin(division, eq(slot.divisionId, division.id))
    .innerJoin(team, eq(slot.teamId, team.id))
    .where(and(eq(division.seasonId, current.id), inArray(slot.status, HOLDING_SLOTS)))
    .orderBy(team.id)
    .all();
  /** A placed team's people: its season lineup and its officials. */
  const people = (entry: SeasonTeam) => [
    ...lineupDiscordIds(db, entry.teamId, seasonIds, now),
    ...officialDiscordIds(db, entry),
  ];

  // Its cup: the season's elimination stage, with the teams invited without a place.
  const cup = db
    .select()
    .from(stage)
    .where(and(eq(stage.seasonId, current.id), eq(stage.kind, 'single_elim')))
    .get();
  let cupHolders: string[] | null = null;
  const invited: SeasonTeam[] = [];
  if (cup) {
    const fromSlots = db
      .select({ teamId: team.id, clubId: team.clubId })
      .from(stageEntry)
      .innerJoin(slot, eq(stageEntry.slotId, slot.id))
      .innerJoin(team, eq(slot.teamId, team.id))
      .where(eq(stageEntry.stageId, cup.id))
      .all();
    invited.push(
      ...db
        .select({ teamId: team.id, clubId: team.clubId })
        .from(stageEntry)
        .innerJoin(team, eq(stageEntry.teamId, team.id))
        .where(eq(stageEntry.stageId, cup.id))
        .all(),
    );
    cupHolders = cupOver(db, cup.id, cup.status)
      ? []
      : sorted([
          ...fromSlots.flatMap(people),
          // A team invited without a place has no season lineup: its roster now plays for it.
          ...invited.flatMap((entry) => [
            ...rosterDiscordIds(db, entry.teamId, now),
            ...officialDiscordIds(db, entry),
          ]),
        ]);
  }

  const everyTeam = [...placed, ...invited];
  return {
    divisions: divisions.map((row) => ({
      group: divisionGroup(row),
      level: row.level,
      name: row.name,
      members: sorted(placed.filter((entry) => entry.divisionId === row.id).flatMap(people)),
    })),
    cup: cupHolders,
    captain: sorted(
      placed.flatMap((entry) =>
        lineupDiscordIds(db, entry.teamId, seasonIds, now, { captainOnly: true }),
      ),
    ),
    owner: sorted(
      everyTeam.flatMap((entry) => officialDiscordIds(db, entry, { ownersOnly: true })),
    ),
    team_staff: sorted(everyTeam.flatMap((entry) => officialDiscordIds(db, entry))),
    caster,
  };
}

/**
 * A cup is over once staff close it, or once every match of its bracket has a settled result,
 * the final last. A team knocked out keeps the role until then.
 */
function cupOver(db: Reader, stageId: number, status: string): boolean {
  if (status === 'closed') return true;
  const statuses = db
    .select({ status: match.status })
    .from(match)
    .where(eq(match.stageId, stageId))
    .all();
  const settled = new Set<string>(SETTLED);
  return statuses.length > 0 && statuses.every((row) => settled.has(row.status));
}

/** The league roles the competition's server should hold. */
export function desiredLeagueRoles(
  db: Reader,
  competitionId: number,
  settings: DiscordSettings,
  now: number,
): DesiredRole[] {
  return leagueRolePlan(leagueRoleHolders(db, competitionId, now), settings);
}
