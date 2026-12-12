import { schema } from '@ligo/db';
import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { promotionDatabase, TEST_STAFF_ROLE } from '../testing.ts';
import { ANA, testSite } from './testing.ts';

// A season's "Saison suivante" page (O-38, O-43): LFR's staff (Ana) skip the barrages with a
// reason, create the next season, then give a team its place.

const SEASON = '/admin/mlb-group/lfr/seasons/1';
const NEXT = `${SEASON}/next`;
const where = (response: Response) => response.headers.get('location');

function site(options: { unplayed?: number } = {}) {
  const db = promotionDatabase(options);
  const browser = testSite({ db });
  const asStaff = async () => {
    browser.setRoles([TEST_STAFF_ROLE], ANA.id);
    await browser.logIn(NEXT);
  };
  const created = () => db.select().from(schema.season).where(eq(schema.season.id, 2)).get();
  return { ...browser, db, asStaff, created };
}
const FORM = { name: 'Saison 4', starts_on: '2027-01-11', ends_on: '2027-03-21' };

describe('the next season’s page', () => {
  it('is linked from the season page and refused to who is not staff', async () => {
    const { request, logIn, setRoles } = site();
    await logIn(NEXT);
    expect((await request(NEXT)).status).toBe(403);
    setRoles([TEST_STAFF_ROLE], ANA.id);
    expect(await (await request(SEASON)).text()).toContain(`href="${NEXT}"`);
    const page = await (await request(NEXT)).text();
    expect(page).toContain('Saison suivante : Saison 3');
    expect(page).toContain('Barrage à jouer');
    expect(page).toContain('Ne pas jouer les barrages');
    expect(page).toContain('Créer la saison suivante');
  });

  it('skips the barrages with a reason, then creates the next season', async () => {
    const { post, request, asStaff, created } = site();
    await asStaff();
    expect(where(await post(`${NEXT}/barrages`, { barrages: 'skipped', reason: '' }))).toBe(
      `${NEXT}?error=reason_required`,
    );
    expect(
      where(await post(`${NEXT}/barrages`, { barrages: 'skipped', reason: 'Coupe en cours' })),
    ).toBe(`${NEXT}?done=barrages`);
    expect(await (await request(NEXT)).text()).toContain(
      'Pas de barrage cette saison (Coupe en cours)',
    );
    expect(where(await post(`${NEXT}/create`, FORM))).toBe(`${NEXT}?done=created`);
    expect(created()).toMatchObject({ name: 'Saison 4', status: 'registration' });
    const page = await (await request(`${NEXT}?done=created`)).text();
    expect(page).toContain('Saison suivante créée');
    expect(page).toContain('Déplacer ou libérer une place');
    expect(page).not.toContain('Ne pas jouer les barrages');
  });

  it('shows the form again with what is wrong, unplayed matches included', async () => {
    const { post, asStaff, created } = site({ unplayed: 1 });
    await asStaff();
    const unconfirmed = await post(`${NEXT}/create`, FORM);
    expect(unconfirmed.status).toBe(400);
    expect(await unconfirmed.text()).toContain('Matchs de la saison régulière non joués : 1.');
    const taken = await post(`${NEXT}/create`, { ...FORM, name: 'Saison 3', confirmed: 'yes' });
    expect(taken.status).toBe(400);
    expect(created()).toBeUndefined();
    expect(where(await post(`${NEXT}/create`, { ...FORM, confirmed: 'yes' }))).toBe(
      `${NEXT}?done=created`,
    );
  });

  it('gives a place to a team without one, and frees another', async () => {
    const { db, post, asStaff } = site();
    await asStaff();
    await post(`${NEXT}/create`, FORM);
    const teamId = (tag: string) =>
      db.select().from(schema.team).where(eq(schema.team.tag, tag)).get()?.id ?? 0;
    const ligue1 =
      db.select().from(schema.division).where(eq(schema.division.seasonId, 2)).get()?.id ?? 0;
    expect(
      where(
        await post(`${NEXT}/places/add`, {
          team: String(teamId('A4')),
          division: String(ligue1),
          reason: 'A4 a gagné le barrage',
        }),
      ),
    ).toBe(`${NEXT}?done=places`);
    const placeOf = (tag: string) =>
      db
        .select()
        .from(schema.reservedPlace)
        .where(eq(schema.reservedPlace.teamId, teamId(tag)))
        .get();
    expect(placeOf('A4')).toMatchObject({ divisionId: ligue1, outcome: 'staff' });
    expect(
      where(
        await post(`${NEXT}/places/change`, {
          place: String(placeOf('B5')?.id),
          division: 'release',
          reason: 'Ne revient pas',
        }),
      ),
    ).toBe(`${NEXT}?done=places`);
    expect(placeOf('B5')).toMatchObject({ status: 'released', releasedReason: 'Ne revient pas' });
  });
});
