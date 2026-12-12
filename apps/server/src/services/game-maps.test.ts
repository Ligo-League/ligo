import { schema } from '@ligo/db';
import { afterEach, describe, expect, it } from 'vitest';
import { fakeEvidenceStore } from '../assets/evidence-store.ts';
import { leagueDatabase } from '../testing.ts';
import {
  addGameMap,
  addKnownMaps,
  gameMapsOf,
  mapPictureFile,
  mapPictureUrls,
  renameGameMap,
  setGameMapPicture,
  setGameMapRetired,
} from './game-maps.ts';
import { setLigoAdmins } from './ligo-admin.ts';
import { ensurePlayer } from './players.ts';

// Each game's maps, set by the Ligo admin (maintainer, 12 December 2026): names, pictures and
// retirement, not in code. R6's maps whose picture the server ships are added in one step; that
// static picture stays theirs until the admin uploads another.

const ADMIN = '700000000000000099';
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);
const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 4, 5, 6]);

afterEach(() => {
  setLigoAdmins([]);
});

function setup() {
  const db = leagueDatabase();
  setLigoAdmins([ADMIN]);
  const admin = ensurePlayer(db, { orgId: 1, discordUserId: ADMIN, displayName: 'Admin' }, 1).id;
  const other = ensurePlayer(
    db,
    { orgId: 1, discordUserId: '700000000000000001', displayName: 'Ana' },
    1,
  ).id;
  return { db, store: fakeEvidenceStore(), admin, other };
}

/** With R6's known maps added, as the admin does once. */
function withR6Maps() {
  const context = setup();
  addKnownMaps(context.db, context.admin, 'r6', 1);
  return context;
}

describe('the maps of a game', () => {
  it('starts empty: a migration creates no data', () => {
    const { db } = setup();
    expect(gameMapsOf(db, 'r6')).toEqual([]);
    expect(gameMapsOf(db, 'valorant')).toEqual([]);
  });

  it('adds the R6 maps the server has a picture of, in one audited step, once', () => {
    const { db, admin, other } = setup();
    expect(addKnownMaps(db, other, 'r6', 1)).toEqual({ ok: false, error: 'not_allowed' });
    addGameMap(db, admin, 'r6', 'Villa', 1);
    expect(addKnownMaps(db, admin, 'r6', 2)).toEqual({ ok: true });
    const r6 = gameMapsOf(db, 'r6');
    expect(r6).toHaveLength(27);
    expect(r6[0]).toMatchObject({ key: 'bank', name: 'Bank', pictureKey: null, retired: false });
    expect(r6.map((map) => map.name)).toContain('Kafe Dostoyevsky');
    expect(db.select().from(schema.auditLog).all().at(-1)).toMatchObject({
      action: 'game_map.add_known',
      afterJson: { title: 'r6' },
    });
    // Villa was there already; a second time adds nothing.
    expect(addKnownMaps(db, admin, 'r6', 3)).toEqual({ ok: true });
    expect(gameMapsOf(db, 'r6')).toHaveLength(27);
  });

  it('lets the Ligo admin add a map, keyed by its name, audited', () => {
    const { db, admin } = setup();
    expect(addGameMap(db, admin, 'valorant', '  Ascent ', 5)).toEqual({ ok: true });
    expect(addGameMap(db, admin, 'valorant', 'Pearl', 6)).toEqual({ ok: true });
    expect(gameMapsOf(db, 'valorant').map((map) => [map.key, map.name])).toEqual([
      ['ascent', 'Ascent'],
      ['pearl', 'Pearl'],
    ]);
    expect(db.select().from(schema.auditLog).all().at(-1)).toMatchObject({
      actorPlayerId: admin,
      action: 'game_map.add',
      entity: 'game_map',
      afterJson: { title: 'valorant', key: 'pearl', name: 'Pearl' },
      at: 6,
    });
  });

  it('refuses anyone else, an empty name, a name too long, and a map already there', () => {
    const { db, admin, other } = setup();
    expect(addGameMap(db, other, 'valorant', 'Ascent', 1)).toEqual({
      ok: false,
      error: 'not_allowed',
    });
    expect(addGameMap(db, admin, 'valorant', ' -- ', 1)).toEqual({
      ok: false,
      error: 'invalid_name',
    });
    expect(addGameMap(db, admin, 'valorant', 'x'.repeat(41), 1)).toEqual({
      ok: false,
      error: 'invalid_name',
    });
    addGameMap(db, admin, 'r6', 'Kafe Dostoyevsky', 1);
    expect(addGameMap(db, admin, 'r6', 'kafe dostoyevsky', 1)).toEqual({
      ok: false,
      error: 'taken',
    });
    expect(addGameMap(db, admin, 'rocket_league', 'DFH Stadium', 1)).toEqual({
      ok: false,
      error: 'unknown_game',
    });
  });

  it('renames a map, its key following, unless another map has that key', () => {
    const { db, admin } = withR6Maps();
    const bank = gameMapsOf(db, 'r6').find((map) => map.key === 'bank');
    const border = gameMapsOf(db, 'r6').find((map) => map.key === 'border');
    if (!bank || !border) throw new Error('R6 maps missing');
    expect(renameGameMap(db, admin, bank.id, 'Bank (rework)', 2)).toEqual({ ok: true });
    expect(gameMapsOf(db, 'r6').find((map) => map.id === bank.id)).toMatchObject({
      key: 'bankrework',
      name: 'Bank (rework)',
    });
    expect(renameGameMap(db, admin, bank.id, 'BORDER', 3)).toEqual({ ok: false, error: 'taken' });
    expect(renameGameMap(db, admin, 9999, 'Bank', 3)).toEqual({ ok: false, error: 'not_found' });
    expect(db.select().from(schema.auditLog).all().at(-1)).toMatchObject({
      action: 'game_map.rename',
      beforeJson: { name: 'Bank' },
      afterJson: { name: 'Bank (rework)' },
    });
  });

  it('retires a map and brings it back, keeping it for past matches', () => {
    const { db, admin } = withR6Maps();
    const [bank] = gameMapsOf(db, 'r6');
    if (!bank) throw new Error('R6 maps missing');
    expect(setGameMapRetired(db, admin, bank.id, true, 7)).toEqual({ ok: true });
    expect(gameMapsOf(db, 'r6').find((map) => map.id === bank.id)).toMatchObject({ retired: true });
    expect(setGameMapRetired(db, admin, bank.id, false, 8)).toEqual({ ok: true });
    expect(gameMapsOf(db, 'r6').find((map) => map.id === bank.id)).toMatchObject({
      retired: false,
    });
    expect(db.select().from(schema.auditLog).all().at(-1)).toMatchObject({
      action: 'game_map.restore',
    });
  });
});

describe('map pictures', () => {
  it('keeps an uploaded picture under its content’s hash, and serves only a map’s picture', async () => {
    const { db, store, admin } = setup();
    addGameMap(db, admin, 'valorant', 'Ascent', 1);
    const [ascent] = gameMapsOf(db, 'valorant');
    if (!ascent) throw new Error('map missing');
    expect(await setGameMapPicture(db, store, admin, ascent.id, JPEG, 2)).toEqual({ ok: true });
    const [stored] = gameMapsOf(db, 'valorant');
    expect(stored?.pictureKey).toMatch(/^maps\/valorant\/[0-9a-f]{64}\.jpg$/);
    expect([...store.files.keys()]).toEqual([stored?.pictureKey]);

    const urls = mapPictureUrls(db, 'valorant');
    const file = stored?.pictureKey?.slice('maps/valorant/'.length) ?? '';
    expect(urls).toEqual({ ascent: `/static/maps/valorant/${file}` });
    expect(await mapPictureFile(db, store, 'valorant', file)).toEqual({
      type: 'image/jpeg',
      data: JPEG,
    });
    // A file no map shows, even one the store holds, is not served.
    await store.put(`maps/valorant/${'0'.repeat(64)}.png`, PNG);
    expect(await mapPictureFile(db, store, 'valorant', `${'0'.repeat(64)}.png`)).toBeNull();
    expect(await mapPictureFile(db, store, 'valorant', '../evidence/1/x.png')).toBeNull();
    expect(db.select().from(schema.auditLog).all().at(-1)).toMatchObject({
      action: 'game_map.picture',
      afterJson: { pictureKey: stored?.pictureKey },
    });
  });

  it('refuses what is not a PNG, JPEG or WebP, a picture too large, and anyone else', async () => {
    const { db, store, admin, other } = withR6Maps();
    const [bank] = gameMapsOf(db, 'r6');
    if (!bank) throw new Error('R6 maps missing');
    expect(
      await setGameMapPicture(db, store, admin, bank.id, new Uint8Array([1, 2, 3]), 1),
    ).toEqual({ ok: false, error: 'invalid_picture' });
    const big = new Uint8Array(2 * 1024 * 1024 + 1);
    big.set(JPEG);
    expect(await setGameMapPicture(db, store, admin, bank.id, big, 1)).toEqual({
      ok: false,
      error: 'picture_too_big',
    });
    expect(await setGameMapPicture(db, store, other, bank.id, PNG, 1)).toEqual({
      ok: false,
      error: 'not_allowed',
    });
    expect(store.files.size).toBe(0);
  });

  it('gives no address for a map without an uploaded picture', () => {
    const { db } = withR6Maps();
    expect(mapPictureUrls(db, 'r6')).toEqual({});
  });
});
