import { schema } from '@ligo/db';
import { describe, expect, it } from 'vitest';
import { TEST_GUILD, TEST_STAFF_ROLE } from '../testing.ts';
import { ANA, testSite } from './testing.ts';

// The league server's sync page (phase 4; design doc section 6): a dry run, and a button that
// syncs now. The test league's five rosters each want a team role (M-46), which staff may link
// to a role already on the server instead.

const SYNC = '/admin/mlb-group/lfr/discord/sync';
const where = (response: Response) => response.headers.get('location');
const HAND_MADE = '800000000000000500';
const ROLES = '/admin/mlb-group/lfr/discord/team-roles';
const INVITE = '/admin/mlb-group/lfr/discord/team-roles/invite';

function site(manage: boolean) {
  const browser = testSite();
  const row = browser.db.select().from(schema.competition).get();
  if (!row) throw new Error('set up');
  browser.db
    .update(schema.competition)
    .set({ rulesetJson: { ...row.rulesetJson, discord: { ...row.rulesetJson.discord, manage } } })
    .run();
  browser.gateway.snapshots.set(TEST_GUILD, {
    everyoneId: TEST_GUILD,
    roles: [
      { id: TEST_GUILD, name: '@everyone', color: null, mentionable: false },
      { id: TEST_STAFF_ROLE, name: 'Staff', color: null, mentionable: false },
      { id: HAND_MADE, name: '⚔️ Alpha', color: null, mentionable: false },
    ],
    categories: [],
    channels: [],
    members: [],
  });
  const goneByHand = () =>
    browser.db
      .insert(schema.discordObject)
      .values({
        guildId: TEST_GUILD,
        kind: 'team_role',
        key: 'team:99',
        discordId: '800000000000000555',
        createdByLigo: true,
        createdAt: 1,
      })
      .run();
  const asStaff = async () => {
    browser.setRoles([TEST_STAFF_ROLE], ANA.id);
    await browser.logIn(SYNC);
  };
  return { ...browser, goneByHand, asStaff };
}

describe('the sync page', () => {
  it('is for staff, linked from the competition’s admin page', async () => {
    const { request, logIn, setRoles } = site(true);
    await logIn(SYNC);
    expect((await request(SYNC)).status).toBe(403);
    setRoles([TEST_STAFF_ROLE], ANA.id);
    expect(await (await request('/admin/mlb-group/lfr')).text()).toContain(`href="${SYNC}"`);
    expect(await (await request(SYNC)).text()).toContain('Rôles à créer : 10');
  });

  it('shows what turning management on would do, with no button, and refuses a sync', async () => {
    const { request, post, asStaff, gateway } = site(false);
    await asStaff();
    const page = await (await request(SYNC)).text();
    expect(page).toContain('Ligo ne gère pas encore ce serveur');
    expect(page).toContain('Rôles à créer : 10');
    expect(page).not.toContain('Synchroniser maintenant');
    await post(SYNC, {});
    expect(gateway.changes).toEqual([]);
  });

  it('shows the dry run, and syncs when staff click', async () => {
    const { db, request, post, asStaff, goneByHand, gateway } = site(true);
    goneByHand();
    await asStaff();
    const page = await (await request(SYNC)).text();
    expect(page).toContain('Rôles à créer : 10');
    expect(page).toContain('Objets supprimés à la main, à oublier : 1');
    expect(page).toContain('Synchroniser maintenant');
    // The dry run changed nothing.
    expect(db.select().from(schema.discordObject).all()).toHaveLength(1);
    const done = where(await post(SYNC, {}));
    // Five team roles, five league roles (M-69: Ligue 1, Ligue 2, captains, owners, team staff),
    // match 3's channel in its week's category, and a channel per team in Ligue 1's and Ligue 2's
    // team categories (M-69): 19 objects and a forgotten one.
    expect(done).toBe(`${SYNC}?applied=20&failed=0`);
    expect(db.select().from(schema.discordObject).all()).toHaveLength(19);
    const after = await (await request(done ?? '')).text();
    expect(after).toContain('Synchronisation faite. Changements : 20 ; refusés par Discord : 0.');
    expect(after).toContain('Le serveur est à jour');
    expect(after).toContain('Créé par Ligo : Alpha Esport');
    expect(gateway.changes.map((entry) => entry.change.kind)).toEqual([
      ...Array.from({ length: 10 }, () => 'create_role'),
      ...Array.from({ length: 3 }, () => 'create_category'),
      ...Array.from({ length: 6 }, () => 'create_text_channel'),
    ]);
  });

  it('says when Discord does not answer, and when a sync was refused', async () => {
    const { request, post, asStaff, gateway } = site(true);
    await asStaff();
    gateway.failing = true;
    expect(await (await request(SYNC)).text()).toContain('Discord ne répond pas');
    expect(where(await post(SYNC, {}))).toBe(`${SYNC}?sync_error=discord_unavailable`);
    gateway.failing = false;
    expect(await (await request(`${SYNC}?sync_error=discord_unavailable`)).text()).toContain(
      'Discord ne répond pas',
    );
  });
});

describe('the team roles on the sync page', () => {
  it('lists each roster with its role, and saves every choice with one button', async () => {
    const { db, request, post, asStaff } = site(true);
    await asStaff();
    const page = await (await request(SYNC)).text();
    expect(page).toContain('Alpha Esport (ALP)');
    expect(page).toContain('Pas encore de rôle');
    expect(page).toMatch(new RegExp(`<option value="${HAND_MADE}"\\s*>\\s*⚔️ Alpha`));
    // One form, one button.
    expect(page.match(/Enregistrer les rôles des équipes/g)).toHaveLength(1);
    expect(where(await post(ROLES, { 'role-1': HAND_MADE, 'role-2': '' }))).toBe(
      `${SYNC}?saved=1#roles`,
    );
    expect(db.select().from(schema.discordObject).all()).toMatchObject([
      { key: 'team:1', discordId: HAND_MADE, createdByLigo: false },
    ]);
    const linked = await (await request(`${SYNC}?saved=1`)).text();
    expect(linked).toContain('Équipes changées : 1.');
    expect(linked).toContain('Lié : ⚔️ Alpha');
    expect(where(await post(ROLES, { 'role-1': '' }))).toBe(`${SYNC}?saved=1#roles`);
    expect(db.select().from(schema.discordObject).all()).toEqual([]);
  });

  it('says which rosters were refused, and why', async () => {
    const { request, post, asStaff } = site(true);
    await asStaff();
    expect(where(await post(ROLES, { 'role-1': 'nope', 'role-2': TEST_GUILD }))).toBe(
      `${SYNC}?saved=0&refused=1.unknown_role,2.reserved_role#roles`,
    );
    const page = await (
      await request(`${SYNC}?saved=0&refused=1.unknown_role,2.reserved_role`)
    ).text();
    expect(page).toContain('Alpha Esport : Ce rôle n’existe plus sur le serveur.');
    expect(page).toContain('il ne peut pas être celui d’une équipe');
  });

  it('refuses who is not staff', async () => {
    const { db, post, logIn } = site(true);
    await logIn(SYNC);
    expect((await post(ROLES, { 'role-1': HAND_MADE })).status).toBe(403);
    expect((await post(INVITE, { team: 'all' })).status).toBe(403);
    expect(db.select().from(schema.discordObject).all()).toEqual([]);
  });

  // Roles linked before linking invited anyone (M-52, temporary; maintainer, 2 December 2026).
  it('invites the holders of a role linked earlier, one team or all of them', async () => {
    const { db, request, post, asStaff, gateway } = site(true);
    gateway.snapshots.get(TEST_GUILD)?.members.push({
      id: '730000000000000001',
      displayName: 'Nina',
      bot: false,
      roleIds: [HAND_MADE],
    });
    db.insert(schema.discordObject)
      .values({
        guildId: TEST_GUILD,
        kind: 'team_role',
        key: 'team:1',
        discordId: HAND_MADE,
        createdByLigo: false,
        createdAt: 1,
      })
      .run();
    await asStaff();
    const page = await (await request(SYNC)).text();
    expect(page).toContain(`formaction="${INVITE}"`);
    expect(page).toContain('Inviter les membres de tous les rôles liés');
    expect(where(await post(INVITE, { team: '1' }))).toBe(`${SYNC}?invited=1#roles`);
    expect(db.select().from(schema.roleInvite).all()).toMatchObject([
      { teamId: 1, discordUserId: '730000000000000001', status: 'pending' },
    ]);
    expect(await (await request(`${SYNC}?invited=1`)).text()).toContain(
      'Invitations envoyées : 1.',
    );
    // Nobody is asked twice.
    expect(where(await post(INVITE, { team: 'all' }))).toBe(`${SYNC}?invited=0#roles`);
    // A roster whose role is not a linked one, or anything else, is refused.
    expect(where(await post(INVITE, { team: '2' }))).toBe(`${SYNC}?role_error=not_a_link#roles`);
    expect(where(await post(INVITE, { team: 'x' }))).toBe(`${SYNC}?role_error=not_a_roster#roles`);
  });
});
