import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { listLeagueMatches, schema } from '@ligo/db';
import { grantAccreditation, revokeAccreditation } from '../services/accreditations.ts';
import {
  myOverlayLink,
  overlayToken,
  putOnAir,
  revokeOverlayLink,
  setBroadcastCountdown,
  setBroadcastLive,
  setBroadcastSettings,
} from '../services/broadcasts.ts';
import type { Actor } from '../services/permissions.ts';
import {
  playRehearsalStep,
  recordRehearsalGame,
  rehearsalTeams,
  startRehearsal,
} from '../services/rehearsals.ts';
import { controlStreamEvents, setStreamEventSettings } from '../services/stream-events.ts';
import { setTeamOwner } from '../services/team-staff.ts';
import { leagueDatabase, TEST_GUILD, TEST_STAFF_ROLE } from '../testing.ts';
import { ANA, TEST_NOW, testSite } from './testing.ts';

const SECRET = 'x'.repeat(40);
const STAFF: Actor = {
  guildId: TEST_GUILD,
  user: { id: '200000000000000001', displayName: 'Régie' },
  memberRoleIds: [TEST_STAFF_ROLE],
};
const MATCH = 3;
let nonce = 0;
const sponsor = {
  id: 'shop',
  title: 'Sponsorisé par X',
  line: '',
  form: 'corner',
  trigger: 'manual',
  every_min: 15,
};

function site(disableLogin = false) {
  const db = leagueDatabase();
  const browser = testSite({ db, disableLogin });
  browser.setRoles([TEST_STAFF_ROLE], STAFF.user.id);
  const created = myOverlayLink(
    db,
    STAFF,
    { matchId: MATCH, renew: false },
    TEST_NOW,
    () => `overlay-test-${String(++nonce)}`,
  );
  if (!created.ok) throw new Error(created.error);
  return { db, browser, link: created.link, token: overlayToken(SECRET, created.link) };
}

/** The camera frames a scene's refresh carries, as its script reads them. */
function camerasOf(page: string): { windows: unknown[] } {
  const json = /data-cameras="([^"]*)"/.exec(page)?.[1];
  if (json === undefined) throw new Error('no camera data');
  return JSON.parse(json.replaceAll('&quot;', '"').replaceAll('&amp;', '&')) as {
    windows: unknown[];
  };
}

describe('stream overlays', () => {
  it('uses the same plain 404 for invalid, tampered, revoked and unconfigured links', async () => {
    const { db, browser, link, token } = site();
    const [id, mac = ''] = token.split('.');
    const changed = `${mac[0] === 'A' ? 'B' : 'A'}${mac.slice(1)}`;
    const invalid = await browser.request('/overlay/not-a-token/starting');
    const tampered = await browser.request(`/overlay/${id}.${changed}/starting`);
    revokeOverlayLink(db, STAFF, { matchId: MATCH, linkId: link.id }, TEST_NOW + 1);
    const revoked = await browser.request(`/overlay/${token}/starting`);
    expect([invalid.status, tampered.status, revoked.status]).toEqual([404, 404, 404]);
    const bodies = await Promise.all([invalid.text(), tampered.text(), revoked.text()]);
    expect(new Set(bodies).size).toBe(1);
    expect(bodies[0]).toBe('Not Found');
    // An OBS source tries again by itself, whatever the address.
    expect([invalid, tampered, revoked].map((reply) => reply.headers.get('refresh'))).toEqual([
      '15',
      '15',
      '15',
    ]);

    const unconfigured = site(true);
    expect(
      (await unconfigured.browser.request(`/overlay/${unconfigured.token}/starting`)).status,
    ).toBe(404);
  });

  it('rechecks the owner role on each request and needs no session cookie', async () => {
    const { browser, token } = site();
    const response = await browser.request(`/overlay/${token}/casters`);
    expect(response.status).toBe(200);
    expect(response.headers.get('set-cookie')).toBeNull();

    browser.setRoles([], STAFF.user.id);
    const denied = await browser.request(`/overlay/${token}/casters`);
    expect(denied.status).toBe(404);
    expect(await denied.text()).toBe('Not Found');
  });

  it('lets an accredited commentator use their overlay, then returns 404 immediately after revocation', async () => {
    const { db, browser } = site();
    const competition = db.select().from(schema.competition).get();
    if (!competition) throw new Error('missing competition fixture');
    const player = db
      .insert(schema.player)
      .values({
        orgId: competition.orgId,
        slug: 'overlay-commentator',
        displayName: 'Overlay Commentator',
        discordUserId: '700000000000000020',
        createdAt: TEST_NOW,
      })
      .returning()
      .get();
    const granted = grantAccreditation(
      db,
      STAFF,
      { competitionId: competition.id, playerId: player.id, kind: 'commentator' },
      TEST_NOW,
    );
    if (!granted.ok) throw new Error(granted.error);
    const commentator: Actor = {
      guildId: TEST_GUILD,
      user: { id: player.discordUserId ?? '', displayName: player.displayName },
      memberRoleIds: [],
    };
    const created = myOverlayLink(
      db,
      commentator,
      { matchId: 3, renew: false },
      TEST_NOW,
      () => `commentator-overlay-${String(++nonce)}`,
    );
    if (!created.ok) throw new Error(created.error);
    const token = overlayToken(SECRET, created.link);
    browser.setRoles([], commentator.user.id);
    expect((await browser.request(`/overlay/${token}/starting`)).status).toBe(200);

    expect(
      revokeAccreditation(
        db,
        STAFF,
        { competitionId: competition.id, accreditationId: granted.accreditationId },
        TEST_NOW + 1,
      ),
    ).toEqual({ ok: true });
    const denied = await browser.request(`/overlay/${token}/starting`);
    expect(denied.status).toBe(404);
    expect(await denied.text()).toBe('Not Found');
  });

  it('sends the camera frames with each refresh, as data, so a saved name or link shows', async () => {
    const { db, browser, token } = site();
    const save = (settings: object) =>
      setBroadcastSettings(db, STAFF, { matchId: MATCH, settings }, TEST_NOW);
    const settings = {
      caster_count: 3,
      casters: [
        {
          name: 'Caster "visible"',
          handle: '@visible',
          camera_url: 'https://vdo.ninja/?view=abc&cleanoutput#x',
        },
        { name: 'Sans caméra' },
        { name: 'Webcam OBS', camera_url: 'https://camera.test/view', in_obs: true },
      ],
      guest: { name: 'Guest private', handle: '@guest', camera_url: 'https://guest.test/view?a=1' },
      host_count: 0,
    };
    // Before a match is on air too, so that cameras are set up beforehand.
    expect(save(settings)).toEqual({ ok: true });
    const pageResponse = await browser.request(`/overlay/${token}/casters`);
    const page = await pageResponse.text();
    expect(pageResponse.headers.get('content-security-policy')).toContain('frame-src https:');
    expect(page).toContain(`hx-get="/overlay/${token}/casters/live"`);
    expect(page).toContain('hx-trigger="every 3s"');
    expect(page).toContain('src="/static/overlay.js"');
    expect(page).not.toContain('Guest private');

    const live = async (scene: string) =>
      (await browser.request(`/overlay/${token}/${scene}/live`)).text();
    const fragment = await live('casters');
    expect(fragment).not.toContain('<iframe');
    expect(fragment).not.toContain('<html');
    expect(camerasOf(fragment).windows).toMatchObject([
      // VDO.Ninja shows the video alone, transparent until it arrives; the saved link is kept.
      {
        name: 'Caster "visible"',
        handle: '@visible',
        url: 'https://vdo.ninja/?view=abc&cleanoutput&transparent#x',
        inObs: false,
      },
      { name: 'Sans caméra', url: null, inObs: false },
      { name: 'Webcam OBS', url: null, inObs: true },
    ]);
    // Nothing new: the same answer, which the scene does not draw again.
    expect(await live('casters')).toBe(fragment);
    save({ ...settings, caster_count: 1, casters: [{ name: 'Nouveau nom' }] });
    expect(camerasOf(await live('casters')).windows).toMatchObject([{ name: 'Nouveau nom' }]);

    // Another provider's link is opened as it was typed.
    expect(camerasOf(await live('interview')).windows).toMatchObject([
      { name: 'Guest private', url: 'https://guest.test/view?a=1' },
    ]);
    putOnAir(db, STAFF, { matchId: MATCH, onAir: true }, TEST_NOW);
    const matchup = await (await browser.request(`/overlay/${token}/matchup`)).text();
    expect(matchup).not.toContain('data-cameras');
    expect(matchup).not.toContain('Nouveau nom');
    expect(matchup).not.toContain('Guest private');
    expect(matchup).not.toContain('show_maps');
  });

  it('shows the countdown while it runs, on the server’s clock, and not once it has ended', async () => {
    const { db, browser, token } = site();
    setBroadcastCountdown(db, STAFF, { matchId: MATCH, countdown: { minutes: 5 } }, TEST_NOW);
    const live = (scene: string) => browser.request(`/overlay/${token}/${scene}/live`);
    for (const scene of ['starting', 'pause']) {
      const reply = await live(scene);
      expect(reply.headers.get('x-ligo-now')).toBe(String(TEST_NOW));
      expect(await reply.text()).toContain(`data-until="${String(TEST_NOW + 5 * 60_000)}"`);
    }
    expect(await (await live('ending')).text()).not.toContain('data-until');
    const page = await (await browser.request(`/overlay/${token}/starting`)).text();
    expect(page).toContain(`data-now="${String(TEST_NOW)}"`);
    browser.advance(5 * 60_000);
    expect(await (await live('starting')).text()).not.toContain('data-until');
  });

  it('renders only the competition without a match and an empty main layer for other scenes', async () => {
    const { db, browser, token } = site();
    const competition = db.select().from(schema.competition).get();
    if (!competition) throw new Error('missing competition fixture');
    for (const scene of ['starting', 'pause', 'ending']) {
      const response = await browser.request(`/overlay/${token}/${scene}`);
      expect(response.status).toBe(200);
      const page = await response.text();
      const label = page.split('class="scene-sub caps">')[1]?.split('</div>')[0]?.trim();
      expect(label).toBe(competition.name);
    }
    for (const scene of ['matchup', 'veto', 'maps', 'ingame', 'casters', 'interview']) {
      const response = await browser.request(`/overlay/${token}/${scene}`);
      expect(response.status).toBe(200);
      const page = await response.text();
      expect(page).toContain('overlay-main');
      expect(page).not.toContain('Bravo');
    }
  });

  it.each([
    { bestOf: 1, needed: 1 },
    { bestOf: 3, needed: 2 },
    { bestOf: 5, needed: 3 },
  ])('shows $needed series dots per side for BO$bestOf', async ({ bestOf, needed }) => {
    const { db, browser, token } = site();
    db.update(schema.match).set({ bestOf }).where(eq(schema.match.id, MATCH)).run();
    expect(putOnAir(db, STAFF, { matchId: MATCH, onAir: true }, TEST_NOW)).toEqual({ ok: true });
    expect(
      setBroadcastLive(
        db,
        STAFF,
        { matchId: MATCH, live: { games: [{ winner: 'a', score_a: 7, score_b: 5 }], current: 1 } },
        TEST_NOW,
      ),
    ).toEqual({ ok: true });
    const response = await browser.request(`/overlay/${token}/ingame`);
    const page = await response.text();
    expect(response.status, page).toBe(200);
    expect(page).toContain('topbar');
    expect(page.match(/data-series-dot\b/g)).toHaveLength(2 * needed);
    // The bar's maps say who won each one played, with its score.
    const band = page.slice(page.indexOf('map-band-tiny'));
    expect(band).toMatch(/data-state="played"[\s\S]*?class="map-winner"[\s\S]*?7 – 5/);
  });

  it('shows the veto in sequence order and strikes bans already made', async () => {
    const { db, browser, token } = site();
    putOnAir(db, STAFF, { matchId: MATCH, onAir: true }, TEST_NOW);
    browser.advance(Date.parse('2026-11-03T12:00:00Z') - TEST_NOW);
    setTeamOwner(db, STAFF, { teamId: 2, member: ANA }, TEST_NOW);
    await browser.logIn('/matches/3/veto');
    const started = await browser.post('/matches/3/veto/start', {});
    expect(started.headers.get('location')).toContain('veto=started');
    const chosen = await browser.post('/matches/3/veto/choose', { step: '0', choice: 'Bank' });
    expect(chosen.headers.get('location')).toContain('veto=chosen');

    const page = await (await browser.request(`/overlay/${token}/veto`)).text();
    expect(page).toContain('data-action="ban"');
    expect(page).toContain('data-state="banned"');
    // The same picture as on the website's veto: the one the server ships, then an upload's.
    expect(page).toContain('/static/maps/bank.jpg');
    const pictureKey = `maps/r6/${'a'.repeat(64)}.png`;
    db.insert(schema.gameMap)
      .values({ title: 'r6', key: 'bank', name: 'Bank', pictureKey, createdAt: 1 })
      .onConflictDoUpdate({
        target: [schema.gameMap.title, schema.gameMap.key],
        set: { pictureKey },
      })
      .run();
    const uploaded = await (await browser.request(`/overlay/${token}/veto`)).text();
    expect(uploaded).toContain(`/static/${pictureKey}`);
    expect(uploaded).not.toContain('/static/maps/bank.jpg');
    expect(page.indexOf('data-action="ban"')).toBeLessThan(page.indexOf('data-action="decider"'));
    expect(
      db.select().from(schema.vetoStep).where(eq(schema.vetoStep.matchId, MATCH)).all(),
    ).toHaveLength(1);
  });

  it('loads the animations on a beta address only, which otherwise shows the same scene', async () => {
    const { db, browser, token } = site();
    putOnAir(db, STAFF, { matchId: MATCH, onAir: true }, TEST_NOW);
    const script = '<script type="module" src="/static/overlay-beta.js"></script>';
    const spaces = (page: string) => page.replace(/\s+/g, ' ');
    for (const base of [`/overlay/${token}`, `/overlay/${token}/rehearsal`])
      for (const scene of ['matchup', 'ingame', 'casters']) {
        const plain = await (await browser.request(`${base}/${scene}`)).text();
        const beta = await (await browser.request(`${base}/${scene}?beta=1`)).text();
        expect(plain).not.toContain('overlay-beta.js');
        expect(beta).toContain(script);
        // The same page besides, refreshed from the same address as the usual scene.
        expect(spaces(beta.replace(script, ''))).toBe(spaces(plain));
        expect(beta).toContain(`hx-get="${base}/${scene}/live"`);
      }
    const other = await (await browser.request(`/overlay/${token}/matchup?beta=yes`)).text();
    expect(other).not.toContain('overlay-beta.js');
  });

  it('sends a beta scene the events it shows soon, in its own form, and nothing when off', async () => {
    const { db, browser, token } = site();
    const feed = async (scene: string, base = `/overlay/${token}`) => {
      const reply = await browser.request(`${base}/events?scene=${scene}`);
      expect(reply.headers.get('cache-control')).toBe('no-store');
      return (await reply.json()) as {
        now: number;
        league: unknown;
        events: Record<string, unknown>[];
      };
    };
    putOnAir(db, STAFF, { matchId: MATCH, onAir: true }, TEST_NOW);
    expect(await feed('ingame')).toMatchObject({ now: TEST_NOW, events: [] });
    expect((await feed('ingame')).league).toMatchObject({ name: expect.any(String) as unknown });
    expect(
      setStreamEventSettings(
        db,
        STAFF,
        { matchId: MATCH, settings: { enabled: true, custom: [sponsor] } },
        TEST_NOW,
      ),
    ).toEqual({ ok: true });
    const control = (control: Parameters<typeof controlStreamEvents>[2]['control']) => {
      expect(
        controlStreamEvents(db, STAFF, { matchId: MATCH, scope: 'live', control }, TEST_NOW - 500),
      ).toEqual({ ok: true });
    };
    control({ kind: 'test', event: 'multi_kill', form: 'full', player: 'Ana' });
    const [ace] = (await feed('ingame')).events;
    // A full screen would hide the game: in game, it is a band.
    expect(ace).toMatchObject({
      kind: 'multi_kill',
      form: 'lower',
      title: 'ACE',
      line: 'Ana',
      side: 'a',
    });
    expect(ace?.team).toMatchObject({ tag: expect.any(String) as unknown });
    expect((await feed('matchup')).events).toMatchObject([{ form: 'full', title: 'ACE' }]);

    control({ kind: 'show', custom: 'shop' });
    expect((await feed('casters')).events).toContainEqual(
      expect.objectContaining({ kind: 'custom', title: 'Sponsorisé par X', team: null }),
    );
    control({ kind: 'pause', paused: true });
    expect((await feed('ingame')).events).toEqual([]);
    // The rehearsal's feed shows none of the match's, and an unknown scene is refused.
    expect((await feed('ingame', `/overlay/${token}/rehearsal`)).events).toEqual([]);
    expect((await browser.request(`/overlay/${token}/events?scene=nope`)).status).toBe(404);
    expect((await browser.request(`/overlay/not-a-token/events?scene=ingame`)).status).toBe(404);
  });

  it('shows a caster’s rehearsal on their rehearsal scenes only, marked as one', async () => {
    const { db, browser, token } = site();
    // Before a rehearsal: the competition, the mark, and no match.
    const empty = await browser.request(`/overlay/${token}/rehearsal/matchup`);
    expect(empty.status).toBe(200);
    const emptyPage = await empty.text();
    expect(emptyPage).toContain('rehearsal-mark');
    expect(emptyPage).toContain(`hx-get="/overlay/${token}/rehearsal/matchup/live"`);

    const [found] = listLeagueMatches(db, { matchId: MATCH });
    if (!found) throw new Error('missing match fixture');
    const [a, b] = rehearsalTeams(db, found);
    if (!a?.tag || !b) throw new Error('no teams');
    const tag = `>${a.tag}<`;
    expect(
      startRehearsal(db, STAFF, { matchId: MATCH, teamA: a.teamId, teamB: b.teamId, bestOf: 1 }, 1),
    ).toEqual({ ok: true });
    expect(
      playRehearsalStep(db, STAFF, { matchId: MATCH, step: 0, choice: 'Bank' }, 2, () => 'A'),
    ).toEqual({ ok: true });
    recordRehearsalGame(
      db,
      STAFF,
      { matchId: MATCH, game: 1, winner: 'a', scoreA: 7, scoreB: 3 },
      3,
    );

    const veto = await (await browser.request(`/overlay/${token}/rehearsal/veto`)).text();
    expect(veto).toContain('rehearsal-mark');
    expect(veto).toContain(tag);
    expect(veto).toContain('Répétition');
    expect(veto).toContain('data-state="banned"');
    const live = await (await browser.request(`/overlay/${token}/rehearsal/ingame/live`)).text();
    expect(live).toContain(tag);

    // The league's scenes show none of it: no match is on air.
    const real = await (await browser.request(`/overlay/${token}/veto`)).text();
    expect(real).not.toContain('rehearsal-mark');
    expect(real).not.toContain('data-state="banned"');
    expect(real).not.toContain(tag);

    expect((await browser.request(`/overlay/${token}/rehearsal/nope`)).status).toBe(404);
    browser.setRoles([], STAFF.user.id);
    expect((await browser.request(`/overlay/${token}/rehearsal/veto`)).status).toBe(404);
  });
});
