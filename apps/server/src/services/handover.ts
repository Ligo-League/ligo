import {
  findGuildLeague,
  listSeasonTeams,
  schema,
  type Db,
  type GuildLeague,
  type Tx,
} from '@ligo/db';
import { and, asc, eq, isNull } from 'drizzle-orm';
import { requireStaff, type Actor } from './permissions.ts';
import { ensurePlayer } from './players.ts';
import { leaveRosterList, managesPlayers, rostersManagedBy } from './rosters.ts';
import {
  applyStaffChange,
  checkStaffChange,
  filterTeams,
  roleLimits,
  type MemberRef,
  type TeamStaffError,
} from './team-staff.ts';

// TEMPORARY, Season 3's handover only (maintainer, 1 December 2026): the teams of Season 3 were
// loaded by Ligo, not registered by their owners. Staff give each team and its club to its real
// owner (`/handover`, which is `setTeamOwner`), and the owner adds its players to the team's
// roster of the season in one command (`/roster-add`), without the invitation link, the player's
// own consent or the mercato. To be removed for Season 4, when teams register on the website and
// their players join from the roster's link.
//
// Both work for any team of the organisation (maintainer, 2 and 3 December 2026): a team invited
// to the cup plays the season, so `/roster-add` puts its players in the season's lineup, as for a
// team of the divisions; any other team gets the player on its own list of players only, as if
// they had joined from its link, ready for its next registration.

const { auditLog, player, rosterEntry, rosterPlayer, stage, stageEntry, team: teamTable } = schema;

/** A team staff may hand over: any of the organisation's, with its division if it has one now. */
export interface HandoverTeam {
  teamId: number;
  name: string;
  tag: string;
  /** Its division in the league's current season; null for a team without a place in it. */
  division: string | null;
}

/**
 * Every team of the league's organisation, not only the current season's (maintainer,
 * 2 December 2026): a team invited to the cup, or one without a place this season, has an owner
 * to hand over to as well. The season's teams come first, by division, then the others by name.
 */
function organisationTeams(db: Pick<Db, 'select'>, league: GuildLeague): HandoverTeam[] {
  const placed = league.season ? listSeasonTeams(db, league.season.id) : [];
  const inSeason = new Set(placed.map((found) => found.teamId));
  const others = db
    .select({ teamId: teamTable.id, name: teamTable.name, tag: teamTable.tag })
    .from(teamTable)
    .where(eq(teamTable.orgId, league.org.id))
    .orderBy(asc(teamTable.name))
    .all()
    .filter((found) => !inSeason.has(found.teamId));
  return [
    ...placed.map(({ teamId, name, tag, division }) => ({ teamId, name, tag, division })),
    ...others.map((found) => ({ ...found, division: null })),
  ];
}

/** The organisation's teams whose name, tag or division start like what league staff typed. */
export function handoverTeams(
  db: Pick<Db, 'select'>,
  actor: Pick<Actor, 'guildId' | 'memberRoleIds'>,
  query: string,
  limit: number,
): HandoverTeam[] {
  const staff = requireStaff(db, actor);
  if (!staff.ok) return [];
  return filterTeams(organisationTeams(db, staff.league), query, limit);
}

export type HandoverReply =
  | { ok: true; team: HandoverTeam }
  | { ok: false; error: TeamStaffError }
  | { ok: false; error: 'role_full'; max: number };

/**
 * `/handover`: league staff make a member the owner of any team of the organisation, in the
 * current season or not; the club's previous owner leaves it. A division's staff may hand over
 * the teams of their division only. Audited on the club, like `setTeamOwner`.
 */
export function handOverTeam(
  db: Db,
  actor: Actor,
  request: { teamId: number; member: MemberRef },
  now: number,
): HandoverReply {
  const staff = requireStaff(db, actor, { teamId: request.teamId });
  if (!staff.ok) return staff;
  const { league } = staff;
  // A team of another organisation is reported as missing, like an unknown one.
  const team = organisationTeams(db, league).find((found) => found.teamId === request.teamId);
  if (!team) return { ok: false, error: 'team_not_found' };

  return db.transaction((tx): HandoverReply => {
    const orgId = league.org.id;
    const playerId = ensurePlayer(
      tx,
      { orgId, discordUserId: request.member.id, displayName: request.member.displayName },
      now,
    ).id;
    const change = { kind: 'team_owner', playerId } as const;
    const checked = checkStaffChange(tx, team.teamId, change, roleLimits(league), true);
    if (!checked.ok) return checked;
    const by = ensurePlayer(
      tx,
      { orgId, discordUserId: actor.user.id, displayName: actor.user.displayName },
      now,
    ).id;
    applyStaffChange(tx, team.teamId, change, { playerId: by, kind: 'user' }, now);
    return { ok: true, team };
  });
}

export type SeasonPlayerError =
  | 'not_linked'
  | 'no_season'
  | 'team_not_found'
  | 'not_allowed'
  | 'already_on_roster'
  | 'on_other_team';

export type SeasonLineupReply =
  | { ok: true }
  | { ok: false; error: 'already_on_roster' | 'on_other_team' }
  | { ok: false; error: 'roster_full'; max: number };

/**
 * Puts a player in a team's lineup of the season, and on the team's own list of players as if
 * they had joined from its link, within the league's starters and substitutes. Shared by
 * `/roster-add` and the invitations of a team's role (M-52); the caller audits.
 */
export function addToSeasonLineup(
  tx: Tx,
  entry: {
    seasonId: number;
    teamId: number;
    playerId: number;
    role: 'player' | 'sub';
    max: number;
    now: number;
  },
): SeasonLineupReply {
  const open = tx
    .select()
    .from(rosterEntry)
    .where(and(eq(rosterEntry.seasonId, entry.seasonId), isNull(rosterEntry.validTo)))
    .all();
  const held = open.find((one) => one.playerId === entry.playerId);
  if (held) {
    return {
      ok: false,
      error: held.teamId === entry.teamId ? 'already_on_roster' : 'on_other_team',
    };
  }
  if (open.filter((one) => one.teamId === entry.teamId).length >= entry.max) {
    return { ok: false, error: 'roster_full', max: entry.max };
  }
  tx.insert(rosterEntry)
    .values({
      seasonId: entry.seasonId,
      teamId: entry.teamId,
      playerId: entry.playerId,
      role: entry.role,
      validFrom: entry.now,
    })
    .run();
  const listed = tx
    .select({ id: rosterPlayer.id })
    .from(rosterPlayer)
    .where(
      and(
        eq(rosterPlayer.teamId, entry.teamId),
        eq(rosterPlayer.playerId, entry.playerId),
        isNull(rosterPlayer.leftAt),
      ),
    )
    .get();
  if (!listed) {
    tx.insert(rosterPlayer)
      .values({ teamId: entry.teamId, playerId: entry.playerId, joinedAt: entry.now })
      .run();
  }
  return { ok: true };
}

export type SeasonPlayerReply =
  | {
      ok: true;
      team: HandoverTeam;
      playerName: string;
      /** In the season's lineup; false: on the team's own list of players only. */
      lineup: boolean;
    }
  | { ok: false; error: SeasonPlayerError }
  | { ok: false; error: 'roster_full'; max: number };

/** Whether the team plays the season: a place in its divisions, or an invitation to its cup. */
function playsSeason(db: Pick<Db, 'select'>, seasonId: number, team: HandoverTeam): boolean {
  if (team.division !== null) return true;
  return (
    db
      .select({ id: stageEntry.id })
      .from(stageEntry)
      .innerJoin(stage, eq(stageEntry.stageId, stage.id))
      .where(and(eq(stage.seasonId, seasonId), eq(stageEntry.teamId, team.teamId)))
      .get() !== undefined
  );
}

/** Puts a player on the team's own list of players, within the group's limit per roster. */
function addToRosterList(
  tx: Tx,
  entry: { teamId: number; playerId: number; max: number; now: number },
):
  | { ok: true }
  | { ok: false; error: 'already_on_roster' }
  | { ok: false; error: 'roster_full'; max: number } {
  const members = tx
    .select({ playerId: rosterPlayer.playerId })
    .from(rosterPlayer)
    .where(and(eq(rosterPlayer.teamId, entry.teamId), isNull(rosterPlayer.leftAt)))
    .all();
  if (members.some((member) => member.playerId === entry.playerId)) {
    return { ok: false, error: 'already_on_roster' };
  }
  if (members.length >= entry.max) return { ok: false, error: 'roster_full', max: entry.max };
  tx.insert(rosterPlayer)
    .values({ teamId: entry.teamId, playerId: entry.playerId, joinedAt: entry.now })
    .run();
  return { ok: true };
}

/**
 * A team's official who manages its players (its owner, a club manager or a manager), or league
 * staff, adds a member to any team of the organisation. A team that plays the league's season
 * (in its divisions or invited to its cup) gets them in the season's lineup, as a starter or a
 * substitute, up to the league's starters and substitutes; any other team, or every team once
 * the season is closed, on its own list of players only, up to the group's limit per roster.
 * Audited in the same transaction.
 */
export function addSeasonPlayer(
  db: Db,
  actor: Actor,
  request: { teamId: number; member: MemberRef; role: 'player' | 'sub' },
  now: number,
): SeasonPlayerReply {
  const league = actor.guildId === null ? undefined : findGuildLeague(db, actor.guildId);
  if (!league) return { ok: false, error: 'not_linked' };
  // A team of another organisation is reported as missing, like an unknown one.
  const team = organisationTeams(db, league).find((found) => found.teamId === request.teamId);
  if (!team) return { ok: false, error: 'team_not_found' };
  const caller = db
    .select({ id: player.id })
    .from(player)
    .where(eq(player.discordUserId, actor.user.id))
    .get();
  const allowed =
    requireStaff(db, actor, { teamId: team.teamId }).ok ||
    (caller !== undefined && managesPlayers(db, caller.id, team.teamId));
  if (!allowed) return { ok: false, error: 'not_allowed' };
  const season =
    league.season && league.season.status !== 'closed' && playsSeason(db, league.season.id, team)
      ? league.season
      : null;
  const rules = league.competition.rulesetJson.registration;

  return db.transaction((tx): SeasonPlayerReply => {
    const added = ensurePlayer(
      tx,
      {
        orgId: league.org.id,
        discordUserId: request.member.id,
        displayName: request.member.displayName,
      },
      now,
    );
    const joined = season
      ? addToSeasonLineup(tx, {
          seasonId: season.id,
          teamId: team.teamId,
          playerId: added.id,
          role: request.role,
          max: rules.starters + rules.subs_max,
          now,
        })
      : addToRosterList(tx, {
          teamId: team.teamId,
          playerId: added.id,
          max: league.org.settingsJson.rosters.players_max,
          now,
        });
    if (!joined.ok) return joined;
    tx.insert(auditLog)
      .values({
        actorPlayerId: caller?.id ?? null,
        actorKind: 'user',
        action: 'roster.add_direct',
        entity: 'team',
        entityId: String(team.teamId),
        afterJson: {
          playerId: added.id,
          seasonId: season?.id ?? null,
          ...(season ? { role: request.role } : {}),
          temporary: 'S3 handover',
        },
        at: now,
      })
      .run();
    return { ok: true, team, playerName: added.displayName, lineup: season !== null };
  });
}

export type RemoveSeasonPlayerReply =
  | {
      ok: true;
      team: HandoverTeam;
      playerName: string;
      /** They left the season's lineup too, not only the team's list of players. */
      lineup: boolean;
    }
  | { ok: false; error: 'not_linked' | 'team_not_found' | 'not_allowed' | 'not_on_roster' };

/**
 * `/roster-remove` (maintainer, 3 December 2026): undoes `/roster-add`, for the same people and
 * teams. The player leaves the team's lineup of the league's season (the row ends, so it stays
 * in the history) and its own list of players, with the registrations it has waiting, as when
 * an official removes them on the website. Audited in the same transaction.
 */
export function removeSeasonPlayer(
  db: Db,
  actor: Actor,
  request: { teamId: number; member: MemberRef },
  now: number,
): RemoveSeasonPlayerReply {
  const league = actor.guildId === null ? undefined : findGuildLeague(db, actor.guildId);
  if (!league) return { ok: false, error: 'not_linked' };
  const team = organisationTeams(db, league).find((found) => found.teamId === request.teamId);
  if (!team) return { ok: false, error: 'team_not_found' };
  const caller = db
    .select({ id: player.id })
    .from(player)
    .where(eq(player.discordUserId, actor.user.id))
    .get();
  const allowed =
    requireStaff(db, actor, { teamId: team.teamId }).ok ||
    (caller !== undefined && managesPlayers(db, caller.id, team.teamId));
  if (!allowed) return { ok: false, error: 'not_allowed' };
  // Someone Ligo does not know is on no team: nobody is created just to be refused.
  const target = db
    .select({ id: player.id, name: player.displayName })
    .from(player)
    .where(eq(player.discordUserId, request.member.id))
    .get();
  if (!target) return { ok: false, error: 'not_on_roster' };
  const season = league.season;

  return db.transaction((tx): RemoveSeasonPlayerReply => {
    const entry = season
      ? tx
          .select()
          .from(rosterEntry)
          .where(
            and(
              eq(rosterEntry.seasonId, season.id),
              eq(rosterEntry.teamId, team.teamId),
              eq(rosterEntry.playerId, target.id),
              isNull(rosterEntry.validTo),
            ),
          )
          .get()
      : undefined;
    if (entry) {
      tx.update(rosterEntry).set({ validTo: now }).where(eq(rosterEntry.id, entry.id)).run();
    }
    const listed = leaveRosterList(tx, team.teamId, target.id, now);
    if (!entry && !listed) return { ok: false, error: 'not_on_roster' };
    tx.insert(auditLog)
      .values({
        actorPlayerId: caller?.id ?? null,
        actorKind: 'user',
        action: 'roster.remove_direct',
        entity: 'team',
        entityId: String(team.teamId),
        beforeJson: {
          playerId: target.id,
          lineup: entry
            ? { seasonId: entry.seasonId, role: entry.role, captain: entry.captain }
            : null,
          listedSince: listed?.joinedAt ?? null,
        },
        afterJson: {
          left: true,
          ...(listed && listed.registrations.length > 0
            ? { registrations: listed.registrations }
            : {}),
          temporary: 'S3 handover',
        },
        at: now,
      })
      .run();
    return { ok: true, team, playerName: target.name, lineup: entry !== undefined };
  });
}

/**
 * The teams a member may pick in `/roster-add`: every team of the organisation for league staff,
 * else those whose players they manage.
 */
export function rosterAddTeams(
  db: Pick<Db, 'select'>,
  actor: Actor,
  query: string,
  limit: number,
): HandoverTeam[] {
  const league = actor.guildId === null ? undefined : findGuildLeague(db, actor.guildId);
  if (!league) return [];
  const teams = organisationTeams(db, league);
  if (requireStaff(db, actor).ok) return filterTeams(teams, query, limit);
  const caller = db
    .select({ id: player.id })
    .from(player)
    .where(eq(player.discordUserId, actor.user.id))
    .get();
  if (!caller) return [];
  const mine = new Set(rostersManagedBy(db, caller.id));
  return filterTeams(
    teams.filter((found) => mine.has(found.teamId)),
    query,
    limit,
  );
}
