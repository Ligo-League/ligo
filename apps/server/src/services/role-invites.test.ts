import { discordSettingsSchema, type GuildSnapshot } from '@ligo/core';
import { schema } from '@ligo/db';
import { and, eq, isNull } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { fakeGateway } from '../discord/testing.ts';
import { leagueDatabase, mercatoLineups, TEST_GUILD, TEST_STAFF_ROLE } from '../testing.ts';
import { syncLeague } from './reconciler.ts';
import { ensurePlayer } from './players.ts';
import {
  answerRoleInvite,
  changeRoleInvite,
  pendingInvitesOf,
  roleInviteCounts,
  teamRoleInvites,
} from './role-invites.ts';
import { linkTeamRole, unlinkTeamRole } from './team-roles.ts';

// TEMPORARY, Season 3 only (M-52, maintainer, 1 December 2026): linking a team's hand-made role
// invites its holders to the roster's lineup. They keep the role until they answer; accepting puts
// them in the lineup, declining or letting it expire lets the next sync take the role.

const NOW = 1_800_000_000_000;
const DAY = 86_400_000;
const settings = discordSettingsSchema.parse({ manage: true });
/** P n's Discord ID, as `rosterPlayerForTests` makes it. */
const discordOf = (n: number) => `71000000000000000${String(n)}`.slice(-18);
const ALPHA_ROLE = '800000000000000500';
const CHARLIE_ROLE = '800000000000000502';
const NINA = '730000000000000001';
const NOAH = '730000000000000002';
const STAFFER = '730000000000000003';
const BOT = '730000000000000004';

function setUp() {
  const db = leagueDatabase();
  mercatoLineups(db);
  const row = db.select().from(schema.competition).get();
  if (!row) throw new Error('set up');
  db.update(schema.competition)
    .set({ rulesetJson: { ...row.rulesetJson, discord: settings } })
    .run();
  const gateway = fakeGateway();
  const member = (id: string, displayName: string, roleIds: string[], bot = false) => ({
    id,
    displayName,
    bot,
    roleIds,
  });
  const server: GuildSnapshot = {
    everyoneId: TEST_GUILD,
    roles: [
      { id: TEST_GUILD, name: '@everyone', color: null, mentionable: false },
      { id: TEST_STAFF_ROLE, name: 'Staff', color: null, mentionable: false },
      { id: ALPHA_ROLE, name: '⚔️ Alpha', color: null, mentionable: false },
      { id: CHARLIE_ROLE, name: '🐴 Charlie', color: null, mentionable: false },
    ],
    categories: [],
    channels: [],
    members: [
      member(discordOf(1), 'P1', [ALPHA_ROLE]),
      member(discordOf(9), 'P9', [ALPHA_ROLE]),
      member(NINA, 'Nina', [ALPHA_ROLE, CHARLIE_ROLE]),
      member(NOAH, 'Noah', [ALPHA_ROLE]),
      member(STAFFER, 'Sam', [ALPHA_ROLE, TEST_STAFF_ROLE]),
      member(BOT, 'Some bot', [ALPHA_ROLE], true),
    ],
  };
  gateway.snapshots.set(TEST_GUILD, server);
  const link = (teamId: number, roleId: string, now = NOW) =>
    linkTeamRole(db, gateway, { competitionId: 1, teamId, actorPlayerId: 1, now, roleId });
  const invites = () => db.select().from(schema.roleInvite).orderBy(schema.roleInvite.id).all();
  const inviteOf = (discordUserId: string, teamId = 1) => {
    const found = invites().find(
      (one) => one.discordUserId === discordUserId && one.teamId === teamId,
    );
    if (!found) throw new Error(`no invitation for ${discordUserId}`);
    return found;
  };
  const answer = (discordUserId: string, accept: boolean, now = NOW + 1, teamId = 1) =>
    answerRoleInvite(
      db,
      {
        inviteId: inviteOf(discordUserId, teamId).id,
        discordUserId,
        displayName: discordUserId === NINA ? 'Nina' : 'Noah',
        accept,
      },
      now,
    );
  const removals = async (now: number) => {
    const reply = await syncLeague(db, gateway, 1, { dryRun: true, now, actorPlayerId: null });
    if (!reply.ok) throw new Error(reply.error);
    return reply.operations
      .filter((op) => op.op === 'remove_member_role')
      .map((op) => op.userId)
      .sort();
  };
  const lineupOf = (teamId: number) =>
    db
      .select({ discordUserId: schema.player.discordUserId, role: schema.rosterEntry.role })
      .from(schema.rosterEntry)
      .innerJoin(schema.player, eq(schema.rosterEntry.playerId, schema.player.id))
      .where(and(eq(schema.rosterEntry.teamId, teamId), isNull(schema.rosterEntry.validTo)))
      .all();
  const audits = (action: string) =>
    db.select().from(schema.auditLog).where(eq(schema.auditLog.action, action)).all();
  return { db, gateway, server, link, invites, inviteOf, answer, removals, lineupOf, audits };
}

describe('linking a role invites its holders', () => {
  it('invites the holders, skips the others with a reason, and audits it', async () => {
    const { link, invites, audits } = setUp();
    const reply = await link(1, ALPHA_ROLE);
    expect(reply).toEqual({
      ok: true,
      invites: {
        seasonId: expect.any(Number) as number,
        invite: [
          { discordUserId: NINA, displayName: 'Nina' },
          { discordUserId: NOAH, displayName: 'Noah' },
        ],
        skipped: [
          { discordUserId: discordOf(1), displayName: 'P1', reason: 'in_lineup' },
          { discordUserId: discordOf(9), displayName: 'P9', reason: 'other_lineup' },
          { discordUserId: STAFFER, displayName: 'Sam', reason: 'league_staff' },
          { discordUserId: BOT, displayName: 'Some bot', reason: 'bot' },
        ],
      },
    });
    expect(invites()).toMatchObject([
      {
        teamId: 1,
        discordUserId: NINA,
        role: 'player',
        status: 'pending',
        expiresAt: NOW + 7 * DAY,
      },
      {
        teamId: 1,
        discordUserId: NOAH,
        role: 'player',
        status: 'pending',
        expiresAt: NOW + 7 * DAY,
      },
    ]);
    expect(audits('roster.role_invite.create')).toHaveLength(1);
  });

  it('keeps the role for the invited until they answer; the others lose it', async () => {
    const { link, removals } = setUp();
    await link(1, ALPHA_ROLE);
    // P9 plays for Bravo, Sam is staff, and the bot is nobody's player.
    expect(await removals(NOW)).toEqual([discordOf(9), STAFFER, BOT].sort());
  });

  it('makes no player for someone only invited', async () => {
    const { db, link } = setUp();
    await link(1, ALPHA_ROLE);
    const nina = db.select().from(schema.player).where(eq(schema.player.discordUserId, NINA)).get();
    expect(nina).toBeUndefined();
  });
});

describe('answering an invitation', () => {
  it('accepting puts the player in the lineup and the team’s list, and keeps the role', async () => {
    const { db, link, answer, lineupOf, removals, audits, inviteOf } = setUp();
    await link(1, ALPHA_ROLE);
    expect(answer(NINA, true)).toEqual({
      ok: true,
      teamId: 1,
      teamName: 'Alpha Esport',
      accepted: true,
    });
    expect(lineupOf(1)).toContainEqual({ discordUserId: NINA, role: 'player' });
    const nina = db.select().from(schema.player).where(eq(schema.player.discordUserId, NINA)).get();
    const listed = db
      .select()
      .from(schema.rosterPlayer)
      .where(
        and(eq(schema.rosterPlayer.teamId, 1), eq(schema.rosterPlayer.playerId, nina?.id ?? 0)),
      )
      .get();
    expect(listed).toBeDefined();
    expect(inviteOf(NINA).status).toBe('accepted');
    expect(audits('roster.role_invite.accept')).toMatchObject([{ actorPlayerId: nina?.id }]);
    // Long after the invitation would have expired, the lineup keeps her role.
    expect(await removals(NOW + 30 * DAY)).not.toContain(NINA);
  });

  it('joins as a substitute when the team’s officials said so', async () => {
    const { db, link, answer, lineupOf, inviteOf } = setUp();
    await link(1, ALPHA_ROLE);
    db.update(schema.roleInvite)
      .set({ role: 'sub' })
      .where(eq(schema.roleInvite.id, inviteOf(NINA).id))
      .run();
    answer(NINA, true);
    expect(lineupOf(1)).toContainEqual({ discordUserId: NINA, role: 'sub' });
  });

  it('accepting one team cancels the season’s other invitations', async () => {
    const { link, answer, inviteOf } = setUp();
    await link(1, ALPHA_ROLE);
    await link(3, CHARLIE_ROLE);
    expect(inviteOf(NINA, 3).status).toBe('pending');
    answer(NINA, true);
    expect(inviteOf(NINA, 3).status).toBe('cancelled');
    expect(answer(NINA, true, NOW + 2, 3)).toEqual({ ok: false, error: 'answered' });
  });

  it('declining makes no player, and the next sync takes the role', async () => {
    const { db, link, answer, removals, inviteOf, audits } = setUp();
    await link(1, ALPHA_ROLE);
    expect(answer(NOAH, false)).toEqual({
      ok: true,
      teamId: 1,
      teamName: 'Alpha Esport',
      accepted: false,
    });
    expect(inviteOf(NOAH).status).toBe('declined');
    expect(
      db.select().from(schema.player).where(eq(schema.player.discordUserId, NOAH)).get(),
    ).toBeUndefined();
    expect(audits('roster.role_invite.decline')).toMatchObject([{ actorPlayerId: null }]);
    expect(await removals(NOW + 2)).toContain(NOAH);
  });

  it('an invitation expires: no answer is taken, and the role goes', async () => {
    const { link, answer, removals } = setUp();
    await link(1, ALPHA_ROLE);
    expect(await removals(NOW + 7 * DAY - 1)).not.toContain(NOAH);
    expect(await removals(NOW + 7 * DAY)).toContain(NOAH);
    expect(answer(NOAH, true, NOW + 7 * DAY)).toEqual({ ok: false, error: 'expired' });
  });

  it('nobody answers someone else’s invitation, nor the same one twice', async () => {
    const { db, link, answer, inviteOf } = setUp();
    await link(1, ALPHA_ROLE);
    const stolen = answerRoleInvite(
      db,
      { inviteId: inviteOf(NINA).id, discordUserId: NOAH, displayName: 'Noah', accept: true },
      NOW + 1,
    );
    expect(stolen).toEqual({ ok: false, error: 'not_found' });
    answer(NINA, false);
    expect(answer(NINA, true)).toEqual({ ok: false, error: 'answered' });
  });

  it('a full team refuses the next one and keeps the invitation open', async () => {
    const { link, answer, inviteOf } = setUp();
    await link(1, ALPHA_ROLE);
    // Alpha has 6 of its 7 places (5 starters, 2 substitutes): Nina takes the last.
    expect(answer(NINA, true).ok).toBe(true);
    expect(answer(NOAH, true)).toEqual({ ok: false, error: 'roster_full', max: 7 });
    expect(inviteOf(NOAH).status).toBe('pending');
  });
});

describe('the invitations around them', () => {
  it('lists someone’s open invitations, not answered or expired ones', async () => {
    const { db, link, answer } = setUp();
    await link(1, ALPHA_ROLE);
    await link(3, CHARLIE_ROLE);
    expect(pendingInvitesOf(db, NINA, NOW).map((one) => one.teamName)).toEqual([
      'Alpha Esport',
      'Charlie',
    ]);
    expect(pendingInvitesOf(db, NINA, NOW + 7 * DAY)).toEqual([]);
    answer(NOAH, false);
    expect(pendingInvitesOf(db, NOAH, NOW)).toEqual([]);
  });

  it('unlinking the role cancels the invitations still open', async () => {
    const { db, link, answer, invites, removals } = setUp();
    await link(1, ALPHA_ROLE);
    answer(NINA, true);
    expect(
      await unlinkTeamRole(db, { competitionId: 1, teamId: 1, actorPlayerId: 1, now: NOW + 2 }),
    ).toEqual({ ok: true });
    expect(invites().map((one) => [one.discordUserId, one.status])).toEqual([
      [NINA, 'accepted'],
      [NOAH, 'cancelled'],
    ]);
    // The role is no longer Ligo's: nothing is taken from anyone.
    expect(await removals(NOW + 3)).toEqual([]);
  });
});

describe('the team’s officials and league staff', () => {
  /** Olga owns Alpha's club: she manages its players. */
  function withOwner(db: ReturnType<typeof setUp>['db']) {
    const olga = ensurePlayer(
      db,
      { orgId: 1, discordUserId: '740000000000000001', displayName: 'Olga' },
      0,
    );
    const clubId = db.select().from(schema.team).where(eq(schema.team.id, 1)).get()?.clubId ?? 0;
    db.insert(schema.clubStaff)
      .values({ clubId, playerId: olga.id, role: 'owner', since: 0 })
      .run();
    return olga.id;
  }
  const STAFF = { guildId: TEST_GUILD, memberRoleIds: [TEST_STAFF_ROLE] };

  it('list the roster’s invitations, open ones first', async () => {
    const { db, link, answer } = setUp();
    await link(1, ALPHA_ROLE);
    answer(NINA, true);
    expect(teamRoleInvites(db, 1, NOW + 2).map((one) => [one.displayName, one.state])).toEqual([
      ['Noah', 'pending'],
      ['Nina', 'accepted'],
    ]);
    expect(teamRoleInvites(db, 1, NOW + 7 * DAY).map((one) => one.state)).toEqual([
      'accepted',
      'expired',
    ]);
    expect(roleInviteCounts(db, [1, 2, 3], NOW + 2)).toEqual(
      new Map([[1, { pending: 1, accepted: 1, refused: 0, undelivered: 0 }]]),
    );
  });

  it('make an open invitation a substitute’s, or cancel it, audited', async () => {
    const { db, link, inviteOf, removals, audits } = setUp();
    await link(1, ALPHA_ROLE);
    const owner = withOwner(db);
    const change = (inviteId: number, what: 'player' | 'sub' | 'cancel') =>
      changeRoleInvite(
        db,
        { playerId: owner, actor: null },
        { teamId: 1, inviteId, change: what },
        NOW + 1,
      );
    expect(change(inviteOf(NINA).id, 'sub')).toEqual({ ok: true });
    expect(inviteOf(NINA).role).toBe('sub');
    expect(change(inviteOf(NOAH).id, 'cancel')).toEqual({ ok: true });
    expect(inviteOf(NOAH).status).toBe('cancelled');
    expect(change(inviteOf(NOAH).id, 'player')).toEqual({ ok: false, error: 'answered' });
    expect(await removals(NOW + 2)).toContain(NOAH);
    expect(audits('roster.role_invite.role')).toHaveLength(1);
    expect(audits('roster.role_invite.cancel')).toHaveLength(1);
  });

  it('league staff may too; nobody else, nor through another roster', async () => {
    const { db, link, inviteOf } = setUp();
    await link(1, ALPHA_ROLE);
    const stranger = ensurePlayer(
      db,
      { orgId: 1, discordUserId: '740000000000000002', displayName: 'Xavier' },
      0,
    );
    const id = inviteOf(NINA).id;
    expect(
      changeRoleInvite(
        db,
        { playerId: stranger.id, actor: { ...STAFF, memberRoleIds: [] } },
        { teamId: 1, inviteId: id, change: 'sub' },
        NOW + 1,
      ),
    ).toEqual({ ok: false, error: 'not_allowed' });
    // Alpha's invitation is not found through Bravo's page.
    expect(
      changeRoleInvite(
        db,
        { playerId: stranger.id, actor: STAFF },
        { teamId: 2, inviteId: id, change: 'sub' },
        NOW + 1,
      ),
    ).toEqual({ ok: false, error: 'not_found' });
    expect(
      changeRoleInvite(
        db,
        { playerId: stranger.id, actor: STAFF },
        { teamId: 1, inviteId: id, change: 'sub' },
        NOW + 1,
      ),
    ).toEqual({ ok: true });
  });

  it('change nothing once it has expired', async () => {
    const { db, link, inviteOf } = setUp();
    await link(1, ALPHA_ROLE);
    const owner = withOwner(db);
    expect(
      changeRoleInvite(
        db,
        { playerId: owner, actor: null },
        { teamId: 1, inviteId: inviteOf(NINA).id, change: 'sub' },
        NOW + 7 * DAY,
      ),
    ).toEqual({ ok: false, error: 'expired' });
  });
});
