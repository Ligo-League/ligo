import { schema } from '@ligo/db';
import { fakeObjectStore } from '@ligo/storage';
import { eq, like } from 'drizzle-orm';
import { afterEach, describe, expect, it } from 'vitest';
import { leagueDatabase } from '../testing.ts';
import { addKnownMaps, gameMapsOf, setGameMapRetired } from './game-maps.ts';
import { setLigoAdmins } from './ligo-admin.ts';
import {
  MAP_VIDEO_MAX_BYTES,
  mapVideoFile,
  mapVideoFiles,
  removeMapVideo,
  signMapVideo,
  storeMapVideo,
} from './map-videos.ts';
import { ensurePlayer } from './players.ts';

// Each map's cinematic for the stream (maintainer, 15 December 2026): sent by the Ligo admin
// straight to the storage, checked there, then played by the casters' Cinématiques scene.

const ADMIN = '700000000000000099';
const MP4 = new Uint8Array([0, 0, 0, 32, 0x66, 0x74, 0x79, 0x70, 0x69, 0x73, 0x6f, 0x6d, 1, 2]);
const WEBM = new Uint8Array([0x1a, 0x45, 0xdf, 0xa3, 0, 0, 0, 0, 0, 0, 0, 0, 1, 2]);

afterEach(() => {
  setLigoAdmins([]);
});

function setup() {
  const db = leagueDatabase();
  setLigoAdmins([ADMIN]);
  const player = (discordUserId: string) =>
    ensurePlayer(db, { orgId: 1, discordUserId, displayName: 'X' }, 1).id;
  const admin = player(ADMIN);
  const other = player('700000000000000001');
  addKnownMaps(db, admin, 'r6', 1);
  const store = fakeObjectStore();
  const mapId = (name: string) => {
    const found = gameMapsOf(db, 'r6').find((map) => map.name === name);
    if (!found) throw new Error(`${name} missing`);
    return found.id;
  };
  /** Signs, sends and stores a video, as the page does. */
  const send = async (name: string, data = MP4, file = 'clip.mp4') => {
    const map = { title: 'r6', mapId: mapId(name) } as const;
    const signed = await signMapVideo(db, store, admin, { ...map, name: file, size: data.length });
    if (!signed.ok) throw new Error(signed.error);
    await store.put(signed.key, data, signed.headers['content-type'] ?? '');
    const reply = await storeMapVideo(db, store, admin, { ...map, key: signed.key }, 5);
    return { key: signed.key, reply };
  };
  return { db, store, admin, other, mapId, send };
}

describe('sending a map’s video', () => {
  it('signs a link for exactly one file, to a key of its own', async () => {
    const { db, store, admin, mapId } = setup();
    const signed = await signMapVideo(db, store, admin, {
      title: 'r6',
      mapId: mapId('Villa'),
      name: 'Villa Modern.MP4',
      size: 17_454_682,
    });
    expect(signed).toMatchObject({ ok: true, headers: { 'content-type': 'video/mp4' } });
    expect(store.signed).toHaveLength(1);
    expect(store.signed[0]).toMatchObject({ size: 17_454_682, contentType: 'video/mp4' });
    expect(store.signed[0]?.key).toMatch(
      new RegExp(`^clips/r6/${String(mapId('Villa'))}-[0-9a-f]{32}\\.mp4$`),
    );
  });

  it('refuses anyone but the admin, another kind of file, a size out of bounds, an unknown map', async () => {
    const { db, store, admin, other, mapId } = setup();
    const ask = async (
      actor: number,
      change: Partial<{ title: 'r6' | 'valorant'; mapId: number; name: string; size: number }>,
    ) => {
      const reply = await signMapVideo(db, store, actor, {
        title: 'r6',
        mapId: mapId('Villa'),
        name: 'villa.mp4',
        size: 100,
        ...change,
      });
      return reply.ok ? 'ok' : reply.error;
    };
    expect(await ask(other, {})).toBe('not_allowed');
    expect(await ask(admin, { name: 'villa.mov' })).toBe('invalid_video');
    expect(await ask(admin, { size: 0 })).toBe('invalid_video');
    expect(await ask(admin, { size: Number.NaN })).toBe('invalid_video');
    expect(await ask(admin, { size: MAP_VIDEO_MAX_BYTES + 1 })).toBe('video_too_big');
    expect(await ask(admin, { mapId: 999_999 })).toBe('not_found');
    expect(await ask(admin, { title: 'valorant' })).toBe('not_found');
    expect(store.signed).toHaveLength(0);
  });

  it('keeps an MP4 or a WebM, audited, and deletes the one it replaces', async () => {
    const { db, store, send, admin, mapId } = setup();
    const first = await send('Villa');
    expect(first.reply).toEqual({ ok: true });
    expect(gameMapsOf(db, 'r6').find((map) => map.name === 'Villa')?.hasVideo).toBe(true);
    const second = await send('Villa', WEBM, 'clip.webm');
    expect(second.reply).toEqual({ ok: true });
    expect([...store.objects.keys()]).toEqual([second.key]);
    // The same answer twice, as a page sent again, deletes nothing.
    expect(
      await storeMapVideo(
        db,
        store,
        admin,
        { title: 'r6', mapId: mapId('Villa'), key: second.key },
        6,
      ),
    ).toEqual({ ok: true });
    expect([...store.objects.keys()]).toEqual([second.key]);
    const audited = db
      .select()
      .from(schema.auditLog)
      .where(like(schema.auditLog.action, 'game_map.video%'))
      .all();
    expect(audited).toHaveLength(2);
    expect(audited[1]).toMatchObject({
      actorPlayerId: admin,
      entityId: String(mapId('Villa')),
      beforeJson: { videoKey: first.key },
      afterJson: { name: 'Villa', videoKey: second.key },
    });
  });

  it('deletes a file that is not the video it was signed as', async () => {
    const { db, store, send } = setup();
    expect((await send('Villa', WEBM, 'clip.mp4')).reply).toMatchObject({ error: 'invalid_video' });
    expect(
      (await send('Villa', new TextEncoder().encode('<html>not a video</html>'))).reply,
    ).toMatchObject({ error: 'invalid_video' });
    expect(store.objects.size).toBe(0);
    expect(mapVideoFiles(db, 'r6', [])).toEqual([]);
  });

  it('takes only a key signed for that map, whose file arrived', async () => {
    const { db, store, admin, other, mapId, send } = setup();
    const { key } = await send('Bank');
    const store2 = (actor: number, sent: string) =>
      storeMapVideo(db, store, actor, { title: 'r6', mapId: mapId('Villa'), key: sent }, 5);
    expect(await store2(admin, key)).toMatchObject({ error: 'video_missing' });
    expect(await store2(admin, 'evidence/1/moss/1.zip')).toMatchObject({ error: 'video_missing' });
    const absent = `clips/r6/${String(mapId('Villa'))}-${'0'.repeat(32)}.mp4`;
    expect(await store2(admin, absent)).toMatchObject({ error: 'video_missing' });
    expect(await store2(other, absent)).toMatchObject({ error: 'not_allowed' });
    expect(store.objects.has(key)).toBe(true);
  });

  it('removes a video and its file', async () => {
    const { db, store, admin, other, mapId, send } = setup();
    await send('Villa');
    const villa = { title: 'r6', mapId: mapId('Villa') } as const;
    expect(await removeMapVideo(db, store, other, villa, 6)).toMatchObject({
      error: 'not_allowed',
    });
    expect(store.objects.size).toBe(1);
    expect(await removeMapVideo(db, store, admin, villa, 6)).toEqual({ ok: true });
    expect(store.objects.size).toBe(0);
    const row = db.select().from(schema.gameMap).where(eq(schema.gameMap.id, villa.mapId)).get();
    expect(row?.videoKey).toBeNull();
  });
});

describe('the videos a scene plays', () => {
  it('are the pool’s, in its order, or every map’s in play without a pool', async () => {
    const { db, admin, mapId, send } = setup();
    const file = async (name: string) => (await send(name)).key.split('/').at(-1);
    const villa = await file('Villa');
    const bank = await file('Bank');
    const tower = await file('Tower');
    expect(mapVideoFiles(db, 'r6', ['Villa', 'Oregon', 'Bank'])).toEqual([villa, bank]);
    setGameMapRetired(db, admin, mapId('Tower'), true, 6);
    expect(mapVideoFiles(db, 'r6', [])).toEqual([bank, villa]);
    expect(mapVideoFiles(db, 'r6', ['Tower'])).toEqual([tower]);
    expect(mapVideoFiles(db, 'r6', ['Oregon'])).toEqual([]);
    expect(mapVideoFiles(db, 'valorant', [])).toEqual([]);
  });

  it('are the only files served', async () => {
    const { db, send } = setup();
    const { key } = await send('Villa');
    const name = key.split('/').at(-1) ?? '';
    expect(mapVideoFile(db, 'r6', name)).toEqual({ key, type: 'video/mp4' });
    expect(mapVideoFile(db, 'valorant', name)).toBeNull();
    expect(mapVideoFile(db, 'r6', `1-${'0'.repeat(32)}.mp4`)).toBeNull();
    expect(mapVideoFile(db, 'r6', '../../evidence/1/moss/1.zip')).toBeNull();
  });
});
