import { schema } from '@ligo/db';
import { describe, expect, it } from 'vitest';
import { TEST_STAFF_ROLE } from '../testing.ts';
import { ANA, testSite } from './testing.ts';

// The page where league staff type a season played before Ligo (maintainer, 15 December 2026),
// and what the team's page then shows. Alpha is team 1, Bravo team 2; Ana is league staff.

const PAGE = '/admin/mlb-group/lfr/past-results';
const ALPHA = { 'division-1': 'Ligue 1', 'rank-1': '2', 'cup-1': 'semi' };
const NEW = { was: '', season: 'Saison 2', ...ALPHA, 'division-2': '', 'rank-2': '', 'cup-2': '' };

function site() {
  const browser = testSite({});
  const read = async (path: string) => (await browser.request(path)).text();
  const words = async (path: string) =>
    (await read(path)).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
  const asStaff = async () => {
    browser.setRoles([TEST_STAFF_ROLE], ANA.id);
    await browser.logIn(PAGE);
  };
  const kept = () => browser.db.select().from(schema.pastResult).all();
  return { ...browser, read, words, asStaff, kept };
}

describe('the past results page', () => {
  it('is for staff, linked from the competition’s admin page', async () => {
    const { request, logIn, post, setRoles, read, kept } = site();
    expect((await request(PAGE)).headers.get('location')).toContain('/auth/login');
    await logIn(PAGE);
    expect((await request(PAGE)).status).toBe(403);
    expect((await post(PAGE, NEW)).status).toBe(403);
    expect(kept()).toEqual([]);
    setRoles([TEST_STAFF_ROLE], ANA.id);
    expect(await read('/admin/mlb-group/lfr')).toContain(`href="${PAGE}"`);
    expect((await request('/admin/mlb-group/nope/past-results')).status).toBe(404);
  });

  it('refuses a form without its token', async () => {
    const { asStaff, post, kept } = site();
    await asStaff();
    expect((await post(PAGE, { ...NEW, _csrf: 'wrong' })).status).toBeGreaterThanOrEqual(400);
    expect(kept()).toEqual([]);
  });

  it('saves a season, which the team’s page shows as typed by the league', async () => {
    const { asStaff, post, words, read, kept } = site();
    await asStaff();
    const saved = await post(PAGE, NEW);
    expect(saved.headers.get('location')).toBe(`${PAGE}?season=Saison+2&done=saved`);
    expect(kept()).toHaveLength(1);
    const form = await read(`${PAGE}?season=Saison+2&done=saved`);
    expect(form).toContain('Résultats enregistrés.');
    expect(form).toContain('name="was" value="Saison 2"');
    expect(form).toMatch(/<option value="semi" selected>/);
    const team = await words('/teams/alpha-esport');
    expect(team).toMatch(
      /LFR · Saison 2 Résultat saisi par la ligue .* Division Ligue 1 Classement 2 Coupe Demi-finales /,
    );
    expect(team).not.toContain('Toujours dans l’équipe');
    expect(await words('/teams/bravo')).not.toContain('Saisons passées');
  });

  it('keeps what was typed when it refuses a line', async () => {
    const { asStaff, post } = site();
    await asStaff();
    const refused = await post(PAGE, { ...NEW, season: 'Saison <2>', 'rank-1': '2e' });
    expect(refused.status).toBe(400);
    const page = await refused.text();
    expect(page).toContain('Alpha Esport : le classement est un nombre');
    expect(page).toContain('value="Saison &lt;2&gt;"');
    expect(page).toContain('value="Ligue 1"');
  });
});
