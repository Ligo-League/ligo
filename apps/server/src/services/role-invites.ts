import {
  roleInviteState,
  roleInviteTargets,
  type GuildSnapshot,
  type RoleInviteStatus,
  type RoleInviteTargets,
} from '@ligo/core';
import { findLeague, schema, type Db, type Tx } from '@ligo/db';
import { and, eq, gt, inArray, isNull, lte, ne, or } from 'drizzle-orm';
import { addToSeasonLineup } from './handover.ts';
import { requireStaff, type Actor } from './permissions.ts';
import { ensurePlayer } from './players.ts';
import { managesPlayers } from './rosters.ts';

// TEMPORARY, Season 3 only (M-52, maintainer, 1 December 2026): Season 3's players are known
// only from the hand-made team roles of LFR's server. When staff link such a role to a roster,
// its holders are invited to the roster's lineup of the season, in the same transaction as the
// link, before any sync can take the role from them. A pending invitation keeps the role; an
// accepted one puts the player in the lineup as `/roster-add` does; a declined, cancelled or
// expired one lets the next sync take the role away. To be removed for Season 4, with
// `/handover` and `/roster-add`.

const { auditLog, roleInvite, rosterEntry, player, slot, division } = schema;

type Reader = Pick<Db, 'select'>;

/**
 * Invites the holders of `roleId` to the roster's lineup of the competition's current season,
 * when the roster has a place in it or is invited to its cup. Nobody who declined is asked again. Runs inside the link's transaction; audited there.
 */
export function inviteRoleHolders(
  tx: Tx,
  link: {
    competitionId: number;
    teamId: number;
    roleId: string;
    snapshot: GuildSnapshot;
    /** The league's staff role and its divisions'. */
    staffRoleIds: readonly string[];
    actorPlayerId: number;
    now: number;
  },
): (RoleInviteTargets & { seasonId: number }) | null {
  const league = findLeague(tx, link.competitionId);
  const season = league?.season;
  if (!league || !season || season.status === 'closed') return null;
  const placed = tx
    .select({ id: slot.id })
    .from(slot)
    .innerJoin(division, eq(slot.divisionId, division.id))
    .where(
      and(
        eq(division.seasonId, season.id),
        eq(slot.teamId, link.teamId),
        inArray(slot.status, ['active', 'frozen']),
      ),
    )
    .get();
  // A team invited to the cup without a place plays the season too (maintainer, 2 December 2026):
  // its players join the season's lineup, which its cup matches read.
  const inCup =
    placed ??
    tx
      .select({ id: schema.stageEntry.id })
      .from(schema.stageEntry)
      .innerJoin(schema.stage, eq(schema.stageEntry.stageId, schema.stage.id))
      .where(and(eq(schema.stage.seasonId, season.id), eq(schema.stageEntry.teamId, link.teamId)))
      .get();
  if (!inCup) return null;

  const lineup = tx
    .select({ teamId: rosterEntry.teamId, discordUserId: player.discordUserId })
    .from(rosterEntry)
    .innerJoin(player, eq(rosterEntry.playerId, player.id))
    .where(
      and(
        eq(rosterEntry.seasonId, season.id),
        or(isNull(rosterEntry.validTo), gt(rosterEntry.validTo, link.now)),
      ),
    )
    .all();
  const inLineup = new Set<string>();
  const inOtherLineup = new Set<string>();
  for (const row of lineup) {
    if (row.discordUserId === null) continue;
    (row.teamId === link.teamId ? inLineup : inOtherLineup).add(row.discordUserId);
  }
  const ofRoster = and(eq(roleInvite.seasonId, season.id), eq(roleInvite.teamId, link.teamId));
  // An expired invitation gives way to the new one: one may be open per person and roster.
  tx.update(roleInvite)
    .set({ status: 'cancelled', answeredAt: link.now })
    .where(and(ofRoster, eq(roleInvite.status, 'pending'), lte(roleInvite.expiresAt, link.now)))
    .run();
  const answered = tx
    .select({ discordUserId: roleInvite.discordUserId, status: roleInvite.status })
    .from(roleInvite)
    .where(and(ofRoster, inArray(roleInvite.status, ['pending', 'declined'])))
    .all();
  const declined = answered.filter((row) => row.status === 'declined');
  const invited = answered.filter((row) => row.status === 'pending');
  const targets = roleInviteTargets({
    roleId: link.roleId,
    members: link.snapshot.members,
    staffRoleIds: link.staffRoleIds,
    inLineup,
    inOtherLineup,
    declined: new Set(declined.map((row) => row.discordUserId)),
    invited: new Set(invited.map((row) => row.discordUserId)),
  });
  const days = league.competition.rulesetJson.registration.invite_days;
  if (targets.invite.length > 0) {
    tx.insert(roleInvite)
      .values(
        targets.invite.map((one) => ({
          seasonId: season.id,
          teamId: link.teamId,
          discordUserId: one.discordUserId,
          displayName: one.displayName,
          createdByPlayerId: link.actorPlayerId,
          createdAt: link.now,
          expiresAt: link.now + days * 86_400_000,
        })),
      )
      // Someone already invited to this roster keeps the invitation they have.
      .onConflictDoNothing()
      .run();
  }
  tx.insert(auditLog)
    .values({
      actorPlayerId: link.actorPlayerId,
      actorKind: 'user',
      action: 'roster.role_invite.create',
      entity: 'team',
      entityId: String(link.teamId),
      afterJson: {
        seasonId: season.id,
        roleId: link.roleId,
        invited: targets.invite.map((one) => one.discordUserId),
        skipped: targets.skipped.map((one) => ({ id: one.discordUserId, reason: one.reason })),
        temporary: 'S3 handover',
      },
      at: link.now,
    })
    .run();
  return { ...targets, seasonId: season.id };
}

/** Cancels a roster's pending invitations, when staff unlink its role. Returns how many. */
export function cancelRoleInvites(tx: Tx, teamId: number, now: number): number {
  return tx
    .update(roleInvite)
    .set({ status: 'cancelled', answeredAt: now })
    .where(and(eq(roleInvite.teamId, teamId), eq(roleInvite.status, 'pending')))
    .returning({ id: roleInvite.id })
    .all().length;
}

/** Discord IDs of a roster's pending invitations in these seasons, as of `now`: they keep the role. */
export function pendingInvitees(
  db: Reader,
  teamId: number,
  seasonIds: readonly number[],
  now: number,
): string[] {
  return db
    .select({ discordUserId: roleInvite.discordUserId })
    .from(roleInvite)
    .where(
      and(
        eq(roleInvite.teamId, teamId),
        inArray(roleInvite.seasonId, [...seasonIds]),
        eq(roleInvite.status, 'pending'),
        gt(roleInvite.expiresAt, now),
      ),
    )
    .all()
    .map((row) => row.discordUserId);
}

export interface PendingRoleInvite {
  id: number;
  teamId: number;
  teamName: string;
  seasonId: number;
  role: 'player' | 'sub';
  expiresAt: number;
}

/** Someone's invitations still open, for `/me` and the DM. */
export function pendingInvitesOf(
  db: Reader,
  discordUserId: string,
  now: number,
): PendingRoleInvite[] {
  return db
    .select({
      id: roleInvite.id,
      teamId: roleInvite.teamId,
      teamName: schema.team.name,
      seasonId: roleInvite.seasonId,
      role: roleInvite.role,
      expiresAt: roleInvite.expiresAt,
    })
    .from(roleInvite)
    .innerJoin(schema.team, eq(roleInvite.teamId, schema.team.id))
    .where(
      and(
        eq(roleInvite.discordUserId, discordUserId),
        eq(roleInvite.status, 'pending'),
        gt(roleInvite.expiresAt, now),
      ),
    )
    .orderBy(roleInvite.id)
    .all();
}

export type RoleInviteAnswerError =
  'not_found' | 'answered' | 'expired' | 'already_on_roster' | 'on_other_team';

export type RoleInviteAnswer =
  | { ok: true; teamId: number; teamName: string; accepted: boolean }
  | { ok: false; error: RoleInviteAnswerError }
  | { ok: false; error: 'roster_full'; max: number };

/**
 * The invited person accepts or declines, from the DM's buttons or `/me`. Accepting makes their
 * player if they have none and puts them in the lineup, checked again now, and cancels their other
 * invitations of the season (one roster per competition). A refused acceptance leaves the
 * invitation open, so the team can make room. Audited in the same transaction.
 */
export function answerRoleInvite(
  db: Db,
  answer: { inviteId: number; discordUserId: string; displayName: string; accept: boolean },
  now: number,
): RoleInviteAnswer {
  return db.transaction((tx): RoleInviteAnswer => {
    const invite = tx
      .select({ row: roleInvite, teamName: schema.team.name })
      .from(roleInvite)
      .innerJoin(schema.team, eq(roleInvite.teamId, schema.team.id))
      .where(eq(roleInvite.id, answer.inviteId))
      .get();
    // Someone else's invitation is as good as none.
    if (!invite || invite.row.discordUserId !== answer.discordUserId)
      return { ok: false, error: 'not_found' };
    const state = roleInviteState(invite.row, now);
    if (state === 'expired') return { ok: false, error: 'expired' };
    if (state !== 'pending') return { ok: false, error: 'answered' };
    const { row } = invite;

    let playerId: number | null;
    if (answer.accept) {
      const season = tx
        .select({ competitionId: schema.season.competitionId })
        .from(schema.season)
        .where(eq(schema.season.id, row.seasonId))
        .get();
      const league = season && findLeague(tx, season.competitionId, row.seasonId);
      if (!league) return { ok: false, error: 'not_found' };
      const rules = league.competition.rulesetJson.registration;
      const joined = ensurePlayer(
        tx,
        {
          orgId: league.org.id,
          discordUserId: answer.discordUserId,
          displayName: answer.displayName,
        },
        now,
      );
      playerId = joined.id;
      const added = addToSeasonLineup(tx, {
        seasonId: row.seasonId,
        teamId: row.teamId,
        playerId: joined.id,
        role: row.role,
        max: rules.starters + rules.subs_max,
        now,
      });
      if (!added.ok) return added;
      tx.update(roleInvite)
        .set({ status: 'cancelled', answeredAt: now })
        .where(
          and(
            eq(roleInvite.discordUserId, answer.discordUserId),
            eq(roleInvite.seasonId, row.seasonId),
            eq(roleInvite.status, 'pending'),
          ),
        )
        .run();
    } else {
      playerId =
        tx
          .select({ id: player.id })
          .from(player)
          .where(eq(player.discordUserId, answer.discordUserId))
          .get()?.id ?? null;
    }
    tx.update(roleInvite)
      .set({ status: answer.accept ? 'accepted' : 'declined', answeredAt: now })
      .where(eq(roleInvite.id, row.id))
      .run();
    tx.insert(auditLog)
      .values({
        actorPlayerId: playerId,
        actorKind: 'user',
        action: answer.accept ? 'roster.role_invite.accept' : 'roster.role_invite.decline',
        entity: 'team',
        entityId: String(row.teamId),
        beforeJson: { inviteId: row.id, status: 'pending' },
        afterJson: {
          inviteId: row.id,
          discordUserId: answer.discordUserId,
          seasonId: row.seasonId,
          role: row.role,
          temporary: 'S3 handover',
        },
        at: now,
      })
      .run();
    return { ok: true, teamId: row.teamId, teamName: invite.teamName, accepted: answer.accept };
  });
}

export interface TeamRoleInvite {
  id: number;
  displayName: string;
  role: 'player' | 'sub';
  state: RoleInviteStatus | 'expired';
  expiresAt: number;
  /** Whether the bot's direct message arrived; null until it is tried. */
  dm: 'sent' | 'failed' | null;
}

/**
 * A roster's invitations in seasons not closed, for its officials and league staff: the open
 * ones first, then the answered, by name. Cancelled ones are left out: they were never answered.
 */
export function teamRoleInvites(db: Reader, teamId: number, now: number): TeamRoleInvite[] {
  const rank = { pending: 0, accepted: 1, declined: 2, expired: 2, cancelled: 3 } as const;
  return db
    .select({
      id: roleInvite.id,
      displayName: roleInvite.displayName,
      role: roleInvite.role,
      status: roleInvite.status,
      expiresAt: roleInvite.expiresAt,
      dm: roleInvite.dmStatus,
    })
    .from(roleInvite)
    .innerJoin(schema.season, eq(roleInvite.seasonId, schema.season.id))
    .where(and(eq(roleInvite.teamId, teamId), ne(schema.season.status, 'closed')))
    .all()
    .map((row) => ({
      id: row.id,
      displayName: row.displayName,
      role: row.role,
      state: roleInviteState(row, now),
      expiresAt: row.expiresAt,
      dm: row.dm,
    }))
    .filter((invite) => invite.state !== 'cancelled')
    .sort((a, b) => rank[a.state] - rank[b.state] || a.displayName.localeCompare(b.displayName));
}

export interface RoleInviteCounts {
  pending: number;
  accepted: number;
  /** Declined or expired: the next sync takes their role. */
  refused: number;
  /** Still open, but the bot's direct message did not arrive. */
  undelivered: number;
}

/** How each roster's invitations stand, for the sync page. */
export function roleInviteCounts(
  db: Reader,
  teamIds: readonly number[],
  now: number,
): Map<number, RoleInviteCounts> {
  const counts = new Map<number, RoleInviteCounts>();
  for (const teamId of teamIds) {
    const invites = teamRoleInvites(db, teamId, now);
    if (invites.length === 0) continue;
    counts.set(teamId, {
      pending: invites.filter((one) => one.state === 'pending').length,
      accepted: invites.filter((one) => one.state === 'accepted').length,
      refused: invites.filter((one) => one.state === 'declined' || one.state === 'expired').length,
      undelivered: invites.filter((one) => one.state === 'pending' && one.dm === 'failed').length,
    });
  }
  return counts;
}

export type RoleInviteChange = 'player' | 'sub' | 'cancel';

export type RoleInviteChangeReply =
  { ok: true } | { ok: false; error: 'not_found' | 'not_allowed' | 'answered' | 'expired' };

/**
 * The roster's officials who manage its players, or its league's staff, make a pending
 * invitation a starter's or a substitute's, or cancel it. Audited in the same transaction.
 */
export function changeRoleInvite(
  db: Db,
  by: { playerId: number; actor: Pick<Actor, 'guildId' | 'memberRoleIds'> | null },
  request: { teamId: number; inviteId: number; change: RoleInviteChange },
  now: number,
): RoleInviteChangeReply {
  const found = db
    .select({ row: roleInvite, competitionId: schema.season.competitionId })
    .from(roleInvite)
    .innerJoin(schema.season, eq(roleInvite.seasonId, schema.season.id))
    .where(and(eq(roleInvite.id, request.inviteId), eq(roleInvite.teamId, request.teamId)))
    .get();
  if (!found) return { ok: false, error: 'not_found' };
  const staff = by.actor ? requireStaff(db, by.actor, { teamId: request.teamId }) : null;
  const allowed =
    managesPlayers(db, by.playerId, request.teamId) ||
    (staff?.ok === true && staff.league.competition.id === found.competitionId);
  if (!allowed) return { ok: false, error: 'not_allowed' };
  const state = roleInviteState(found.row, now);
  if (state === 'expired') return { ok: false, error: 'expired' };
  if (state !== 'pending') return { ok: false, error: 'answered' };
  const after =
    request.change === 'cancel'
      ? { status: 'cancelled' as const, answeredAt: now }
      : { role: request.change };
  db.transaction((tx) => {
    tx.update(roleInvite).set(after).where(eq(roleInvite.id, found.row.id)).run();
    tx.insert(auditLog)
      .values({
        actorPlayerId: by.playerId,
        actorKind: 'user',
        action:
          request.change === 'cancel' ? 'roster.role_invite.cancel' : 'roster.role_invite.role',
        entity: 'team',
        entityId: String(request.teamId),
        beforeJson: { inviteId: found.row.id, role: found.row.role, status: found.row.status },
        afterJson: { inviteId: found.row.id, ...after },
        at: now,
      })
      .run();
  });
  return { ok: true };
}

export interface RoleInviteToSend {
  id: number;
  discordUserId: string;
  teamName: string;
  role: 'player' | 'sub';
  expiresAt: number;
}

/** Open invitations whose direct message has not been tried yet, oldest first. */
export function roleInvitesToSend(db: Reader, now: number): RoleInviteToSend[] {
  return db
    .select({
      id: roleInvite.id,
      discordUserId: roleInvite.discordUserId,
      teamName: schema.team.name,
      role: roleInvite.role,
      expiresAt: roleInvite.expiresAt,
    })
    .from(roleInvite)
    .innerJoin(schema.team, eq(roleInvite.teamId, schema.team.id))
    .where(
      and(
        eq(roleInvite.status, 'pending'),
        gt(roleInvite.expiresAt, now),
        isNull(roleInvite.dmStatus),
      ),
    )
    .orderBy(roleInvite.id)
    .all();
}

/** Records whether an invitation's direct message arrived. */
export function recordRoleInviteDm(db: Db, inviteId: number, status: 'sent' | 'failed'): void {
  db.update(roleInvite).set({ dmStatus: status }).where(eq(roleInvite.id, inviteId)).run();
}
