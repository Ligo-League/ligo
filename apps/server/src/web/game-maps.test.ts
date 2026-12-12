import { readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { schema } from '@ligo/db';
import { R6_MAPS } from '@ligo/titles';
import { eq } from 'drizzle-orm';
import { afterEach, describe, expect, it } from 'vitest';
import { gameMapsOf, mapKey } from '../services/game-maps.ts';
import { setLigoAdmins } from '../services/ligo-admin.ts';
import { testSite } from './testing.ts';

// Each game's maps on `/admin/ligo/games/:title` (maintainer, 12 December 2026): the Ligo admin
// names them and uploads their pictures; the match page shows an uploaded picture before the
// static one the server ships.

const ADMIN = { id: '900000000000000001', displayName: 'Admin' };
const STRANGER = { id: '900000000000000003', displayName: 'Stranger' };
const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4]);

afterEach(() => {
  setLigoAdmins([]);
});

function site() {
  setLigoAdmins([ADMIN.id]);
  return testSite({ users: { 'code-admin': ADMIN, 'code-stranger': STRANGER } });
}

describe('/admin/ligo/games/:title', () => {
  it('does not exist for anyone but the Ligo admin', async () => {
    const { request, logIn, post } = site();
    await logIn('/me', 'code-stranger');
    expect((await request('/admin/ligo/games/r6')).status).toBe(404);
    expect((await post('/admin/ligo/games/valorant/maps', { name: 'Ascent' })).status).toBe(404);
  });

  it('lists a game’s maps, from the Ligo admin page, and adds one', async () => {
    const { db, request, logIn, post } = site();
    await logIn('/me', 'code-admin');
    const admin = await (await request('/admin/ligo')).text();
    expect(admin).toContain('href="/admin/ligo/games/valorant"');
    let r6 = await (await request('/admin/ligo/games/r6')).text();
    expect(r6).toContain('Ajouter ces 27 cartes');
    const known = await post('/admin/ligo/games/r6/maps/known', {});
    expect(known.headers.get('location')).toBe('/admin/ligo/games/r6?done=known');
    r6 = await (await request('/admin/ligo/games/r6')).text();
    expect(r6).toContain('value="Kafe Dostoyevsky"');
    expect(r6).not.toContain('Ajouter ces');
    expect((await request('/admin/ligo/games/chess')).status).toBe(404);
    expect((await request('/admin/ligo/games/rocket_league')).status).toBe(404);

    const added = await post('/admin/ligo/games/valorant/maps', { name: 'Ascent' });
    expect(added.headers.get('location')).toBe('/admin/ligo/games/valorant?done=add');
    expect(gameMapsOf(db, 'valorant').map((map) => map.name)).toEqual(['Ascent']);
    const again = await post('/admin/ligo/games/valorant/maps', { name: 'ascent' });
    expect(again.headers.get('location')).toBe('/admin/ligo/games/valorant?error=taken');
    const page = await (await request('/admin/ligo/games/valorant?error=taken')).text();
    expect(page).toContain('Ce jeu a déjà une carte de ce nom.');
  });

  it('serves an uploaded picture, which the match page shows instead of the static one', async () => {
    const { db, request, logIn, post, postFile } = site();
    await logIn('/me', 'code-admin');
    await post('/admin/ligo/games/r6/maps/known', {});
    const villa = gameMapsOf(db, 'r6').find((map) => map.key === 'villa');
    if (!villa) throw new Error('Villa missing');
    const sent = await postFile(
      `/admin/ligo/games/r6/maps/${String(villa.id)}/picture`,
      {},
      { picture: new File([JPEG], 'villa.jpg', { type: 'image/jpeg' }) },
    );
    expect(sent.headers.get('location')).toBe('/admin/ligo/games/r6?done=picture');
    const key = gameMapsOf(db, 'r6').find((map) => map.id === villa.id)?.pictureKey ?? '';
    expect(key).toMatch(/^maps\/r6\/[0-9a-f]{64}\.jpg$/);

    const picture = await request(`/static/${key}`);
    expect(picture.status).toBe(200);
    expect(picture.headers.get('content-type')).toBe('image/jpeg');
    expect(picture.headers.get('cache-control')).toContain('immutable');
    expect(new Uint8Array(await picture.arrayBuffer())).toEqual(JPEG);
    expect((await request(`/static/maps/r6/${'0'.repeat(64)}.jpg`)).status).toBe(404);

    db.update(schema.game).set({ map: 'Villa' }).where(eq(schema.game.matchId, 1)).run();
    const match = await (await request('/matches/1')).text();
    expect(match).toContain(`src="/static/${key}"`);
    expect(match).not.toContain('src="/static/maps/villa.jpg"');
  });

  it('refuses a file that is no picture', async () => {
    const { db, logIn, post, postFile } = site();
    await logIn('/me', 'code-admin');
    await post('/admin/ligo/games/r6/maps/known', {});
    const [bank] = gameMapsOf(db, 'r6');
    if (!bank) throw new Error('R6 maps missing');
    const sent = await postFile(
      `/admin/ligo/games/r6/maps/${String(bank.id)}/picture`,
      {},
      { picture: new File(['not a picture'], 'bank.jpg', { type: 'image/jpeg' }) },
    );
    expect(sent.headers.get('location')).toBe('/admin/ligo/games/r6?error=invalid_picture');
  });
});

describe('the R6 maps the server has a picture of', () => {
  it('each have their picture in static/maps, and no picture is left without its map', () => {
    const folder = fileURLToPath(new URL('./static/maps', import.meta.url));
    const files = readdirSync(folder).sort();
    expect(R6_MAPS.map((name) => `${mapKey(name)}.jpg`).sort()).toEqual(files);
  });
});
