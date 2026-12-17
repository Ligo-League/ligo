import { schema } from '@ligo/db';
import { afterEach, describe, expect, it } from 'vitest';
import { setLigoAdmins } from '../services/ligo-admin.ts';
import { operatorIconsOf, operatorKey } from '../services/operator-icons.ts';
import { testSite } from './testing.ts';

// Each game's operator icons on `/admin/ligo/games/:title` (maintainer, 14 December 2026): the
// Ligo admin sends a whole set at once, each file named after its operator.

const ADMIN = { id: '900000000000000001', displayName: 'Admin' };
const STRANGER = { id: '900000000000000003', displayName: 'Stranger' };
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);
// A WebP's first twelve bytes: `RIFF`, the size, `WEBP`.
const WEBP = new Uint8Array([0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x45, 0x42, 0x50]);

afterEach(() => {
  setLigoAdmins([]);
});

function site() {
  setLigoAdmins([ADMIN.id]);
  return testSite({ users: { 'code-admin': ADMIN, 'code-stranger': STRANGER } });
}

describe('an operator’s key', () => {
  it('drops case, accents and signs, so a replay’s name finds its file', () => {
    expect(operatorKey('Jäger')).toBe('jager');
    expect(operatorKey('Nøkk')).toBe('nokk');
    expect(operatorKey('Capitão')).toBe('capitao');
    expect(operatorKey('Ying')).toBe('ying');
    expect(operatorKey('Mute ')).toBe('mute');
  });
});

describe('/admin/ligo/games/:title operator icons', () => {
  it('are for the Ligo admin only', async () => {
    const { request, logIn, postFile } = site();
    await logIn('/me', 'code-stranger');
    const sent = await postFile(
      '/admin/ligo/games/r6/operators',
      {},
      {
        icons: new File([PNG], 'ash.png', { type: 'image/png' }),
      },
    );
    expect(sent.status).toBe(404);
    expect((await request('/admin/ligo/games/r6')).status).toBe(404);
  });

  it('keeps a whole set at once, by file name, and says which files it left out', async () => {
    const { db, request, logIn, postFile } = site();
    await logIn('/me', 'code-admin');
    const sent = await postFile(
      '/admin/ligo/games/r6/operators',
      {},
      {
        icons: [
          new File([PNG], 'Ash.png', { type: 'image/png' }),
          new File([WEBP], 'Jäger.webp', { type: 'image/webp' }),
          new File(['<svg/>'], 'mute.svg', { type: 'image/svg+xml' }),
        ],
      },
    );
    expect(sent.headers.get('location')).toBe('/admin/ligo/games/r6?done=icons&saved=2&skipped=1');
    const icons = operatorIconsOf(db, 'r6');
    expect(icons.map((icon) => icon.key)).toEqual(['ash', 'jager']);
    const page = await (await request(sent.headers.get('location') ?? '')).text();
    expect(page).toContain('Icônes enregistrées : 2.');
    expect(page).toContain('Fichiers non gardés : 1.');
    expect(page).toContain(`src="${icons[0]?.url ?? ''}"`);

    // Served by its content's name; nothing else of the store is.
    const icon = await request(icons[0]?.url ?? '');
    expect(icon.status).toBe(200);
    expect(icon.headers.get('content-type')).toBe('image/png');
    expect(new Uint8Array(await icon.arrayBuffer())).toEqual(PNG);
    expect((await request(`/static/operators/r6/${'0'.repeat(64)}.png`)).status).toBe(404);

    // A file sent again replaces its operator's icon.
    const again = await postFile(
      '/admin/ligo/games/r6/operators',
      {},
      {
        icons: new File([WEBP], 'ash.webp', { type: 'image/webp' }),
      },
    );
    expect(again.headers.get('location')).toBe('/admin/ligo/games/r6?done=icons&saved=1&skipped=0');
    expect(operatorIconsOf(db, 'r6').find((i) => i.key === 'ash')?.url).toMatch(/\.webp$/);
    const audit = db.select().from(schema.auditLog).all();
    expect(audit.filter((row) => row.action === 'operator_icon.upload')).toHaveLength(2);
  });

  it('calls them agents on Valorant’s page, where they are sent the same way', async () => {
    const { db, request, logIn, postFile } = site();
    await logIn('/me', 'code-admin');
    const page = await (await request('/admin/ligo/games/valorant')).text();
    expect(page).toContain('Icônes des agents');
    expect(page).not.toContain('Icônes des opérateurs');
    const sent = await postFile(
      '/admin/ligo/games/valorant/operators',
      {},
      { icons: new File([PNG], 'KAY-O.png', { type: 'image/png' }) },
    );
    expect(sent.headers.get('location')).toBe(
      '/admin/ligo/games/valorant?done=icons&saved=1&skipped=0',
    );
    expect(operatorIconsOf(db, 'valorant').map((icon) => icon.key)).toEqual(['kayo']);
    expect(operatorIconsOf(db, 'r6')).toEqual([]);
  });

  it('removes an icon', async () => {
    const { db, logIn, post, postFile } = site();
    await logIn('/me', 'code-admin');
    await postFile(
      '/admin/ligo/games/r6/operators',
      {},
      {
        icons: new File([PNG], 'ash.png', { type: 'image/png' }),
      },
    );
    const removed = await post('/admin/ligo/games/r6/operators/ash/remove', {});
    expect(removed.headers.get('location')).toBe('/admin/ligo/games/r6?done=icon_removed');
    expect(operatorIconsOf(db, 'r6')).toEqual([]);
    const again = await post('/admin/ligo/games/r6/operators/ash/remove', {});
    expect(again.headers.get('location')).toBe('/admin/ligo/games/r6?error=icon_not_found');
  });

  it('keeps the large pictures of the MVP scenes apart from the icons', async () => {
    const { db, request, logIn, postFile, post } = site();
    await logIn('/me', 'code-admin');
    const page = '/admin/ligo/games/r6';
    const files = { icons: [new File([PNG], 'Jäger.png'), new File([PNG], 'ash.png')] };
    const sent = await postFile(`${page}/operator-art`, {}, files);
    expect(sent.headers.get('location')).toBe(`${page}?done=art&saved=2&skipped=0`);
    expect(operatorIconsOf(db, 'r6')).toEqual([]);
    const art = operatorIconsOf(db, 'r6', 'art');
    expect(art.map((picture) => picture.key)).toEqual(['ash', 'jager']);
    expect((await request(art[0]?.url ?? '')).status).toBe(200);
    // Not served as an icon: each address is its own table's.
    expect((await request((art[0]?.url ?? '').replace('operator-art', 'operators'))).status).toBe(
      404,
    );
    const removed = await post(`${page}/operator-art/ash/remove`, {});
    expect(removed.headers.get('location')).toBe(`${page}?done=art_removed`);
    expect(operatorIconsOf(db, 'r6', 'art').map((picture) => picture.key)).toEqual(['jager']);
  });
});
