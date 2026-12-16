import { MATCH_CHANNEL_ROLES_MAX, schema, type Db } from '@ligo/db';
import { and, asc, eq, inArray } from 'drizzle-orm';
import type { DiscordGateway } from '../discord/gateway.ts';
import { findCompetitionAt, type CompetitionKey } from './competitions.ts';
import { ownsOrg } from './ligo-admin.ts';
import { competitionPath } from './paths.ts';

// A league's Discord server, set on the website (design doc section 7; maintainer, 15 November
// 2026). Every league has its own server. Rights come from Discord: whoever may manage the
// league's current server (its owner, or Manage Server) changes the staff role and the server's
// invitation link, or moves the league to another server they also manage, where the bot is.
// A competition without a server yet is linked by its organisation's owner, to a server they
// manage that no other competition uses.

const { auditLog, competition, division, leagueGuild, org, season } = schema;

type Gateway = Pick<DiscordGateway, 'manageableGuilds' | 'guildRoles' | 'resolveInvite'>;

/** The logged-in user, by their Discord account. */
export interface DiscordAdmin {
  playerId: number;
  discordUserId: string | null;
}

const INVITE_HOSTS = new Set(['discord.gg', 'discord.com', 'www.discord.com']);

/** A Discord server invitation, as people share it: `https://discord.gg/…`. */
export function isDiscordInvite(text: string): boolean {
  try {
    const url = new URL(text);
    return url.protocol === 'https:' && INVITE_HOSTS.has(url.hostname) && url.pathname.length > 1;
  } catch {
    return false;
  }
}

type Reader = Pick<Db, 'select'>;

function linked(db: Reader, key: CompetitionKey) {
  const found = findCompetitionAt(db, key);
  if (!found) return null;
  const guild = db
    .select()
    .from(leagueGuild)
    .where(eq(leagueGuild.competitionId, found.id))
    .orderBy(asc(leagueGuild.guildId))
    .get();
  const orgRow = db
    .select({ id: org.id, ownerDiscordUserId: org.ownerDiscordUserId })
    .from(org)
    .where(eq(org.slug, key.org))
    .get();
  if (!orgRow) return null;
  return { competition: found, org: orgRow, guild: guild ?? null };
}

type Access =
  | {
      ok: true;
      found: NonNullable<ReturnType<typeof linked>>;
      /** Null until the organisation's owner links the first one. */
      guild: typeof leagueGuild.$inferSelect | null;
      servers: { id: string; name: string }[];
    }
  | { ok: false; error: 'not_found' | 'not_admin' | 'discord_unavailable' };

/**
 * The competition, with every server the user manages: if they may manage its server, or, while
 * it has none, if they own its organisation. Owning the organisation gives no right over a
 * server already linked.
 */
async function access(
  db: Reader,
  gateway: Gateway,
  user: DiscordAdmin,
  key: CompetitionKey,
): Promise<Access> {
  const found = linked(db, key);
  if (!found) return { ok: false, error: 'not_found' };
  if (user.discordUserId === null) return { ok: false, error: 'not_admin' };
  if (!found.guild && !ownsOrg(found.org, user.discordUserId)) {
    return { ok: false, error: 'not_admin' };
  }
  let servers: { id: string; name: string }[];
  try {
    servers = await gateway.manageableGuilds(user.discordUserId);
  } catch {
    return { ok: false, error: 'discord_unavailable' };
  }
  const { guild } = found;
  if (guild && !servers.some((server) => server.id === guild.guildId)) {
    return { ok: false, error: 'not_admin' };
  }
  return { ok: true, found, guild, servers };
}

export type DiscordSettingsView =
  | {
      ok: true;
      /** `path` is its address, `/:org/:comp`. */
      competition: { id: number; name: string; slug: string; path: string };
      /** Null while the competition has no server. */
      current: {
        guildId: string;
        staffRoleId: string;
        inviteUrl: string | null;
        /** The roles added to every match channel (M-60). */
        matchChannelRoleIds: string[];
      } | null;
      /**
       * The servers the user manages where the bot is: the league may move to one of them. For a
       * first link, only those no other competition uses.
       */
      servers: { id: string; name: string }[];
      /**
       * The server shown in the form, with the roles it offers as the staff role; null when
       * there is none to link yet.
       */
      chosen: { id: string; name: string; roles: { id: string; name: string }[] } | null;
    }
  | { ok: false; error: 'not_found' | 'not_admin' | 'discord_unavailable' };

/** The settings page: `chosenGuildId` shows another of the user's servers, to move to it. */
export async function discordSettings(
  db: Reader,
  gateway: Gateway,
  user: DiscordAdmin,
  key: CompetitionKey,
  chosenGuildId: string | null,
): Promise<DiscordSettingsView> {
  const allowed = await access(db, gateway, user, key);
  if (!allowed.ok) return allowed;
  const { found, guild } = allowed;
  const used = new Set(
    guild
      ? []
      : db
          .select({ id: leagueGuild.guildId })
          .from(leagueGuild)
          .all()
          .map((row) => row.id),
  );
  const servers = allowed.servers.filter((server) => !used.has(server.id));
  const chosen =
    servers.find((server) => server.id === chosenGuildId) ??
    (guild ? servers.find((server) => server.id === guild.guildId) : servers[0]);
  let roles: { id: string; name: string }[] | null;
  try {
    roles = chosen ? await gateway.guildRoles(chosen.id) : null;
  } catch {
    return { ok: false, error: 'discord_unavailable' };
  }
  if (chosen ? !roles : guild) return { ok: false, error: 'discord_unavailable' };
  return {
    ok: true,
    competition: {
      id: found.competition.id,
      name: found.competition.name,
      slug: found.competition.slug,
      path: found.competition.path,
    },
    current: guild && {
      guildId: guild.guildId,
      staffRoleId: guild.staffRoleId,
      inviteUrl: guild.inviteUrl,
      matchChannelRoleIds: guild.matchChannelRoleIdsJson,
    },
    servers,
    chosen: chosen && roles ? { ...chosen, roles } : null,
  };
}

export interface DiscordSettingsChange {
  guildId: string;
  staffRoleId: string;
  inviteUrl: string;
  /** The roles added to every match channel besides the teams and staff (M-60). */
  matchChannelRoleIds: readonly string[];
}

export type SaveDiscordError =
  | 'not_found'
  | 'not_admin'
  | 'discord_unavailable'
  | 'server_not_managed'
  | 'server_taken'
  | 'invalid_role'
  | 'too_many_roles'
  | 'team_role'
  | 'invite_required'
  | 'invalid_invite'
  | 'invite_other_server'
  | 'invite_expires';

/**
 * The league's server, staff role and invitation, checked against Discord: the server one the
 * user manages and no other competition uses, the role one of its own, and the invitation one to
 * that server that never expires, since players follow it for the whole season. Moving to
 * another server forgets the channels of the old one. The roles added to every match channel
 * (M-60) are the server's own too, and never a team's: Discord takes one overwrite per role.
 */
export async function saveDiscordSettings(
  db: Db,
  gateway: Gateway,
  user: DiscordAdmin,
  key: CompetitionKey,
  change: DiscordSettingsChange,
  now: number,
): Promise<{ ok: true } | { ok: false; error: SaveDiscordError }> {
  const allowed = await access(db, gateway, user, key);
  if (!allowed.ok) return allowed;
  const { found, guild, servers } = allowed;
  const fail = (error: SaveDiscordError) => ({ ok: false as const, error });
  if (!servers.some((server) => server.id === change.guildId)) return fail('server_not_managed');
  const usedBy = (reader: Reader) =>
    reader
      .select({ competitionId: leagueGuild.competitionId })
      .from(leagueGuild)
      .where(eq(leagueGuild.guildId, change.guildId))
      .get();
  const taken = (reader: Reader) => {
    const other = usedBy(reader);
    return other !== undefined && other.competitionId !== found.competition.id;
  };
  if (taken(db)) return fail('server_taken');
  // The staff role is let in already.
  const matchChannelRoleIds = [...new Set(change.matchChannelRoleIds)].filter(
    (id) => id !== change.staffRoleId,
  );
  if (matchChannelRoleIds.length > MATCH_CHANNEL_ROLES_MAX) return fail('too_many_roles');
  const teamRoleIds = new Set(
    db
      .select({ id: schema.discordObject.discordId })
      .from(schema.discordObject)
      .where(
        and(
          eq(schema.discordObject.guildId, change.guildId),
          eq(schema.discordObject.kind, 'team_role'),
        ),
      )
      .all()
      .map((row) => row.id),
  );
  if (matchChannelRoleIds.some((id) => teamRoleIds.has(id))) return fail('team_role');
  const inviteUrl = change.inviteUrl.trim();
  if (inviteUrl === '') return fail('invite_required');
  if (!isDiscordInvite(inviteUrl)) return fail('invalid_invite');
  try {
    const roles = await gateway.guildRoles(change.guildId);
    const known = new Set(roles?.map((role) => role.id));
    if (!known.has(change.staffRoleId)) return fail('invalid_role');
    if (!matchChannelRoleIds.every((id) => known.has(id))) return fail('invalid_role');
    const invite = await gateway.resolveInvite(inviteUrl);
    if (!invite) return fail('invalid_invite');
    if (invite.guildId !== change.guildId) return fail('invite_other_server');
    if (invite.expiresAt !== null) return fail('invite_expires');
  } catch {
    return fail('discord_unavailable');
  }

  return db.transaction((tx) => {
    // Discord took a moment: another competition may have taken the server meanwhile.
    if (taken(tx)) return fail('server_taken');
    const moved = guild !== null && change.guildId !== guild.guildId;
    if (!guild) {
      // Someone else may have linked this competition meanwhile: owning the organisation no
      // longer gives the right to change its server.
      if (linked(tx, key)?.guild) return fail('not_admin');
      tx.insert(leagueGuild)
        .values({
          guildId: change.guildId,
          orgId: found.org.id,
          competitionId: found.competition.id,
          staffRoleId: change.staffRoleId,
          inviteUrl,
          matchChannelRoleIdsJson: matchChannelRoleIds,
        })
        .run();
    } else
      tx.update(leagueGuild)
        .set({
          guildId: change.guildId,
          staffRoleId: change.staffRoleId,
          inviteUrl,
          matchChannelRoleIdsJson: matchChannelRoleIds,
          // Channel IDs belong to a server: on another one, staff choose them again.
          ...(moved
            ? {
                alertsChannelId: null,
                resultsChannelId: null,
                mercatoChannelId: null,
                patchNotesChannelId: null,
                scheduleChannelId: null,
              }
            : {}),
        })
        .where(eq(leagueGuild.guildId, guild.guildId))
        .run();
    if (moved) {
      const seasons = tx
        .select({ id: season.id })
        .from(season)
        .where(eq(season.competitionId, found.competition.id))
        .all()
        .map((row) => row.id);
      if (seasons.length > 0) {
        tx.update(division)
          .set({ resultsChannelId: null })
          .where(inArray(division.seasonId, seasons))
          .run();
      }
    }
    tx.insert(auditLog)
      .values({
        actorPlayerId: user.playerId,
        actorKind: 'user',
        action: 'league.discord',
        entity: 'competition',
        entityId: String(found.competition.id),
        beforeJson: guild && {
          guildId: guild.guildId,
          staffRoleId: guild.staffRoleId,
          inviteUrl: guild.inviteUrl,
          matchChannelRoleIds: guild.matchChannelRoleIdsJson,
        },
        afterJson: {
          guildId: change.guildId,
          staffRoleId: change.staffRoleId,
          inviteUrl,
          matchChannelRoleIds,
        },
        at: now,
      })
      .run();
    return { ok: true as const };
  });
}

/** The competitions whose server the user may manage, for links on their own page. */
export async function adminCompetitions(
  db: Reader,
  gateway: Pick<DiscordGateway, 'manageableGuilds'>,
  discordUserId: string | null,
): Promise<{ name: string; path: string }[]> {
  if (discordUserId === null) return [];
  let servers: { id: string }[];
  try {
    servers = await gateway.manageableGuilds(discordUserId);
  } catch {
    return [];
  }
  const ids = servers.map((server) => server.id);
  if (ids.length === 0) return [];
  return db
    .select({ name: competition.name, slug: competition.slug, orgSlug: schema.org.slug })
    .from(leagueGuild)
    .innerJoin(competition, eq(leagueGuild.competitionId, competition.id))
    .innerJoin(schema.org, eq(competition.orgId, schema.org.id))
    .where(and(inArray(leagueGuild.guildId, ids)))
    .orderBy(asc(competition.name))
    .all()
    .map((row) => ({ name: row.name, path: competitionPath(row.orgSlug, row.slug) }));
}
