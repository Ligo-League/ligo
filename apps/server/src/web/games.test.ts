import { schema } from '@ligo/db';
import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { testSite } from './testing.ts';

// One tab per game (design doc section 7; maintainer, 12 December 2026): `/` and each game's home
// list one game's competitions, the header switches between games, and a league's bar names its
// game. With one game only, the site looks as it did.

type Db = ReturnType<typeof testSite>['db'];

/** A Valorant league beside the test database's LFR. */
function addValorantLeague(db: Db) {
  const lfr = db.select().from(schema.competition).get();
  if (!lfr) throw new Error('no competition in the test database');
  db.insert(schema.competition)
    .values({ ...lfr, id: undefined, title: 'valorant', name: 'Ligue Valorant', slug: 'lfv' })
    .run();
}

describe('one game', () => {
  it('shows no tabs and no switcher', async () => {
    const { request } = testSite();
    const page = await (await request('/')).text();
    expect(page).toContain('LFR');
    expect(page).not.toContain('href="/r6"');
    expect(page).not.toContain('href="/valorant"');
  });
});

describe('several games', () => {
  it('opens `/` on the game whose league is running, with a tab for each game', async () => {
    const { db, request } = testSite();
    addValorantLeague(db);
    const page = await (await request('/')).text();
    expect(page).toMatch(/<a\s+href="\/r6"\s+aria-current="page"\s*>Rainbow Six Siege<\/a/);
    expect(page).toContain('href="/valorant"');
    expect(page).toContain('Compétitions · Rainbow Six Siege');
    expect(page).not.toContain('Ligue Valorant');
  });

  it('lists a game’s own competitions on its home, and `/` opens there next time', async () => {
    const { db, request, jar } = testSite();
    addValorantLeague(db);
    const valorant = await (await request('/valorant')).text();
    expect(valorant).toContain('Ligue Valorant');
    expect(valorant).not.toContain('<span class="cn">LFR');
    expect(jar.get('ligo_game')).toBe('valorant');
    const home = await (await request('/')).text();
    expect(home).toContain('Compétitions · Valorant');
    expect(home).toContain('Ligue Valorant');
  });

  it('shows a game with no competition yet as empty', async () => {
    const { db, request } = testSite();
    addValorantLeague(db);
    const page = await request('/rocket-league');
    expect(page.status).toBe(200);
    expect(await page.text()).toContain('Compétitions · Rocket League');
  });

  it('marks a league’s game in the switcher and names it in the league’s bar', async () => {
    const { db, request } = testSite();
    addValorantLeague(db);
    const page = await (await request('/matches/1')).text();
    expect(page).toContain('<span class="ls-game">Rainbow Six Siege</span>');
    expect(page).toMatch(/<a href="\/r6"\s+aria-current="page"/);
  });

  it('groups a club’s rosters game by game', async () => {
    const { db, request } = testSite();
    addValorantLeague(db);
    const alpha = db.select().from(schema.team).where(eq(schema.team.slug, 'alpha-esport')).get();
    if (!alpha) throw new Error('no team Alpha');
    const club = db.select().from(schema.club).where(eq(schema.club.id, alpha.clubId)).get();
    db.insert(schema.team)
      .values({ ...alpha, id: undefined, title: 'valorant', name: 'Alpha Val', slug: 'alpha-val' })
      .run();
    const page = await (await request(`/clubs/${club?.slug ?? ''}`)).text();
    const r6 = page.indexOf('>Rainbow Six Siege</th>');
    const valorant = page.indexOf('>Valorant</th>');
    expect(r6).toBeGreaterThan(-1);
    expect(valorant).toBeGreaterThan(r6);
    expect(page.indexOf('Alpha Val')).toBeGreaterThan(valorant);
  });
});
