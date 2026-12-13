import {
  divisionGroup,
  teamChannelPlan,
  type ChannelTeam,
  type DiscordSettings,
  type TeamChannelPlace,
  type TeamChannelPlan,
} from '@ligo/core';
import { schema, type Db } from '@ligo/db';
import { and, eq, inArray, ne } from 'drizzle-orm';
import { teamRoleKey } from './team-roles.ts';

// Team channels (M-69, maintainer, 12 December 2026): one channel per team taking part in a
// season left open, teams invited to the cup alone included, which only the team's role and
// staff see. It stays while the team takes part in such a season (a place, a cup entry, or a
// place kept for it in the next season) and is archived when the team leaves; once the team takes
// part in none, its messages are saved (`transcripts.ts`) and Ligo deletes it.

const {
  discordObject,
  division,
  leagueGuild,
  reservedPlace,
  season,
  slot,
  stage,
  stageEntry,
  team,
  teamChannelTranscript,
} = schema;
type Reader = Pick<Db, 'select'>;

const HOLDING_SLOTS = new Set(['active', 'frozen']);

interface TeamRow {
  teamId: number;
  name: string;
  tag: string;
}
interface DivisionRow {
  seasonId: number;
  level: number;
  region: string | null;
  categoryPrefix: string;
  staffRoleId: string | null;
}

/**
 * Where each team taking part in one of the competition's seasons left open stands, by team ID:
 * a place in a division (the latest season's), else the cup alone, else a place kept for it in
 * the next season, else gone (withdrawn or excluded).
 */
export function teamsWithChannels(
  db: Reader,
  competitionId: number,
): (TeamRow & { place: TeamChannelPlace })[] {
  const open = db
    .select({ id: season.id })
    .from(season)
    .where(and(eq(season.competitionId, competitionId), ne(season.status, 'closed')))
    .all()
    .map((row) => row.id);
  if (open.length === 0) return [];
  const divisionColumns = {
    seasonId: division.seasonId,
    level: division.level,
    region: division.region,
    categoryPrefix: division.categoryPrefix,
    staffRoleId: division.staffRoleId,
  };
  const teamColumns = { teamId: team.id, name: team.name, tag: team.tag };
  const slots = db
    .select({ ...teamColumns, ...divisionColumns, status: slot.status })
    .from(slot)
    .innerJoin(division, eq(slot.divisionId, division.id))
    .innerJoin(team, eq(slot.teamId, team.id))
    .where(inArray(division.seasonId, open))
    .all();
  const invited = db
    .select(teamColumns)
    .from(stageEntry)
    .innerJoin(stage, eq(stageEntry.stageId, stage.id))
    .innerJoin(team, eq(stageEntry.teamId, team.id))
    .where(inArray(stage.seasonId, open))
    .all();
  const kept = db
    .select({ ...teamColumns, ...divisionColumns })
    .from(reservedPlace)
    .innerJoin(division, eq(reservedPlace.divisionId, division.id))
    .innerJoin(team, eq(reservedPlace.teamId, team.id))
    .where(and(inArray(reservedPlace.seasonId, open), eq(reservedPlace.status, 'reserved')))
    .all();

  const inDivision = (row: DivisionRow): TeamChannelPlace => ({
    kind: 'division',
    group: divisionGroup(row),
    level: row.level,
    prefix: row.categoryPrefix,
    staffRoleId: row.staffRoleId,
  });
  /** The latest season's row first. */
  const latest = <T extends { seasonId: number }>(rows: T[]) =>
    rows.sort((x, y) => y.seasonId - x.seasonId)[0];

  const ids = new Set([...slots, ...invited, ...kept].map((row) => row.teamId));
  return [...ids]
    .sort((x, y) => x - y)
    .flatMap((teamId) => {
      const mine = <T extends { teamId: number }>(rows: T[]) =>
        rows.filter((row) => row.teamId === teamId);
      const holding = latest(mine(slots).filter((row) => HOLDING_SLOTS.has(row.status)));
      const cup = mine(invited)[0];
      const reserved = latest(mine(kept));
      const gone = mine(slots)[0];
      const known = holding ?? cup ?? reserved ?? gone;
      if (!known) return [];
      const place: TeamChannelPlace = holding
        ? inDivision(holding)
        : cup
          ? { kind: 'cup' }
          : reserved
            ? inDivision(reserved)
            : { kind: 'gone' };
      return [{ teamId, name: known.name, tag: known.tag, place }];
    });
}

export interface TeamChannelTarget {
  competitionId: number;
  /** The server's ID, which is its @everyone role's. */
  everyoneId: string;
  staffRoleId: string;
  settings: DiscordSettings;
  /** The team roles the server should hold: a team without one is not let in. */
  teamRoleKeys: ReadonlySet<string>;
  botUserId: string | null;
}

/** The team channels and their categories the competition's server should hold now. */
export function desiredTeamChannels(db: Reader, target: TeamChannelTarget): TeamChannelPlan {
  const teams: ChannelTeam[] = teamsWithChannels(db, target.competitionId).map((entry) => {
    const roleKey = teamRoleKey(entry.teamId);
    return { ...entry, roleKey: target.teamRoleKeys.has(roleKey) ? roleKey : null };
  });
  return teamChannelPlan(teams, target);
}

const TEAM_KEY = /^team:([1-9]\d{0,9})$/;

/**
 * The server's team channels Ligo made whose team takes part in no season left open, with no
 * transcript yet: to be saved, after which the reconciler deletes them.
 */
export function teamChannelsToSave(
  db: Reader,
  guildId: string,
): { teamId: number; channelId: string }[] {
  const linked = db
    .select({ competitionId: leagueGuild.competitionId })
    .from(leagueGuild)
    .where(eq(leagueGuild.guildId, guildId))
    .get();
  if (!linked) return [];
  const playing = new Set(teamsWithChannels(db, linked.competitionId).map((entry) => entry.teamId));
  const saved = new Set(
    db
      .select({ channelId: teamChannelTranscript.channelId })
      .from(teamChannelTranscript)
      .where(eq(teamChannelTranscript.guildId, guildId))
      .all()
      .map((row) => row.channelId),
  );
  return db
    .select({ key: discordObject.key, discordId: discordObject.discordId })
    .from(discordObject)
    .where(
      and(
        eq(discordObject.guildId, guildId),
        eq(discordObject.kind, 'team_channel'),
        eq(discordObject.createdByLigo, true),
      ),
    )
    .all()
    .flatMap((row) => {
      const id = TEAM_KEY.exec(row.key)?.[1];
      if (id === undefined) return [];
      const teamId = Number(id);
      return playing.has(teamId) || saved.has(row.discordId)
        ? []
        : [{ teamId, channelId: row.discordId }];
    });
}
