import { schema } from '@ligo/db';
import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { gameProfileOf } from '../services/game-profile.ts';
import { ANA, testSite } from './testing.ts';

// `/me`'s game accounts (design doc section 12): one form per game a competition plays on the
// instance, each with its own account fields, R6's Ubisoft name and profileID, Valorant's Riot ID.

/** A Valorant league beside the test database's LFR, as an organisation's owner creates one. */
function addValorantLeague(db: ReturnType<typeof testSite>['db']) {
  const lfr = db.select().from(schema.competition).get();
  if (!lfr) throw new Error('no competition in the test database');
  db.insert(schema.competition)
    .values({ ...lfr, id: undefined, title: 'valorant', name: 'LFV', slug: 'lfv' })
    .run();
}

const anaId = (db: ReturnType<typeof testSite>['db']) => {
  const row = db.select().from(schema.player).where(eq(schema.player.discordUserId, ANA.id)).get();
  if (!row) throw new Error('Ana never logged in');
  return row.id;
};

describe('/me: game accounts', () => {
  it('asks only for the games some competition plays', async () => {
    const site = testSite();
    await site.logIn('/me');
    let page = await (await site.request('/me')).text();
    expect(page).toContain('Compte Rainbow Six Siege');
    expect(page).not.toContain('Compte Valorant');

    addValorantLeague(site.db);
    page = await (await site.request('/me')).text();
    expect(page).toContain('Compte Rainbow Six Siege');
    expect(page).toContain('Compte Valorant');
    expect(page).toContain('name="title" value="valorant"');
    expect(page).toContain('Riot ID');
  });

  it('saves a Riot ID and a Valorant rank, apart from the R6 account', async () => {
    const site = testSite();
    addValorantLeague(site.db);
    await site.logIn('/me');
    const reply = await site.post('/me/game-profile', {
      title: 'valorant',
      name: 'Ana#EUW',
      rank: 'immortal',
    });
    expect(reply.status).toBe(303);
    expect(reply.headers.get('location')).toBe('/me?saved=1#game');
    const id = anaId(site.db);
    expect(gameProfileOf(site.db, id, 'valorant')).toMatchObject({
      name: 'Ana#EUW',
      accountId: 'ana#euw',
      rank: 'immortal',
    });
    expect(gameProfileOf(site.db, id, 'r6')).toBeNull();
    const page = await (await site.request('/me')).text();
    expect(page).toContain('value="Ana#EUW"');
    expect(page).toContain('Immortel');
  });

  it('refuses a malformed Riot ID in its own form, keeping what was typed', async () => {
    const site = testSite();
    addValorantLeague(site.db);
    await site.logIn('/me');
    const reply = await site.post('/me/game-profile', {
      title: 'valorant',
      name: 'Ana',
      rank: 'gold',
    });
    expect(reply.status).toBe(400);
    const page = await reply.text();
    expect(page).toContain('Le Riot ID s’écrit nom#tag');
    expect(page).toContain('id="valorant-name"');
    expect(page).toContain('value="Ana"');
  });

  it('does not know a game that is not one of Ligo’s', async () => {
    const site = testSite();
    await site.logIn('/me');
    const reply = await site.post('/me/game-profile', { title: 'chess', name: 'Ana', rank: '' });
    expect(reply.status).toBe(404);
  });
});
