import { schema } from '@ligo/db';
import { createDiskObjectStore, fakeObjectStore, type ObjectStore } from '@ligo/storage';
import { eq } from 'drizzle-orm';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { gameMapsOf } from '../services/game-maps.ts';
import {
  myOverlayLink,
  overlayToken,
  putOnAir,
  setBroadcastCountdown,
} from '../services/broadcasts.ts';
import { setLigoAdmins } from '../services/ligo-admin.ts';
import type { Actor } from '../services/permissions.ts';
import {
  myRehearsal,
  playRehearsalStep,
  recordRehearsalGame,
  rehearsalBoard,
  rehearsalTeams,
  rehearsalVetoState,
  startRehearsal,
} from '../services/rehearsals.ts';
import { TEST_GUILD, TEST_STAFF_ROLE } from '../testing.ts';
import { TEST_NOW, testSite } from './testing.ts';

// The maps' cinematics through HTTP (maintainer, 15 December 2026): the Ligo admin's page sends
// them to the storage, and a caster's Cinématiques scene plays them.

const ADMIN = { id: '900000000000000001', displayName: 'Admin' };
const STRANGER = { id: '900000000000000003', displayName: 'Stranger' };
const STAFF: Actor = {
  guildId: TEST_GUILD,
  user: { id: '200000000000000001', displayName: 'Régie' },
  memberRoleIds: [TEST_STAFF_ROLE],
};
const MATCH = 3;
const STORAGE = 'https://storage.invalid';
const MP4 = new Uint8Array([0, 0, 0, 32, 0x66, 0x74, 0x79, 0x70, 0x69, 0x73, 0x6f, 0x6d, 1, 2]);

const folders: string[] = [];
afterEach(async () => {
  setLigoAdmins([]);
  await Promise.all(folders.splice(0).map((path) => rm(path, { recursive: true })));
});

async function site(objects: ObjectStore = fakeObjectStore()) {
  setLigoAdmins([ADMIN.id]);
  const browser = testSite({
    users: { 'code-admin': ADMIN, 'code-stranger': STRANGER },
    replays: { objects, parserVersion: null, uploadOrigin: STORAGE },
  });
  const { db } = browser;
  await browser.logIn('/me', 'code-admin');
  await browser.post('/admin/ligo/games/r6/maps/known', {});
  browser.setRoles([TEST_STAFF_ROLE], STAFF.user.id);
  const link = myOverlayLink(db, STAFF, { matchId: MATCH, renew: false }, TEST_NOW);
  if (!link.ok) throw new Error(link.error);
  const token = overlayToken('x'.repeat(40), link.link);
  const path = (name: string) => {
    const found = gameMapsOf(db, 'r6').find((map) => map.name === name);
    if (!found) throw new Error(`${name} missing`);
    return `/admin/ligo/games/r6/maps/${String(found.id)}/video`;
  };
  /** Sends a map's video as the page's script does; returns the last answer's address. */
  const send = async (name: string) => {
    const signed = await browser.post(`${path(name)}/sign`, {
      name: `${name}.mp4`,
      size: String(MP4.length),
    });
    const { key } = (await signed.json()) as { key: string };
    await objects.put(key, MP4, 'video/mp4');
    const sent = await browser.post(path(name), { key });
    return { key, file: key.split('/').at(-1) ?? '', location: sent.headers.get('location') };
  };
  return { browser, db, token, path, send, objects };
}

/** The videos a scene is given, as its script reads them. */
function clipsOf(page: string): string[] {
  const json = /data-clips="([^"]*)"/.exec(page)?.[1];
  if (json === undefined) throw new Error('no clips');
  return JSON.parse(json.replaceAll('&quot;', '"')) as string[];
}

describe('the admin’s video forms', () => {
  it('let the page reach the storage, and only the Ligo admin sign or keep a video', async () => {
    const { browser, path } = await site();
    const page = await browser.request('/admin/ligo/games/r6');
    expect(page.headers.get('content-security-policy')).toContain(`connect-src 'self' ${STORAGE}`);
    expect(await page.text()).toContain(`action="${path('Villa')}"`);

    await browser.logIn('/me', 'code-stranger');
    for (const route of [`${path('Villa')}/sign`, path('Villa'), `${path('Villa')}/remove`])
      expect((await browser.post(route, { name: 'a.mp4', size: '10' })).status).toBe(404);
  });

  it('keep, show and remove a video, and say why one is refused', async () => {
    const { browser, path, send } = await site();
    const refused = await browser.post(`${path('Villa')}/sign`, { name: 'a.mov', size: '10' });
    expect(refused.status).toBe(400);
    expect(await refused.json()).toEqual({
      error: 'invalid_video',
      message: 'La cinématique doit être un fichier MP4 ou WebM.',
    });
    expect((await send('Villa')).location).toBe('/admin/ligo/games/r6?done=video');
    expect(await (await browser.request('/admin/ligo/games/r6')).text()).toContain(
      `action="${path('Villa')}/remove"`,
    );
    const removed = await browser.post(`${path('Villa')}/remove`, {});
    expect(removed.headers.get('location')).toBe('/admin/ligo/games/r6?done=video_removed');
    expect(await (await browser.request('/admin/ligo/games/r6')).text()).not.toContain(
      `action="${path('Villa')}/remove"`,
    );
  });

  it('refuse a form without the session’s token', async () => {
    const { browser, path } = await site();
    const fields = { _csrf: 'wrong', name: 'a.mp4', size: '10' };
    expect((await browser.post(`${path('Villa')}/sign`, fields)).status).toBe(403);
  });
});

describe('the Cinématiques scene', () => {
  it('plays the season’s pool for a match on air, every map in play without one', async () => {
    const { browser, db, token, send } = await site();
    const empty = await (await browser.request(`/overlay/${token}/cinematics`)).text();
    expect(clipsOf(empty)).toEqual([]);

    const villa = await send('Villa');
    const bank = await send('Bank');
    const url = ({ file }: { file: string }) => `/overlay/${token}/clips/${file}`;
    const response = await browser.request(`/overlay/${token}/cinematics`);
    expect(response.headers.get('content-security-policy')).toContain(
      `media-src 'self' ${STORAGE}`,
    );
    expect(clipsOf(await response.text())).toEqual([url(bank), url(villa)]);
    const rehearsal = await browser.request(`/overlay/${token}/rehearsal/cinematics`);
    expect(clipsOf(await rehearsal.text())).toEqual([url(bank), url(villa)]);

    for (const season of db.select().from(schema.season).all())
      db.update(schema.season)
        .set({ settingsJson: { ...season.settingsJson, map_pool: ['Villa', 'Oregon'] } })
        .where(eq(schema.season.id, season.id))
        .run();
    expect(putOnAir(db, STAFF, { matchId: MATCH, onAir: true }, TEST_NOW)).toEqual({ ok: true });
    const live = await (await browser.request(`/overlay/${token}/cinematics/live`)).text();
    expect(clipsOf(live)).toEqual([url(villa)]);
    expect(live).not.toContain('data-until');
    setBroadcastCountdown(db, STAFF, { matchId: MATCH, countdown: { minutes: 5 } }, TEST_NOW);
    expect(await (await browser.request(`/overlay/${token}/cinematics/live`)).text()).toContain(
      'data-until',
    );
  });

  it('plays the current map alone once the veto has given it, then the next one', async () => {
    const { browser, db, token, send } = await site();
    const mine = myRehearsal(db, STAFF, MATCH);
    if (!mine.ok) throw new Error(mine.error);
    const [a, b] = rehearsalTeams(db, mine.found);
    const pool = db.select().from(schema.season).get()?.settingsJson.map_pool ?? [];
    if (!a || !b) throw new Error('no teams');
    const files = new Map<string, string>();
    for (const map of pool) files.set(map, `/overlay/${token}/clips/${(await send(map)).file}`);
    const teams = { matchId: MATCH, teamA: a.teamId, teamB: b.teamId };
    expect(startRehearsal(db, STAFF, { ...teams, bestOf: 3 }, 1)).toEqual({ ok: true });
    const clips = async () =>
      clipsOf(await (await browser.request(`/overlay/${token}/rehearsal/cinematics/live`)).text());
    expect(await clips()).toEqual(pool.map((map) => files.get(map)));

    const board = () => {
      const now = myRehearsal(db, STAFF, MATCH);
      const competition = db.select().from(schema.competition).get();
      if (!now.ok || !now.rehearsal || !competition) throw new Error('no rehearsal');
      return {
        state: rehearsalVetoState({ competition }, now.rehearsal),
        slots: rehearsalBoard({ competition }, now.rehearsal),
      };
    };
    for (let { state } = board(); state?.status === 'turn'; { state } = board()) {
      const request = { matchId: MATCH, step: state.step, choice: state.choices[0] ?? '' };
      expect(playRehearsalStep(db, STAFF, request, 2, () => 'A')).toEqual({ ok: true });
    }
    const games = board().slots.filter((slot) => slot.game !== null);
    const fileOf = (game: number) =>
      files.get(games.find((slot) => slot.game === game)?.map ?? '') ?? 'none';
    expect(await clips()).toEqual([fileOf(1)]);
    const won = { matchId: MATCH, game: 1, winner: 'a', scoreA: 7, scoreB: 4 };
    expect(recordRehearsalGame(db, STAFF, won, 3)).toEqual({ ok: true });
    expect(await clips()).toEqual([fileOf(2)]);
  });

  it('sends a video by a storage link, to the casters’ private address only', async () => {
    const { browser, token, send } = await site();
    const { key, file } = await send('Villa');
    const video = await browser.request(`/overlay/${token}/clips/${file}`);
    expect(video.status).toBe(302);
    expect(video.headers.get('location')).toBe(`${STORAGE}/get/${key}`);
    expect(video.headers.get('cache-control')).toBe('private, max-age=3000');
    expect((await browser.request(`/overlay/nope.nope/clips/${file}`)).status).toBe(404);
    const other = `1-${'0'.repeat(32)}.mp4`;
    expect((await browser.request(`/overlay/${token}/clips/${other}`)).status).toBe(404);
    browser.setRoles([], STAFF.user.id);
    expect((await browser.request(`/overlay/${token}/clips/${file}`)).status).toBe(404);
  });

  it('sends the file itself without R2, whole or the part the player asks', async () => {
    const folder = await mkdtemp(join(tmpdir(), 'ligo-clips-'));
    folders.push(folder);
    const disk = createDiskObjectStore(folder, {
      upload: { secret: 'x'.repeat(40), publicUrl: 'http://localhost:3000' },
      now: () => TEST_NOW,
    });
    const { browser, token, send } = await site(disk);
    const { file } = await send('Villa');
    const ask = (range?: string) =>
      browser.request(`/overlay/${token}/clips/${file}`, range ? { headers: { range } } : {});
    const whole = await ask();
    expect(whole.status).toBe(200);
    expect(whole.headers.get('content-type')).toBe('video/mp4');
    expect(new Uint8Array(await whole.arrayBuffer())).toEqual(MP4);
    const part = await ask('bytes=4-7');
    expect(part.status).toBe(206);
    expect(part.headers.get('content-range')).toBe('bytes 4-7/14');
    expect(await part.text()).toBe('ftyp');
    expect((await ask('bytes=12-')).headers.get('content-range')).toBe('bytes 12-13/14');
    expect((await ask('bytes=99-')).status).toBe(200);
  });
});
