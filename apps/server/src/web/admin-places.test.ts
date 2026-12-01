import { schema } from '@ligo/db';
import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { registrationDatabase, TEST_STAFF_ROLE } from '../testing.ts';
import { ANA, testSite } from './testing.ts';

// A season's places page (maintainer, 2 December 2026): LFR's staff (Ana) give Bravo's place in
// Season 3 to a new team, once the season has moved on to its cup.

const SEASON_3 = '/admin/mlb-group/lfr/seasons/1';
const PLACES = `${SEASON_3}/places`;
const where = (response: Response) => response.headers.get('location');

function site(status: 'active' | 'cup' = 'cup') {
  const db = registrationDatabase();
  db.update(schema.season).set({ status }).where(eq(schema.season.id, 1)).run();
  const row = db.select().from(schema.competition).get();
  if (!row) throw new Error('no competition');
  db.update(schema.competition)
    .set({ rulesetJson: { ...row.rulesetJson, slot_team_change: 'after_regular_season' } })
    .run();
  const club = db
    .insert(schema.club)
    .values({
      orgId: 1,
      name: 'Zulu Club',
      slug: 'zulu-club',
      colorsJson: ['#112233'],
      socialsJson: [],
    })
    .returning()
    .get();
  const zulu = db
    .insert(schema.team)
    .values({ orgId: 1, clubId: club.id, title: 'r6', name: 'Zulu', tag: 'ZUL', slug: 'zulu' })
    .returning()
    .get();
  const bravo = db.select().from(schema.slot).where(eq(schema.slot.teamId, 2)).get();
  const browser = testSite({ db });
  const asStaff = async () => {
    browser.setRoles([TEST_STAFF_ROLE], ANA.id);
    await browser.logIn(PLACES);
  };
  return { ...browser, db, zulu, bravoSlot: bravo?.id ?? 0, asStaff };
}

describe('the places page', () => {
  it('is linked from the season page and refused to who is not staff', async () => {
    const { request, logIn, setRoles } = site();
    await logIn(PLACES);
    expect((await request(PLACES)).status).toBe(403);
    setRoles([TEST_STAFF_ROLE], ANA.id);
    expect(await (await request(SEASON_3)).text()).toContain(`href="${PLACES}"`);
    const page = await (await request(PLACES)).text();
    expect(page).toContain('Après la saison régulière');
    expect(page).toContain('Donner une place à une autre équipe');
    expect(page).toContain('Zulu');
  });

  it('gives a place to another team, with a reason', async () => {
    const { post, asStaff, db, zulu, bravoSlot, request } = site();
    await asStaff();
    expect(
      where(await post(PLACES, { slot: String(bravoSlot), team: String(zulu.id), reason: '' })),
    ).toBe(`${PLACES}?error=reason_required`);
    expect(
      where(
        await post(PLACES, {
          slot: String(bravoSlot),
          team: String(zulu.id),
          reason: 'Le titulaire passe à Zulu',
        }),
      ),
    ).toBe(`${PLACES}?done=changed`);
    expect(db.select().from(schema.slot).where(eq(schema.slot.id, bravoSlot)).get()?.teamId).toBe(
      zulu.id,
    );
    expect(await (await request(`${PLACES}?done=changed`)).text()).toContain(
      'L&#39;équipe de la place a changé.',
    );
  });

  it('offers no change during the regular season with this setting', async () => {
    const { request, asStaff, post, zulu, bravoSlot } = site('active');
    await asStaff();
    const page = await (await request(PLACES)).text();
    expect(page).not.toContain('Donner une place à une autre équipe');
    expect(
      where(await post(PLACES, { slot: String(bravoSlot), team: String(zulu.id), reason: 'x' })),
    ).toBe(`${PLACES}?error=not_now`);
  });
});
