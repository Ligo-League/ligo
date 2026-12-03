import { discordSettingsSchema, stageConfigSchema, type GuildSnapshot } from '@ligo/core';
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
import { inviteLinkedRoleHolders, linkTeamRole, unlinkTeamRole } from './team-roles.ts';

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

  // An owner who does not play holds the role as an official (maintainer, 3 December 2026).
  it('invites none of the team’s officials, who keep the role without playing', async () => {
    const { db, server, link, invites, removals } = setUp();
    const OLGA = '730000000000000005';
    const COLIN = '730000000000000006';
    server.members.push(
      { id: OLGA, displayName: 'Olga', bot: false, roleIds: [ALPHA_ROLE] },
      { id: COLIN, displayName: 'Colin', bot: false, roleIds: [ALPHA_ROLE] },
    );
    const olga = ensurePlayer(db, { orgId: 1, discordUserId: OLGA, displayName: 'Olga' }, 0).id;
    const colin = ensurePlayer(db, { orgId: 1, discordUserId: COLIN, displayName: 'Colin' }, 0).id;
    const clubId = db.select().from(schema.team).where(eq(schema.team.id, 1)).get()?.clubId ?? 0;
    db.insert(schema.clubStaff).values({ clubId, playerId: olga, role: 'owner', since: 0 }).run();
    db.insert(schema.teamStaff)
      .values({ teamId: 1, playerId: colin, role: 'coach', since: 0 })
      .run();
    const reply = await link(1, ALPHA_ROLE);
    expect(reply.ok && reply.invites?.skipped).toEqual(
      expect.arrayContaining([
        { discordUserId: OLGA, displayName: 'Olga', reason: 'official' },
        { discordUserId: COLIN, displayName: 'Colin', reason: 'official' },
      ]),
    );
    expect(invites().map((one) => one.discordUserId)).toEqual([NINA, NOAH]);
    expect(await removals(NOW)).not.toContain(OLGA);
    expect(await removals(NOW)).not.toContain(COLIN);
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

// Roles linked before linking invited anyone (LFR's, restored on 1 December 2026): staff invite
// their holders from the sync page (maintainer, 2 December 2026).
describe('inviting the holders of roles already linked', () => {
  /** Links a role as the restore did, with no invitation. */
  const linkedEarlier = (db: ReturnType<typeof setUp>['db'], teamId: number, roleId: string) =>
    db
      .insert(schema.discordObject)
      .values({
        guildId: TEST_GUILD,
        kind: 'team_role',
        key: `team:${String(teamId)}`,
        discordId: roleId,
        createdByLigo: false,
        createdAt: 1,
      })
      .run();

  it('invites the holders of every linked role, audited, and asks nobody twice', async () => {
    const { db, gateway, invites, answer, audits } = setUp();
    linkedEarlier(db, 1, ALPHA_ROLE);
    const all = (now: number) =>
      inviteLinkedRoleHolders(db, gateway, {
        competitionId: 1,
        actorPlayerId: 1,
        now,
        teamId: null,
      });
    const first = await all(NOW);
    expect(first).toMatchObject({
      ok: true,
      invites: [
        {
          teamId: 1,
          invites: {
            invite: [
              { discordUserId: NINA, displayName: 'Nina' },
              { discordUserId: NOAH, displayName: 'Noah' },
            ],
          },
        },
      ],
    });
    expect(audits('roster.role_invite.create')).toHaveLength(1);

    // Again: those with an open invitation keep it, and no other one is made.
    await all(NOW + 1);
    expect(invites()).toHaveLength(2);

    // Noah says no, and Nina lets hers expire: only Nina is asked again.
    expect(answer(NOAH, false, NOW + 2)).toMatchObject({ ok: true });
    const later = await all(NOW + 8 * DAY);
    expect(later).toMatchObject({
      ok: true,
      invites: [{ teamId: 1, invites: { invite: [{ discordUserId: NINA }] } }],
    });
    if (!later.ok) throw new Error(later.error);
    expect(later.invites[0]?.invites.skipped).toContainEqual({
      discordUserId: NOAH,
      displayName: 'Noah',
      reason: 'declined',
    });
    expect(invites().filter((one) => one.status === 'pending')).toHaveLength(1);
  });

  it('for one team only, when staff say which; a role Ligo made has nobody to invite', async () => {
    const { db, gateway, invites } = setUp();
    linkedEarlier(db, 1, ALPHA_ROLE);
    linkedEarlier(db, 3, CHARLIE_ROLE);
    const one = (teamId: number) =>
      inviteLinkedRoleHolders(db, gateway, {
        competitionId: 1,
        actorPlayerId: 1,
        now: NOW,
        teamId,
      });
    expect(await one(3)).toMatchObject({
      ok: true,
      invites: [{ teamId: 3, invites: { invite: [{ discordUserId: NINA }] } }],
    });
    expect(invites().map((row) => row.teamId)).toEqual([3]);
    // Bravo's role is Ligo's own: its holders are the people Ligo already knows.
    db.insert(schema.discordObject)
      .values({
        guildId: TEST_GUILD,
        kind: 'team_role',
        key: 'team:2',
        discordId: '800000000000000501',
        createdByLigo: true,
        createdAt: 1,
      })
      .run();
    expect(await one(2)).toEqual({ ok: false, error: 'not_a_link' });
    expect(
      await inviteLinkedRoleHolders(db, gateway, {
        competitionId: 99,
        actorPlayerId: 1,
        now: NOW,
        teamId: null,
      }),
    ).toEqual({ ok: false, error: 'not_linked' });
  });

  it('reaches a team invited to the cup, whose players join the season’s lineup', async () => {
    const { db, server, link, lineupOf, removals } = setUp();
    const teamId = db
      .insert(schema.team)
      .values({ orgId: 1, clubId: 1, title: 'r6', name: 'Zulu', tag: 'ZUL', slug: 'zulu' })
      .returning()
      .get().id;
    const stageId = db
      .insert(schema.stage)
      .values({
        seasonId: 1,
        divisionId: null,
        ord: 9,
        kind: 'single_elim',
        configJson: stageConfigSchema.parse({}),
      })
      .returning()
      .get().id;
    db.insert(schema.stageEntry).values({ stageId, seed: 1, teamId }).run();
    const ZULU_ROLE = '800000000000000509';
    server.roles.push({ id: ZULU_ROLE, name: 'Zulu', color: null, mentionable: false });
    server.members.push({
      id: '730000000000000009',
      displayName: 'Zoé',
      bot: false,
      roleIds: [ZULU_ROLE],
    });

    expect(await link(teamId, ZULU_ROLE)).toMatchObject({
      ok: true,
      invites: { seasonId: 1, invite: [{ discordUserId: '730000000000000009' }] },
    });
    // Until she answers she keeps the role, as a league team's invited do.
    expect(await removals(NOW)).not.toContain('730000000000000009');
    expect(
      answerRoleInvite(
        db,
        {
          inviteId:
            db.select().from(schema.roleInvite).where(eq(schema.roleInvite.teamId, teamId)).get()
              ?.id ?? 0,
          discordUserId: '730000000000000009',
          displayName: 'Zoé',
          accept: true,
        },
        NOW + 1,
      ),
    ).toMatchObject({ ok: true, accepted: true });
    expect(lineupOf(teamId)).toEqual([{ discordUserId: '730000000000000009', role: 'player' }]);
    expect(await removals(NOW + 2)).not.toContain('730000000000000009');
  });
});
