import {
  categoryName,
  fillTemplate,
  type DesiredRole,
  type DiscordSettings,
  type KnownObject,
  type RoleInviteTargets,
} from '@ligo/core';
import { schema, type Db } from '@ligo/db';
import { and, eq, gt, inArray, isNull, lte, ne, or } from 'drizzle-orm';
import type { DiscordGateway } from '../discord/gateway.ts';
import { withGuildLock } from './guild-lock.ts';
import { cancelRoleInvites, inviteRoleHolders, pendingInvitees } from './role-invites.ts';

// Team roles (phase 4; design doc section 6, "Reconciler"; M-46): one role per roster playing in
// the competition, held by its season lineup's players and its officials with a Discord account.
// Pure reads: the reconciler compares this with the server and makes the changes.

const {
  club,
  clubStaff,
  division,
  player,
  rosterEntry,
  rosterPlayer,
  season,
  slot,
  stage,
  stageEntry,
  team,
  teamStaff,
} = schema;

type Reader = Pick<Db, 'select'>;

/** The key of a roster's role in `discord_object` and in the reconciler's desired state. */
export const teamRoleKey = (teamId: number) => `team:${String(teamId)}`;

/**
 * The slots that hold a team role: a team still playing (active, or frozen while staff decide),
 * in a season not closed yet. A team withdrawn or excluded loses its role, and so does every team
 * once its season is closed.
 */
const HOLDING_SLOTS = ['active', 'frozen'] as const;

export interface CompetitionRoster {
  teamId: number;
  clubId: number;
  name: string;
  tag: string;
  /** The roster's first colour (its club's when it has none), as Discord takes it (0xRRGGBB). */
  color: number | null;
  /**
   * The seasons it has a holding slot in; empty for a team only invited to a cup, which has no
   * season lineup.
   */
  seasonIds: number[];
  /** The seasons it is invited to the cup of without a slot, where its invitations are made. */
  cupSeasonIds: number[];
}

const rosterColumns = {
  teamId: team.id,
  clubId: team.clubId,
  name: team.name,
  tag: team.tag,
  colors: team.colorsJson,
  clubColors: club.colorsJson,
  seasonId: season.id,
};

/**
 * The rosters playing one of the competition's seasons not closed, by ID: those with a holding
 * slot, and those invited to its cup without one (maintainer, 2 December 2026), so they see their
 * cup match channels.
 */
export function competitionRosters(db: Reader, competitionId: number): CompetitionRoster[] {
  const placed = db
    .select(rosterColumns)
    .from(slot)
    .innerJoin(division, eq(slot.divisionId, division.id))
    .innerJoin(season, eq(division.seasonId, season.id))
    .innerJoin(team, eq(slot.teamId, team.id))
    .innerJoin(club, eq(team.clubId, club.id))
    .where(
      and(
        eq(season.competitionId, competitionId),
        ne(season.status, 'closed'),
        inArray(slot.status, HOLDING_SLOTS),
      ),
    )
    .all();
  const invited = db
    .select(rosterColumns)
    .from(stageEntry)
    .innerJoin(stage, eq(stageEntry.stageId, stage.id))
    .innerJoin(season, eq(stage.seasonId, season.id))
    .innerJoin(team, eq(stageEntry.teamId, team.id))
    .innerJoin(club, eq(team.clubId, club.id))
    .where(and(eq(season.competitionId, competitionId), ne(season.status, 'closed')))
    .all();
  const rosters = new Map<number, CompetitionRoster>();
  for (const row of [...placed, ...invited].sort((x, y) => x.teamId - y.teamId)) {
    if (rosters.has(row.teamId)) continue;
    // A roster without colours of its own wears its club's.
    const first = (row.colors ?? row.clubColors)[0];
    rosters.set(row.teamId, {
      teamId: row.teamId,
      clubId: row.clubId,
      name: row.name,
      tag: row.tag,
      color: first === undefined ? null : Number.parseInt(first.slice(1), 16),
      seasonIds: [],
      cupSeasonIds: [],
    });
  }
  // Only a slot brings a season lineup: an invited team's seasons stay empty.
  for (const row of placed) {
    const known = rosters.get(row.teamId);
    if (known && !known.seasonIds.includes(row.seasonId)) known.seasonIds.push(row.seasonId);
  }
  for (const row of invited) {
    const known = rosters.get(row.teamId);
    if (known && known.seasonIds.length === 0 && !known.cupSeasonIds.includes(row.seasonId))
      known.cupSeasonIds.push(row.seasonId);
  }
  return [...rosters.values()];
}

/** Discord user IDs of the rows that have one: a player without an account gets nothing. */
const discordIds = (rows: readonly { discordUserId: string | null }[]) =>
  rows.flatMap((row) => (row.discordUserId === null ? [] : [row.discordUserId]));

/**
 * A roster's season lineup in those seasons as of `now` (a move waiting for its start date not
 * yet, an ended one no longer), by Discord user ID.
 */
export function lineupDiscordIds(
  db: Reader,
  teamId: number,
  seasonIds: readonly number[],
  now: number,
  options: { captainOnly?: boolean } = {},
): string[] {
  if (seasonIds.length === 0) return [];
  return discordIds(
    db
      .select({ discordUserId: player.discordUserId })
      .from(rosterEntry)
      .innerJoin(player, eq(rosterEntry.playerId, player.id))
      .where(
        and(
          eq(rosterEntry.teamId, teamId),
          inArray(rosterEntry.seasonId, [...seasonIds]),
          lte(rosterEntry.validFrom, now),
          or(isNull(rosterEntry.validTo), gt(rosterEntry.validTo, now)),
          options.captainOnly ? eq(rosterEntry.captain, true) : undefined,
        ),
      )
      .all(),
  );
}

/** A roster's players now, for a team only invited to a cup, which has no season lineup. */
export function rosterDiscordIds(db: Reader, teamId: number, now: number): string[] {
  return discordIds(
    db
      .select({ discordUserId: player.discordUserId })
      .from(rosterPlayer)
      .innerJoin(player, eq(rosterPlayer.playerId, player.id))
      .where(
        and(
          eq(rosterPlayer.teamId, teamId),
          lte(rosterPlayer.joinedAt, now),
          or(isNull(rosterPlayer.leftAt), gt(rosterPlayer.leftAt, now)),
        ),
      )
      .all(),
  );
}

/**
 * Who acts for a roster now: its own managers and coaches and its club's officials, or with
 * `ownersOnly` its club's owner alone.
 */
export function officialDiscordIds(
  db: Reader,
  roster: { teamId: number; clubId: number },
  options: { ownersOnly?: boolean } = {},
): string[] {
  // 'owner' rows of team_staff are history from before clubs, as in `teamsOfPlayer`.
  const own = options.ownersOnly
    ? []
    : db
        .select({ discordUserId: player.discordUserId })
        .from(teamStaff)
        .innerJoin(player, eq(teamStaff.playerId, player.id))
        .where(
          and(
            eq(teamStaff.teamId, roster.teamId),
            isNull(teamStaff.until),
            inArray(teamStaff.role, ['manager', 'coach']),
          ),
        )
        .all();
  const club = db
    .select({ discordUserId: player.discordUserId })
    .from(clubStaff)
    .innerJoin(player, eq(clubStaff.playerId, player.id))
    .where(
      and(
        eq(clubStaff.clubId, roster.clubId),
        isNull(clubStaff.until),
        options.ownersOnly ? eq(clubStaff.role, 'owner') : undefined,
      ),
    )
    .all();
  return discordIds([...own, ...club]);
}

/**
 * Who should hold a roster's role: its lineup in those seasons as of `now`, its own officials
 * and its club's, and, until they answer, the holders of a linked role invited to its lineup
 * (M-52, temporary). Players without a Discord account are left out: there is nobody to give it
 * to.
 */
function holders(db: Reader, roster: CompetitionRoster, now: number): string[] {
  // A team only invited to a cup has no season lineup: its roster's players now play for it.
  const lineup =
    roster.seasonIds.length === 0
      ? rosterDiscordIds(db, roster.teamId, now)
      : lineupDiscordIds(db, roster.teamId, roster.seasonIds, now);
  const ids = new Set([...lineup, ...officialDiscordIds(db, roster)]);
  const inviteSeasons = [...roster.seasonIds, ...roster.cupSeasonIds];
  if (inviteSeasons.length > 0)
    for (const id of pendingInvitees(db, roster.teamId, inviteSeasons, now)) ids.add(id);
  return [...ids].sort();
}

/** The team roles the competition's server should hold, by roster ID. */
export function desiredTeamRoles(
  db: Reader,
  competitionId: number,
  settings: DiscordSettings,
  now: number,
): DesiredRole[] {
  return competitionRosters(db, competitionId).map((roster) => ({
    key: teamRoleKey(roster.teamId),
    name: categoryName(
      fillTemplate(settings.team_role_template, { name: roster.name, tag: roster.tag }),
    ),
    color: roster.color,
    mentionable: settings.team_roles_mentionable,
    members: holders(db, roster, now),
  }));
}

/** The team roles stored for a server, by key. */
export function storedTeamRoles(db: Reader, guildId: string): Map<string, KnownObject> {
  const rows = db
    .select()
    .from(schema.discordObject)
    .where(
      and(eq(schema.discordObject.guildId, guildId), eq(schema.discordObject.kind, 'team_role')),
    )
    .all();
  return new Map(
    rows.map((row) => [
      row.key,
      { kind: row.kind, key: row.key, discordId: row.discordId, createdByLigo: row.createdByLigo },
    ]),
  );
}

/** The league roles Ligo holds in a server (M-69), by Discord ID. */
function leagueRoleIds(db: Reader, guildId: string): Set<string> {
  return new Set(
    db
      .select({ discordId: schema.discordObject.discordId })
      .from(schema.discordObject)
      .where(
        and(
          eq(schema.discordObject.guildId, guildId),
          eq(schema.discordObject.kind, 'league_role'),
        ),
      )
      .all()
      .map((row) => row.discordId),
  );
}

export type TeamRoleError =
  | 'not_linked'
  | 'not_a_roster'
  | 'not_in_server'
  | 'discord_unavailable'
  | 'unknown_role'
  | 'reserved_role'
  | 'role_taken'
  | 'not_a_link';

export interface RosterRole {
  teamId: number;
  name: string;
  tag: string;
  /** Its role in the server: made by Ligo, or linked by staff; null until the next sync. */
  role: { id: string; name: string; linked: boolean } | null;
}

export interface TeamRoleChoices {
  ok: true;
  rosters: RosterRole[];
  /** Roles staff may link: none of the league's staff roles, and none Ligo already holds. */
  linkable: { id: string; name: string }[];
}

/** Roles that are never a team's: @everyone, the league's staff role and its divisions'. */
function reservedRoles(db: Reader, competitionId: number, everyoneId: string, staffRoleId: string) {
  const divisions = db
    .select({ roleId: division.staffRoleId })
    .from(division)
    .innerJoin(season, eq(division.seasonId, season.id))
    .where(eq(season.competitionId, competitionId))
    .all();
  const reserved = new Set([everyoneId, staffRoleId]);
  for (const row of divisions) if (row.roleId !== null) reserved.add(row.roleId);
  return reserved;
}

const guildOf = (db: Reader, competitionId: number) =>
  db
    .select()
    .from(schema.leagueGuild)
    .where(eq(schema.leagueGuild.competitionId, competitionId))
    .get();

async function snapshotOf(gateway: DiscordGateway, guildId: string) {
  try {
    const snapshot = await gateway.guildSnapshot(guildId);
    return snapshot ?? ('not_in_server' as const);
  } catch {
    return 'discord_unavailable' as const;
  }
}

/** The competition's rosters with their role in its server, and the roles staff may link. */
export async function teamRoleChoices(
  db: Reader,
  gateway: DiscordGateway,
  competitionId: number,
): Promise<
  TeamRoleChoices | { ok: false; error: 'not_linked' | 'not_in_server' | 'discord_unavailable' }
> {
  const guild = guildOf(db, competitionId);
  if (!guild) return { ok: false, error: 'not_linked' };
  const snapshot = await snapshotOf(gateway, guild.guildId);
  if (typeof snapshot === 'string') return { ok: false, error: snapshot };
  const names = new Map(snapshot.roles.map((role) => [role.id, role.name]));
  const stored = storedTeamRoles(db, guild.guildId);
  const held = new Set([
    ...[...stored.values()].map((object) => object.discordId),
    ...leagueRoleIds(db, guild.guildId),
  ]);
  const reserved = reservedRoles(db, competitionId, snapshot.everyoneId, guild.staffRoleId);
  return {
    ok: true,
    rosters: competitionRosters(db, competitionId).map((roster) => {
      const object = stored.get(teamRoleKey(roster.teamId));
      const name = object && names.get(object.discordId);
      return {
        teamId: roster.teamId,
        name: roster.name,
        tag: roster.tag,
        role:
          object && name !== undefined
            ? { id: object.discordId, name, linked: !object.createdByLigo }
            : null,
      };
    }),
    linkable: snapshot.roles
      .filter(
        (role) =>
          !reserved.has(role.id) &&
          !held.has(role.id) &&
          !guild.matchChannelRoleIdsJson.includes(role.id),
      )
      .map((role) => ({ id: role.id, name: role.name }))
      .sort((a, b) => a.name.localeCompare(b.name)),
  };
}

export interface TeamRoleChange {
  competitionId: number;
  teamId: number;
  actorPlayerId: number;
  now: number;
}

type Reply = { ok: true } | { ok: false; error: TeamRoleError };

/** Invitations sent to a linked role's holders (M-52, temporary); null when there were none to send. */
export type RoleInvites = (RoleInviteTargets & { seasonId: number }) | null;

type LinkReply = { ok: true; invites: RoleInvites } | { ok: false; error: TeamRoleError };

/**
 * Links an existing server role to a roster (M-46): Ligo then gives it to the roster's holders
 * and takes it from anyone else, but never renames, recolours or deletes it. A role Ligo made for
 * the roster before is deleted first, since nothing needs it any more. Runs between syncs of the
 * server, so a sync never makes the roster a role at the same moment. Its holders are invited to
 * the roster's lineup in the same transaction (M-52, temporary), so no sync takes the role from
 * them before they answer.
 */
export function linkTeamRole(
  db: Db,
  gateway: DiscordGateway,
  change: TeamRoleChange & { roleId: string },
): Promise<LinkReply> {
  const guild = guildOf(db, change.competitionId);
  if (!guild) return Promise.resolve({ ok: false, error: 'not_linked' });
  return withGuildLock(guild.guildId, async (): Promise<LinkReply> => {
    if (!competitionRosters(db, change.competitionId).some((r) => r.teamId === change.teamId))
      return { ok: false, error: 'not_a_roster' };
    const snapshot = await snapshotOf(gateway, guild.guildId);
    if (typeof snapshot === 'string') return { ok: false, error: snapshot };
    if (!snapshot.roles.some((role) => role.id === change.roleId))
      return { ok: false, error: 'unknown_role' };
    const reserved = reservedRoles(
      db,
      change.competitionId,
      snapshot.everyoneId,
      guild.staffRoleId,
    );
    // A role added to every match channel (M-60) is not a team's either; it stays out of
    // `reserved`, whose holders a new team role never invites, since they are staff.
    // Nor is a league role (M-69), which Ligo gives to people of its own choosing.
    if (
      reserved.has(change.roleId) ||
      guild.matchChannelRoleIdsJson.includes(change.roleId) ||
      leagueRoleIds(db, guild.guildId).has(change.roleId)
    )
      return { ok: false, error: 'reserved_role' };
    const key = teamRoleKey(change.teamId);
    const stored = storedTeamRoles(db, guild.guildId);
    const before = stored.get(key);
    if (before?.discordId === change.roleId && !before.createdByLigo)
      return { ok: true, invites: null };
    if ([...stored.values()].some((object) => object.discordId === change.roleId))
      return { ok: false, error: 'role_taken' };
    if (before?.createdByLigo && snapshot.roles.some((role) => role.id === before.discordId)) {
      try {
        await gateway.changeGuild(
          guild.guildId,
          { kind: 'delete_role', roleId: before.discordId },
          'Ligo: a role was linked to this team instead',
        );
      } catch {
        return { ok: false, error: 'discord_unavailable' };
      }
    }
    return db.transaction((tx): LinkReply => {
      const where = and(
        eq(schema.discordObject.guildId, guild.guildId),
        eq(schema.discordObject.kind, 'team_role'),
        eq(schema.discordObject.key, key),
      );
      tx.delete(schema.discordObject).where(where).run();
      tx.insert(schema.discordObject)
        .values({
          guildId: guild.guildId,
          kind: 'team_role',
          key,
          discordId: change.roleId,
          createdByLigo: false,
          createdAt: change.now,
        })
        .run();
      tx.insert(schema.auditLog)
        .values({
          actorPlayerId: change.actorPlayerId,
          actorKind: 'user',
          action: 'discord.team_role.link',
          entity: 'team',
          entityId: String(change.teamId),
          beforeJson: before
            ? { roleId: before.discordId, createdByLigo: before.createdByLigo }
            : null,
          afterJson: { roleId: change.roleId, guildId: guild.guildId },
          at: change.now,
        })
        .run();
      const invites = inviteRoleHolders(tx, {
        competitionId: change.competitionId,
        teamId: change.teamId,
        roleId: change.roleId,
        snapshot,
        staffRoleIds: [...reserved],
        actorPlayerId: change.actorPlayerId,
        now: change.now,
      });
      return { ok: true, invites };
    });
  });
}

/** Unlinks a role staff linked: it stays in the server as it is, and the next sync makes one. */
export function unlinkTeamRole(db: Db, change: TeamRoleChange): Promise<Reply> {
  const guild = guildOf(db, change.competitionId);
  if (!guild) return Promise.resolve({ ok: false, error: 'not_linked' });
  return withGuildLock(guild.guildId, (): Promise<Reply> => {
    const key = teamRoleKey(change.teamId);
    const before = storedTeamRoles(db, guild.guildId).get(key);
    if (!before || before.createdByLigo) return Promise.resolve({ ok: false, error: 'not_a_link' });
    db.transaction((tx) => {
      tx.delete(schema.discordObject)
        .where(
          and(
            eq(schema.discordObject.guildId, guild.guildId),
            eq(schema.discordObject.kind, 'team_role'),
            eq(schema.discordObject.key, key),
          ),
        )
        .run();
      tx.insert(schema.auditLog)
        .values({
          actorPlayerId: change.actorPlayerId,
          actorKind: 'user',
          action: 'discord.team_role.unlink',
          entity: 'team',
          entityId: String(change.teamId),
          beforeJson: { roleId: before.discordId, guildId: guild.guildId },
          // The invitations its holders had not answered go with it (M-52, temporary).
          afterJson: { invitesCancelled: cancelRoleInvites(tx, change.teamId, change.now) },
          at: change.now,
        })
        .run();
    });
    return Promise.resolve({ ok: true });
  });
}

export type SaveTeamRolesReply =
  | {
      ok: true;
      changed: number;
      errors: { teamId: number; error: TeamRoleError }[];
      /** The invitations each newly linked role sent its holders (M-52, temporary). */
      invites: { teamId: number; invites: NonNullable<RoleInvites> }[];
    }
  | { ok: false; error: 'not_linked' | 'not_in_server' | 'discord_unavailable' };

/**
 * Every roster's role from one form (maintainer, 2 December 2026): for each roster, the role
 * linked to it, or `''` for Ligo's own. Only the rosters whose choice changed are touched: those
 * leaving a linked role are unlinked first, so two rosters can swap their roles in one save, then
 * the new links are made. A roster that cannot change is reported; the others are saved.
 */
export async function saveTeamRoles(
  db: Db,
  gateway: DiscordGateway,
  request: {
    competitionId: number;
    actorPlayerId: number;
    now: number;
    choices: Map<number, string>;
  },
): Promise<SaveTeamRolesReply> {
  const current = await teamRoleChoices(db, gateway, request.competitionId);
  if (!current.ok) return current;
  const linkedOf = new Map(
    current.rosters.map((roster) => [roster.teamId, roster.role?.linked ? roster.role.id : '']),
  );
  const changes = [...request.choices].filter(
    ([teamId, roleId]) => linkedOf.has(teamId) && linkedOf.get(teamId) !== roleId,
  );
  const change = (teamId: number) => ({
    competitionId: request.competitionId,
    teamId,
    actorPlayerId: request.actorPlayerId,
    now: request.now,
  });
  const errors: { teamId: number; error: TeamRoleError }[] = [];
  const invites: { teamId: number; invites: NonNullable<RoleInvites> }[] = [];
  const failed = new Set<number>();
  for (const [teamId] of changes) {
    if (linkedOf.get(teamId) === '') continue;
    const reply = await unlinkTeamRole(db, change(teamId));
    if (!reply.ok) {
      errors.push({ teamId, error: reply.error });
      failed.add(teamId);
    }
  }
  for (const [teamId, roleId] of changes) {
    if (roleId === '' || failed.has(teamId)) continue;
    const reply = await linkTeamRole(db, gateway, { ...change(teamId), roleId });
    if (!reply.ok) {
      errors.push({ teamId, error: reply.error });
      failed.add(teamId);
    } else if (reply.invites) invites.push({ teamId, invites: reply.invites });
  }
  return { ok: true, changed: changes.length - failed.size, errors, invites };
}

export type InviteHoldersReply =
  | { ok: true; invites: { teamId: number; invites: NonNullable<RoleInvites> }[] }
  | { ok: false; error: TeamRoleError };

/**
 * Invites the holders of roles linked before linking invited anyone (M-52, temporary; LFR's
 * roles, restored on 1 December 2026): every linked role's, or one roster's (`teamId`). Holders
 * with an open invitation keep it, those who declined are not asked again, and a role Ligo made
 * has nobody to invite, since Ligo gave it to the people it knows. Audited per roster.
 */
export function inviteLinkedRoleHolders(
  db: Db,
  gateway: DiscordGateway,
  request: { competitionId: number; actorPlayerId: number; now: number; teamId: number | null },
): Promise<InviteHoldersReply> {
  const guild = guildOf(db, request.competitionId);
  if (!guild) return Promise.resolve({ ok: false, error: 'not_linked' });
  return withGuildLock(guild.guildId, async (): Promise<InviteHoldersReply> => {
    const rosters = competitionRosters(db, request.competitionId).filter(
      (roster) => request.teamId === null || roster.teamId === request.teamId,
    );
    if (rosters.length === 0) return { ok: false, error: 'not_a_roster' };
    const stored = storedTeamRoles(db, guild.guildId);
    const linked = rosters.flatMap((roster) => {
      const object = stored.get(teamRoleKey(roster.teamId));
      return object && !object.createdByLigo
        ? [{ teamId: roster.teamId, roleId: object.discordId }]
        : [];
    });
    if (request.teamId !== null && linked.length === 0) return { ok: false, error: 'not_a_link' };
    const snapshot = await snapshotOf(gateway, guild.guildId);
    if (typeof snapshot === 'string') return { ok: false, error: snapshot };
    const reserved = [
      ...reservedRoles(db, request.competitionId, snapshot.everyoneId, guild.staffRoleId),
    ];
    const present = new Set(snapshot.roles.map((role) => role.id));
    return db.transaction((tx): InviteHoldersReply => {
      const invites: { teamId: number; invites: NonNullable<RoleInvites> }[] = [];
      for (const { teamId, roleId } of linked) {
        // A role deleted in Discord has no holders left to invite.
        if (!present.has(roleId)) continue;
        const made = inviteRoleHolders(tx, {
          competitionId: request.competitionId,
          teamId,
          roleId,
          snapshot,
          staffRoleIds: reserved,
          actorPlayerId: request.actorPlayerId,
          now: request.now,
        });
        if (made) invites.push({ teamId, invites: made });
      }
      return { ok: true, invites };
    });
  });
}
