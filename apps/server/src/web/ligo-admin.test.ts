import { schema } from '@ligo/db';
import { eq } from 'drizzle-orm';
import { afterEach, describe, expect, it } from 'vitest';
import { setLigoAdmins } from '../services/ligo-admin.ts';
import { matchRolesOf, officialRoleOf, requireStaff } from '../services/permissions.ts';
import { ensurePlayer } from '../services/players.ts';
import { kairosRoster, leagueDatabase, TEST_GUILD } from '../testing.ts';
import { testSite } from './testing.ts';

// The Ligo admin (M-57): the staff of every league, the owner of every organisation and an owner
// of every team's settings, without any Discord role, from the server's configuration only.

const ADMIN = { id: '900000000000000001', displayName: 'Admin' };
const STRANGER = { id: '900000000000000003', displayName: 'Stranger' };

afterEach(() => {
  setLigoAdmins([]);
});

function site() {
  const browser = testSite({ users: { 'code-admin': ADMIN, 'code-stranger': STRANGER } });
  const club = browser.db
    .select({ slug: schema.club.slug })
    .from(schema.team)
    .innerJoin(schema.club, eq(schema.team.clubId, schema.club.id))
    .where(eq(schema.team.slug, 'bravo'))
    .get()?.slug;
  return { ...browser, club: club ?? '' };
}

describe('the Ligo admin', () => {
  it('is every league’s staff for the bot and the services, without the staff role', () => {
    const db = leagueDatabase();
    const actor = { guildId: TEST_GUILD, user: ADMIN, memberRoleIds: [] };
    expect(requireStaff(db, actor).ok).toBe(false);
    setLigoAdmins([ADMIN.id]);
    expect(requireStaff(db, actor)).toMatchObject({ ok: true, divisionOnly: false });
    // A server linked to no league is still none.
    expect(requireStaff(db, { ...actor, guildId: '999999999999999999' })).toEqual({
      ok: false,
      error: 'not_linked',
    });
  });

  it('opens the staff page, the admin panel and any club, where a stranger is refused', async () => {
    const { request, logIn, jar, club } = site();
    setLigoAdmins([ADMIN.id]);
    await logIn('/staff', 'code-admin');
    expect((await request('/staff')).status).toBe(200);
    const admin = await (await request('/admin')).text();
    expect(admin).toContain('href="/admin/mlb-group"');
    expect((await request('/admin/mlb-group')).status).toBe(200);
    expect((await request('/admin/mlb-group/lfr')).status).toBe(200);
    expect((await request(`/clubs/${club}/manage`)).status).toBe(200);
    jar.clear();
    await logIn('/staff', 'code-stranger');
    expect((await request('/staff')).status).toBe(403);
    expect((await request('/admin/mlb-group')).status).toBe(403);
    expect((await request(`/clubs/${club}/manage`)).status).toBe(403);
  });

  it('has no rights once the server no longer names them', async () => {
    const { request, logIn } = site();
    await logIn('/staff', 'code-admin');
    expect((await request('/staff')).status).toBe(403);
    expect((await request('/admin/mlb-group')).status).toBe(403);
  });

  it('acts as an owner of every team for its settings, never in its matches', () => {
    const db = leagueDatabase();
    const admin = ensurePlayer(db, { orgId: 1, discordUserId: ADMIN.id, displayName: 'A' }, 1).id;
    const seasonId = db.select().from(schema.season).get()?.id ?? 0;
    expect(officialRoleOf(db, admin, 2)).toBeNull();
    setLigoAdmins([ADMIN.id]);
    expect(officialRoleOf(db, admin, 2)).toBe('owner');
    // Not a side of any match (maintainer, 6 December 2026): staff powers cover matches.
    expect(matchRolesOf(db, admin, seasonId)).toEqual([]);
  });

  it('opens and changes a team in no competition, as its owner would', async () => {
    const { request, logIn, post, db } = site();
    await kairosRoster(db);
    await logIn('/teams/kairos/manage', 'code-admin');
    expect((await request('/teams/kairos/manage')).status).toBe(403);
    setLigoAdmins([ADMIN.id]);
    expect(await (await request('/teams/kairos')).text()).toContain('href="/teams/kairos/manage"');
    const players = await (await request('/teams/kairos/manage/players')).text();
    expect(players).toContain('Créer un lien d’invitation');
    const saved = await post('/teams/kairos/manage/identity', {
      name: 'Kairos',
      tag: 'KRS',
      color_1: '#ff0000',
      color_2: '#000000',
    });
    expect(saved.headers.get('location')).toBe('/teams/kairos/manage?done=identity');
    const audit = db.select().from(schema.auditLog).all().at(-1);
    const adminId = db
      .select({ id: schema.player.id })
      .from(schema.player)
      .where(eq(schema.player.discordUserId, ADMIN.id))
      .get()?.id;
    expect(audit).toMatchObject({ actorPlayerId: adminId });
  });

  it('shows the mode on every page, and lists the admin’s changes for them alone', async () => {
    const { request, logIn, post, db, jar } = site();
    await kairosRoster(db);
    setLigoAdmins([ADMIN.id]);
    await logIn('/', 'code-admin');
    expect(await (await request('/help')).text()).toMatch(
      /class="topnav-a ligo-admin" href="\/admin\/ligo"\s*>Admin Ligo</,
    );
    expect(await (await request('/admin/ligo')).text()).toContain('Aucun changement de ta part');
    await post('/teams/kairos/manage/identity', {
      name: 'Kairos Black',
      tag: 'KRS',
      color_1: '#ff0000',
      color_2: '#000000',
    });
    const last = db.select().from(schema.auditLog).all().at(-1);
    const log = await (await request('/admin/ligo')).text();
    expect(log).toContain(`<strong>${last?.action ?? '?'}</strong>`);
    expect(log).toContain('Kairos Black');
    // Anyone else: no mark, and no such page.
    jar.clear();
    await logIn('/', 'code-stranger');
    expect(await (await request('/help')).text()).not.toContain('ligo-admin');
    expect((await request('/admin/ligo')).status).toBe(404);
  });
});
