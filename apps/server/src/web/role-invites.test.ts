import { schema } from '@ligo/db';
import { and, eq, isNull } from 'drizzle-orm';
import { describe, expect, it, vi } from 'vitest';
import type { Actor } from '../services/permissions.ts';
import { ensurePlayer } from '../services/players.ts';
import { linkTeamRole } from '../services/team-roles.ts';
import { setTeamOwner } from '../services/team-staff.ts';
import { leagueDatabase, TEST_GUILD, TEST_STAFF_ROLE } from '../testing.ts';
import { ANA, TEST_NOW, testSite } from './testing.ts';

// TEMPORARY, Season 3 only (M-52, maintainer, 1 December 2026): Alpha's hand-made role is linked,
// and Nina and Noah, who hold it, are invited to its lineup. They answer on `/me`; Ana, who owns
// Alpha's club, makes an invitation a substitute's or cancels it on the team's page.

const HAND_MADE = '800000000000000500';
const LEA = { id: '222222222222222222', displayName: 'Léa Staff' };
const NINA = { id: '730000000000000001', displayName: 'Nina' };
const NOAH = { id: '730000000000000002', displayName: 'Noah' };
const MAX = { id: '730000000000000005', displayName: 'Max' };
const ZOE = { id: '730000000000000006', displayName: 'Zoé' };
const BRAVO_ROLE = '800000000000000501';
const STAFF: Actor = { guildId: TEST_GUILD, user: LEA, memberRoleIds: [TEST_STAFF_ROLE] };
const MANAGE = '/teams/alpha-esport/manage';
const where = (response: Response) => response.headers.get('location');

async function site() {
  const db = leagueDatabase();
  setTeamOwner(db, STAFF, { teamId: 1, member: ANA }, 100);
  const browser = testSite({ db, users: { 'code-nina': NINA, 'code-noah': NOAH } });
  const holder = (who: { id: string; displayName: string }) => ({
    ...who,
    bot: false,
    roleIds: [HAND_MADE],
  });
  browser.gateway.snapshots.set(TEST_GUILD, {
    everyoneId: TEST_GUILD,
    roles: [
      { id: TEST_GUILD, name: '@everyone', color: null, mentionable: false },
      { id: TEST_STAFF_ROLE, name: 'Staff', color: null, mentionable: false },
      { id: HAND_MADE, name: '⚔️ Alpha', color: null, mentionable: false },
    ],
    categories: [],
    channels: [],
    members: [holder(NINA), holder(NOAH)],
  });
  const lea = ensurePlayer(
    db,
    { orgId: 1, discordUserId: LEA.id, displayName: LEA.displayName },
    0,
  );
  const linked = await linkTeamRole(db, browser.gateway, {
    competitionId: 1,
    teamId: 1,
    actorPlayerId: lea.id,
    now: TEST_NOW,
    roleId: HAND_MADE,
  });
  if (!linked.ok) throw new Error(linked.error);
  const inviteOf = (discordUserId: string) => {
    const found = db
      .select()
      .from(schema.roleInvite)
      .where(eq(schema.roleInvite.discordUserId, discordUserId))
      .get();
    if (!found) throw new Error('no invitation');
    return found;
  };
  const inLineup = (discordUserId: string) =>
    db
      .select({ role: schema.rosterEntry.role })
      .from(schema.rosterEntry)
      .innerJoin(schema.player, eq(schema.rosterEntry.playerId, schema.player.id))
      .where(
        and(
          eq(schema.player.discordUserId, discordUserId),
          eq(schema.rosterEntry.teamId, 1),
          isNull(schema.rosterEntry.validTo),
        ),
      )
      .get();
  return { ...browser, inviteOf, inLineup };
}

describe('answering on /me', () => {
  it('shows the invitation, and accepting puts the player in the lineup', async () => {
    const { request, post, logIn, inviteOf, inLineup } = await site();
    await logIn('/me', 'code-nina');
    const page = await (await request('/me')).text();
    expect(page).toContain('Alpha Esport t&#39;invite comme titulaire');
    const id = String(inviteOf(NINA.id).id);
    expect(page).toContain(`action="/me/role-invites/${id}/accept"`);
    const accepted = await post(`/me/role-invites/${id}/accept`, {});
    expect(where(accepted)).toBe('/me?invite=accepted');
    expect(inLineup(NINA.id)).toEqual({ role: 'player' });
    const after = await (await request('/me?invite=accepted')).text();
    expect(after).toContain('Renseigne ton compte Ubisoft');
    expect(after).not.toContain(`/me/role-invites/${id}/accept`);
  });

  it('declining adds nobody; answering again, or someone else’s, is refused', async () => {
    const { post, logIn, inviteOf, inLineup } = await site();
    await logIn('/me', 'code-noah');
    const noah = String(inviteOf(NOAH.id).id);
    const nina = String(inviteOf(NINA.id).id);
    expect(where(await post(`/me/role-invites/${noah}/decline`, {}))).toBe('/me?invite=declined');
    expect(inLineup(NOAH.id)).toBeUndefined();
    expect(where(await post(`/me/role-invites/${noah}/accept`, {}))).toBe(
      '/me?error=invite_answered#invites',
    );
    expect(where(await post(`/me/role-invites/${nina}/accept`, {}))).toBe(
      '/me?error=invite_not_found#invites',
    );
    expect(inviteOf(NINA.id).status).toBe('pending');
  });

  it('refuses a post without the session’s token', async () => {
    const { post, logIn, inviteOf } = await site();
    await logIn('/me', 'code-nina');
    const id = String(inviteOf(NINA.id).id);
    const response = await post(`/me/role-invites/${id}/accept`, { _csrf: 'forged' });
    expect(response.status).toBe(403);
    expect(inviteOf(NINA.id).status).toBe('pending');
  });
});

describe('the team’s page', () => {
  it('lists the invitations for the owner, who makes one a substitute’s or cancels it', async () => {
    const { request, post, logIn, inviteOf } = await site();
    await logIn(MANAGE);
    const page = await (await request(MANAGE)).text();
    expect(page).toContain('Invitations par le rôle Discord');
    const nina = inviteOf(NINA.id).id;
    const noah = inviteOf(NOAH.id).id;
    expect(page).toContain(`action="${MANAGE}/role-invites/${String(nina)}"`);
    expect(where(await post(`${MANAGE}/role-invites/${String(nina)}`, { change: 'sub' }))).toBe(
      `${MANAGE}?done=role_invite_changed#role-invites`,
    );
    expect(inviteOf(NINA.id).role).toBe('sub');
    expect(where(await post(`${MANAGE}/role-invites/${String(noah)}`, { change: 'cancel' }))).toBe(
      `${MANAGE}?done=role_invite_cancelled#role-invites`,
    );
    expect(inviteOf(NOAH.id).status).toBe('cancelled');
    expect(where(await post(`${MANAGE}/role-invites/${String(noah)}`, { change: 'sub' }))).toBe(
      `${MANAGE}?error=invite_answered#role-invites`,
    );
    expect(where(await post(`${MANAGE}/role-invites/${String(nina)}`, { change: 'x' }))).toBe(
      `${MANAGE}?error=invalid_role#role-invites`,
    );
  });

  it('shows and changes nothing for a player of the team', async () => {
    const { request, post, logIn, inviteOf } = await site();
    await logIn(MANAGE, 'code-nina');
    const id = String(inviteOf(NINA.id).id);
    expect((await request(MANAGE)).status).toBe(403);
    expect(where(await post(`${MANAGE}/role-invites/${id}`, { change: 'sub' }))).toBe(
      `${MANAGE}?error=not_allowed#role-invites`,
    );
    expect(inviteOf(NINA.id).role).toBe('player');
  });
});

describe('the sync page', () => {
  it('warns staff before they link a role, and counts each roster’s invitations', async () => {
    const { request, post, logIn, setRoles, inviteOf } = await site();
    await logIn('/me', 'code-nina');
    await post(`/me/role-invites/${String(inviteOf(NINA.id).id)}/accept`, {});
    setRoles([TEST_STAFF_ROLE], ANA.id);
    await logIn('/admin/mlb-group/lfr/discord/sync');
    const page = await (await request('/admin/mlb-group/lfr/discord/sync')).text();
    expect(page).toContain('ajoutez d&#39;abord les responsables de chaque équipe');
    expect(page).toContain('1 en attente · 1 acceptées · 0 refusées ou expirées');
  });

  it('linking a role sends its holders the bot’s message, and says whose did not arrive', async () => {
    const { db, gateway, request, post, logIn, setRoles } = await site();
    // Alpha's invitations were sent before; Bravo's role is held by Max, and by Zoé, whose DMs
    // are closed.
    db.update(schema.roleInvite).set({ dmStatus: 'sent' }).run();
    const server = gateway.snapshots.get(TEST_GUILD);
    if (!server) throw new Error('set up');
    server.roles.push({ id: BRAVO_ROLE, name: '🛡️ Bravo', color: null, mentionable: false });
    for (const who of [MAX, ZOE])
      server.members.push({ ...who, bot: false, roleIds: [BRAVO_ROLE] });
    gateway.closedDms.add(ZOE.id);
    setRoles([TEST_STAFF_ROLE], ANA.id);
    await logIn('/admin/mlb-group/lfr/discord/sync');
    const saved = await post('/admin/mlb-group/lfr/discord/team-roles', { 'role-2': BRAVO_ROLE });
    expect(where(saved)).toBe('/admin/mlb-group/lfr/discord/sync?saved=1#roles');
    await vi.waitFor(
      () => {
        expect(
          db
            .select()
            .from(schema.roleInvite)
            .all()
            .map((one) => one.dmStatus),
        ).not.toContain(null);
      },
      { timeout: 3_000 },
    );
    expect(gateway.direct.map((dm) => dm.userId)).toEqual([MAX.id]);
    const page = await (await request('/admin/mlb-group/lfr/discord/sync')).text();
    expect(page).toContain('1 message(s) privé(s) non remis');
    const manage = await (await request('/teams/bravo/manage')).text();
    expect(manage).toMatch(/Zoé[\s\S]*message privé non remis/);
  });
});
