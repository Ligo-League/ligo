import { listLeagueMatches, schema } from '@ligo/db';
import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { cupMatchDatabase, TEST_STAFF_ROLE } from '../testing.ts';
import { ANA, testSite } from './testing.ts';

// The images page in `manual` mode (design doc section 11; look phase, 2 December 2026): the
// season's social images, each in the frame chosen, with its caption and buttons to download,
// copy and share.

const IMAGES = '/admin/mlb-group/lfr/images';
const pngSize = (bytes: Uint8Array) => {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  return [view.getUint32(16), view.getUint32(20)];
};

function site(db?: ReturnType<typeof cupMatchDatabase>['db']) {
  const browser = testSite(db ? { db } : {});
  const asStaff = async () => {
    browser.setRoles([TEST_STAFF_ROLE], ANA.id);
    await browser.logIn(IMAGES);
  };
  return { ...browser, asStaff };
}

/** One player of match 1's side A, with stats. */
function addStats(db: ReturnType<typeof testSite>['db']): void {
  const game = db.select().from(schema.game).where(eq(schema.game.matchId, 1)).get();
  const [found] = listLeagueMatches(db, { matchId: 1 });
  if (!game || !found) throw new Error('Match 1 has no game');
  const player = db
    .insert(schema.player)
    .values({ orgId: 1, slug: 'bob', displayName: 'Bob', createdAt: 0 })
    .returning()
    .get();
  const lineup = db
    .insert(schema.lineup)
    .values({ matchId: 1, side: 'a', teamId: found.a.teamId })
    .returning()
    .get();
  db.insert(schema.lineupMember)
    .values({ lineupId: lineup.id, playerId: player.id, role: 'starter' })
    .run();
  for (const metric of ['kills', 'deaths', 'assists']) {
    db.insert(schema.stat)
      .values({
        gameId: game.id,
        playerId: player.id,
        metric,
        value: 5,
        source: 'manual',
        verified: true,
      })
      .run();
  }
}

describe('the images page', () => {
  it('is for staff, linked from the competition’s admin page', async () => {
    const { request, logIn, setRoles } = site();
    await logIn(IMAGES);
    expect((await request(IMAGES)).status).toBe(403);
    setRoles([TEST_STAFF_ROLE], ANA.id);
    expect(await (await request('/admin/mlb-group/lfr')).text()).toContain(`href="${IMAGES}"`);
  });

  it('lists the results and the tables with their captions, in the frame chosen', async () => {
    const { request, asStaff } = site();
    await asStaff();
    const page = await (await request(`${IMAGES}?frame=portrait`)).text();
    // Match 1: Alpha Esport 7–4 Bravo, Ligue 1 week 1.
    expect(page).toContain('Alpha Esport 7–4 Bravo · Ligue 1, semaine 1 #LFR');
    expect(page).toContain('Classement de Ligue 1, LFR Saison 3 #LFR');
    expect(page).toContain(`src="${IMAGES}/result/1/portrait.png?look=light"`);
    expect(page).toContain('<span aria-current="true">Portrait</span>');
    expect(page).toContain('src="/static/share.js"');
  });

  it('shows the results with the score alone, or with the players’ stats when asked', async () => {
    const { request, asStaff, db } = site();
    await asStaff();
    const alone = await (await request(`${IMAGES}?frame=landscape`)).text();
    expect(alone).toContain('<span aria-current="true">Score seul</span>');
    expect(alone).toContain(`src="${IMAGES}/result/1/landscape.png?look=light"`);
    // The other choice keeps the frame, and the frames keep the choice.
    expect(alone).toContain(`href="${IMAGES}?frame=landscape&amp;stats=1&amp;look=light"`);
    const withStats = await (await request(`${IMAGES}?frame=landscape&stats=1`)).text();
    expect(withStats).toContain('<span aria-current="true">Avec les stats</span>');
    expect(withStats).toContain(`src="${IMAGES}/result/1/landscape.png?look=light&amp;stats=1"`);
    expect(withStats).toContain(`href="${IMAGES}?frame=square&amp;stats=1&amp;look=light"`);
    expect(withStats).toContain(`src="${IMAGES}/standings/0/landscape.png?look=light"`);

    const image = async (query: string) =>
      new Uint8Array(await (await request(`${IMAGES}/result/1/square.png${query}`)).arrayBuffer());
    const before = await image('');
    expect(await image('?stats=1')).toEqual(before);
    addStats(db);
    expect(await image('')).toEqual(before);
    expect(await image('?stats=1')).not.toEqual(before);
  });

  it('mentions the teams’ accounts after their names, on the network chosen', async () => {
    const { request, asStaff, db } = site();
    await asStaff();
    // Match 1: Alpha Esport 7–4 Bravo. A team's account is its club's while it gives none.
    const [found] = listLeagueMatches(db, { matchId: 1 });
    const alpha = db
      .select()
      .from(schema.team)
      .where(eq(schema.team.id, found?.a.teamId ?? 0))
      .get();
    db.update(schema.club)
      .set({ socialsJson: [{ label: 'x.com', url: 'https://x.com/AlphaGG' }] })
      .where(eq(schema.club.id, alpha?.clubId ?? 0))
      .run();
    const page = async (query: string) => (await request(`${IMAGES}${query}`)).text();
    // X by default, with the teams whose account is not known.
    const onX = await page('');
    expect(onX).toContain('Alpha Esport (@AlphaGG) 7–4 Bravo · Ligue 1, semaine 1 #LFR');
    expect(onX).toContain('<span aria-current="true">X (Twitter)</span>');
    const unknown = /Compte X \(Twitter\) inconnu :[\s\S]*?<\/p>/.exec(onX)?.[0] ?? '';
    expect(unknown).toContain('Bravo');
    expect(unknown).not.toContain('Alpha');
    expect(unknown).toContain('href="/teams/bravo/manage#handle_x"');
    // A team's own account comes before its club's.
    db.update(schema.team)
      .set({ socialsJson: [{ label: 'x.com', url: 'https://x.com/AlphaR6' }] })
      .where(eq(schema.team.id, alpha?.id ?? 0))
      .run();
    expect(await page('')).toContain('Alpha Esport (@AlphaR6) 7–4 Bravo');

    expect(await page('?network=instagram')).toContain('Alpha Esport 7–4 Bravo');
    expect(onX).toContain(`href="${IMAGES}?frame=square&amp;network=instagram&amp;look=light"`);
    const none = await page('?network=none');
    expect(none).toContain('Alpha Esport 7–4 Bravo');
    expect(none).not.toContain('inconnu :');
  });

  it('shows the cup’s bracket and rounds, for a season that has one', async () => {
    const without = site();
    await without.asStaff();
    expect(await (await without.request(IMAGES)).text()).not.toContain('/images/bracket/');
    expect((await without.request(`${IMAGES}/bracket/1/square.png`)).status).toBe(404);

    const { request, asStaff } = site(cupMatchDatabase().db);
    expect((await request(`${IMAGES}/bracket/1/square.png`)).status).toBe(404);
    await asStaff();
    const page = await (await request(`${IMAGES}?frame=landscape`)).text();
    expect(page).toContain(`src="${IMAGES}/bracket/1/landscape.png?look=light"`);
    expect(page).toContain('Coupe, Saison 3 · Demi-finales et suite #LFR');
    const image = await request(`${IMAGES}/round/2/portrait.png`);
    expect(image.headers.get('content-type')).toBe('image/png');
    expect(pngSize(new Uint8Array(await image.arrayBuffer()))).toEqual([1080, 1350]);
    expect((await request(`${IMAGES}/bracket/9/square.png`)).status).toBe(404);
  });

  it('draws each image in its frame, and nothing for another competition’s match', async () => {
    const { request, asStaff, db } = site();
    await asStaff();
    const result = await request(`${IMAGES}/result/1/landscape.png`);
    expect(result.headers.get('content-type')).toBe('image/png');
    expect(pngSize(new Uint8Array(await result.arrayBuffer()))).toEqual([1600, 900]);
    const table = await request(`${IMAGES}/standings/0/portrait.png`);
    expect(pngSize(new Uint8Array(await table.arrayBuffer()))).toEqual([1080, 1350]);
    expect((await request(`${IMAGES}/result/999/square.png`)).status).toBe(404);
    expect((await request(`${IMAGES}/result/1/story.png`)).status).toBe(404);
    // A match of the season scheduled with a time shows among the matches programmed.
    db.update(schema.match)
      .set({ scheduledAt: 1_900_000_000_000 })
      .where(eq(schema.match.id, 3))
      .run();
    expect(await (await request(IMAGES)).text()).toContain('Bravo contre Charlie');
  });

  it('draws light or dark images, the league’s setting by default (M-65)', async () => {
    const { request, asStaff, db } = site();
    await asStaff();
    const bytes = async (path: string) => new Uint8Array(await (await request(path)).arrayBuffer());
    const light = await bytes(`${IMAGES}/standings/0/square.png?look=light`);
    const dark = await bytes(`${IMAGES}/standings/0/square.png?look=dark`);
    expect(pngSize(dark)).toEqual([1080, 1080]);
    expect(dark).not.toEqual(light);
    expect(await bytes(`${IMAGES}/result/1/square.png?look=dark`)).not.toEqual(
      await bytes(`${IMAGES}/result/1/square.png?look=light`),
    );
    // The page offers the switch, and its images carry the look shown.
    let page = await (await request(IMAGES)).text();
    expect(page).toMatch(/<span aria-current="true">Clair<\/span>/);
    expect(page).toContain('/standings/0/square.png?look=light');
    page = await (await request(`${IMAGES}?look=dark`)).text();
    expect(page).toContain('/standings/0/square.png?look=dark');
    // With the league's bot posting dark pictures, the page starts there.
    db.update(schema.competition)
      .set({ themeJson: { look: 'dark' } })
      .run();
    page = await (await request(IMAGES)).text();
    expect(page).toMatch(/<span aria-current="true">Sombre<\/span>/);
    expect(await bytes(`${IMAGES}/standings/0/square.png`)).toEqual(dark);
  });
});
