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

  it('reads a dark version for a dark image, or the logo adapted to its background (M-65)', async () => {
    const db = leagueDatabase();
    const white = new Uint8Array(pngForTests({ width: 64, height: 64, colorType: 6, notch: true }));
    const dark = new Uint8Array(pngForTests({ width: 64, height: 32, colorType: 6 }));
    const store = fakeAssetStore({
      'logos/alp.png': white,
      'logos/alp-dark.png': dark,
      'logos/bravo.png': white,
    });
    db.update(schema.team)
      .set({ logoKey: 'logos/alp.png', logoDarkKey: 'logos/alp-dark.png' })
      .where(eq(schema.team.id, 1))
      .run();
    const keys = ['logos/alp.png', 'logos/bravo.png', 'logos/x.png'];
    const onDark = await loadLogos(store, keys, 'dark', db);
    expect(onDark.get('logos/alp.png')?.data).toEqual(dark);
    // White reads on a dark background: nothing is added to it, nor put behind it.
    expect(onDark.get('logos/bravo.png')?.data).toEqual(white);
    expect(onDark.has('logos/x.png')).toBe(false);
    // On a light one it would vanish. The version for dark backgrounds is not used there.
    const onLight = await loadLogos(store, keys);
    expect(onLight.get('logos/alp.png')?.data).not.toEqual(white);
    expect(onLight.get('logos/alp.png')?.data).not.toEqual(dark);
    expect(onLight.get('logos/bravo.png')?.data).toEqual(onLight.get('logos/alp.png')?.data);
  });
});
