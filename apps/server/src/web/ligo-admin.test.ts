import { schema } from '@ligo/db';
import { eq } from 'drizzle-orm';
import { afterEach, describe, expect, it } from 'vitest';
import { setLigoAdmins } from '../services/ligo-admin.ts';
import { requireStaff } from '../services/permissions.ts';
import { leagueDatabase, TEST_GUILD } from '../testing.ts';
import { testSite } from './testing.ts';

// The Ligo admin (M-57): the staff of every league and the owner of every organisation, without
// any Discord role, from the server's configuration only.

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
});
