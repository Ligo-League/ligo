import { schema } from '@ligo/db';
import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { fakeAssetStore, PNG_HEADER_FOR_TESTS, type AssetStore } from '../assets/store.ts';
import { leagueDatabase } from '../testing.ts';
import { pngForTests } from './logo.ts';
import { loadLogos } from './logos.ts';

describe('loadLogos', () => {
  it('reads each logo once and leaves out those that are missing', async () => {
    const reads: string[] = [];
    const store = fakeAssetStore({ 'logos/rck.png': PNG_HEADER_FOR_TESTS });
    const counting: AssetStore = {
      read(key) {
        reads.push(key);
        return store.read(key);
      },
      write: (key, data) => store.write(key, data),
    };
    const logos = await loadLogos(counting, [
      'logos/rck.png',
      null,
      'logos/rck.png',
      'logos/x.png',
    ]);
    expect([...logos.keys()]).toEqual(['logos/rck.png']);
    expect(logos.get('logos/rck.png')).toEqual({ type: 'image/png', data: PNG_HEADER_FOR_TESTS });
    expect(reads).toEqual(['logos/rck.png', 'logos/x.png']);
  });

  it('reads a dark version for a dark image, or the logo on its light tile (M-65)', async () => {
    const db = leagueDatabase();
    const logo = new Uint8Array(pngForTests({ width: 64, height: 64, colorType: 6 }));
    const dark = new Uint8Array(pngForTests({ width: 64, height: 32, colorType: 6 }));
    const store = fakeAssetStore({
      'logos/alp.png': logo,
      'logos/alp-dark.png': dark,
      'logos/bravo.png': logo,
    });
    db.update(schema.team)
      .set({ logoKey: 'logos/alp.png', logoDarkKey: 'logos/alp-dark.png' })
      .where(eq(schema.team.id, 1))
      .run();
    const logos = await loadLogos(store, ['logos/alp.png', 'logos/bravo.png', 'logos/x.png'], db);
    expect(logos.get('logos/alp.png')?.data).toEqual(dark);
    const tiled = logos.get('logos/bravo.png')?.data;
    expect(tiled).toBeDefined();
    expect(tiled).not.toEqual(logo);
    expect(logos.has('logos/x.png')).toBe(false);
    // The light image keeps the logo as it is.
    expect((await loadLogos(store, ['logos/alp.png'])).get('logos/alp.png')?.data).toEqual(logo);
  });
});
