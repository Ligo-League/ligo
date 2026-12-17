import { schema } from '@ligo/db';
import { openTestDatabase } from '@ligo/db/testing';
import { describe, expect, it } from 'vitest';
import { fakeEvidenceStore } from '../assets/evidence-store.ts';
import { loadMapPhotos } from './map-photos.ts';

// The maps' pictures on the social images: the Ligo admin's, else those the server ships.

const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 1, 2, 3]);
const WEBP = new TextEncoder().encode('RIFF0000WEBP');

function setUp(extension: string, data: Uint8Array) {
  const db = openTestDatabase();
  const store = fakeEvidenceStore();
  const pictureKey = `maps/r6/${'a'.repeat(64)}.${extension}`;
  db.insert(schema.gameMap)
    .values({ title: 'r6', key: 'bank', name: 'Bank', pictureKey, createdAt: 0 })
    .onConflictDoUpdate({ target: [schema.gameMap.title, schema.gameMap.key], set: { pictureKey } })
    .run();
  return { db, store, ready: store.put(pictureKey, data) };
}

describe('loadMapPhotos', () => {
  it('reads the picture uploaded, and the one shipped for a map without any', async () => {
    const { db, store, ready } = setUp('jpg', JPEG);
    await ready;
    const photos = await loadMapPhotos(db, store, 'r6', ['Bank', 'Kafe Dostoyevsky', 'Bank']);
    expect([...photos.keys()]).toEqual(['Bank', 'Kafe Dostoyevsky']);
    expect(photos.get('Bank')).toEqual({ type: 'image/jpeg', data: JPEG });
    expect(photos.get('Kafe Dostoyevsky')?.type).toBe('image/jpeg');
  });

  it('leaves out a map nobody has a picture of, and another game’s', async () => {
    const { db, store } = setUp('jpg', JPEG);
    expect(await loadMapPhotos(db, store, 'r6', ['Carte inconnue', '…'])).toEqual(new Map());
    expect(await loadMapPhotos(db, store, 'valorant', ['Bank'])).toEqual(new Map());
  });

  it('falls back on the shipped picture for a WebP, which cannot be drawn, or a lost file', async () => {
    const { db, store, ready } = setUp('webp', WEBP);
    const missing = await loadMapPhotos(db, store, 'r6', ['Bank']);
    await ready;
    const webp = await loadMapPhotos(db, store, 'r6', ['Bank']);
    expect(webp.get('Bank')?.data.length).toBeGreaterThan(1000);
    expect(missing.get('Bank')?.type).toBe('image/jpeg');
  });
});
