import { schema } from '@ligo/db';
import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { PNG_HEADER_FOR_TESTS } from '../assets/store.ts';
import { grantAccreditation, revokeAccreditation } from '../services/accreditations.ts';
import { myOverlayLink, overlayLinks, readBroadcast } from '../services/broadcasts.ts';
import type { Actor } from '../services/permissions.ts';
import { setTeamOwner } from '../services/team-staff.ts';
import {
  leagueDatabase,
  playedMatch,
  replayRounds,
  TEST_GUILD,
  TEST_STAFF_ROLE,
} from '../testing.ts';
import { ANA, testSite } from './testing.ts';

// The staff panel on the match page (phase 3f, design doc section 3): league staff enter or
// correct a result with an optional screenshot, validate or refuse a report, annul a match with a
// reason, and record a forfeit, through the same services and Discord announcements as before.
// In leagueDatabase(): match 1 is Alpha 7–4 Bravo (validated), match 2 a forfeit by Charlie,
// match 3 Bravo (Ana's) v Charlie (Ben's), still to play.

const QUEUE = '800000000000000001';
const RESULTS = '800000000000000002';
const SCHEDULE = '800000000000000004';
const LEA = { id: '222222222222222222', displayName: 'Léa Staff' };
const BEN = { id: '700000000000000002', displayName: 'Ben' };
const CASTER = { id: '700000000000000020', displayName: 'Caster' };
const OTHER_STAFF: Actor = {
  guildId: TEST_GUILD,
  user: { id: '222222222222222223', displayName: 'Autre staff' },
  memberRoleIds: [TEST_STAFF_ROLE],
};
const STAFF: Actor = { guildId: TEST_GUILD, user: LEA, memberRoleIds: [TEST_STAFF_ROLE] };
const PNG = new Uint8Array([...PNG_HEADER_FOR_TESTS, 1, 2, 3]);
const png = () => new File([PNG], 'score.png', { type: 'image/png' });

function site() {
  const db = leagueDatabase();
  setTeamOwner(db, STAFF, { teamId: 2, member: ANA }, 100);
  setTeamOwner(db, STAFF, { teamId: 3, member: BEN }, 100);
  db.update(schema.leagueGuild)
    .set({ alertsChannelId: QUEUE, resultsChannelId: RESULTS, scheduleChannelId: SCHEDULE })
    .run();
  const browser = testSite({
    db,
    users: { 'code-lea': LEA, 'code-ben': BEN, 'code-caster': CASTER },
  });
  browser.setRoles([TEST_STAFF_ROLE], LEA.id);
  const stored = (id = 3) => db.select().from(schema.match).where(eq(schema.match.id, id)).get();
  const enter = (scores = { score_a: '7', score_b: '5' }, file: File | null = png(), id = 3) =>
    browser.postFile(
      `/matches/${String(id)}/staff/result`,
      scores,
      file ? { screenshot: file } : {},
    );
  const act = (action: string, fields: Record<string, string> = {}, id = 3) =>
    browser.post(`/matches/${String(id)}/staff/${action}`, fields);
  return { ...browser, db, stored, enter, act };
}
const where = (response: Response) => response.headers.get('location');

describe('the staff panel on the match page', () => {
  it('is shown to league staff only', async () => {
    const { request, logIn, jar } = site();
    await logIn('/matches/3');
    expect(await (await request('/matches/3')).text()).not.toContain('Actions du staff');
    jar.clear();
    await logIn('/matches/3', 'code-lea');
    const page = await (await request('/matches/3/staff')).text();
    expect(page).toContain('Actions du staff');
    expect(page).toContain('Saisir le résultat');
    expect(page).toContain('action="/matches/3/staff/forfeit"');
    // Each team's forfeits so far, and what the season does at each threshold.
    expect(page).toContain('Bravo : 0 forfait');
    expect(page).toContain('Charlie : 1 forfait');
    expect(page).toContain('Avertissement au 2e forfait, exclusion au 3e.');
    // Nothing waits on a match still to play; a forfeit and an annulment stay closed until opened.
    expect(page).toContain('Rien à traiter sur ce match.');
    const danger = /<details class="st-danger">[\s\S]*?<\/details>/.exec(page)?.[0] ?? '';
    expect(danger).toContain('action="/matches/3/staff/forfeit"');
    expect(danger).toContain('action="/matches/3/staff/void"');
  });

  it('shows commentators only Diffusion and removes it when their accreditation is revoked', async () => {
    const { db, request, logIn, act } = site();
    const competition = db.select().from(schema.competition).get();
    if (!competition) throw new Error('missing competition fixture');
    const player = db
      .insert(schema.player)
      .values({
        orgId: competition.orgId,
        slug: 'match-commentator',
        displayName: CASTER.displayName,
        discordUserId: CASTER.id,
        createdAt: 1,
      })
      .returning()
      .get();
    const granted = grantAccreditation(
      db,
      STAFF,
      { competitionId: competition.id, playerId: player.id, kind: 'commentator' },
      2,
    );
    if (!granted.ok) throw new Error(granted.error);
    await logIn('/matches/3', 'code-caster');

    const matchPage = await (await request('/matches/3')).text();
    expect(matchPage).toContain('href="/matches/3/broadcast"');
    expect(matchPage).not.toContain('Actions du staff');
    expect(matchPage).not.toContain('action="/matches/3/staff/forfeit"');
    const page = await (await request('/matches/3/broadcast')).text();
    expect(page).toContain('Mes adresses OBS');
    expect(page).not.toContain('action="/matches/3/staff/broadcast/revoke"');
    expect(where(await act('broadcast/on-air', { on_air: 'yes' }))).toBe(
      '/matches/3/broadcast?staff=broadcast',
    );
    expect(await (await request('/matches/3/broadcast')).text()).toContain(
      'action="/matches/3/staff/broadcast/game"',
    );

    expect(
      revokeAccreditation(
        db,
        STAFF,
        { competitionId: competition.id, accreditationId: granted.accreditationId },
        3,
      ),
    ).toEqual({ ok: true });
    expect(await (await request('/matches/3')).text()).not.toContain('/matches/3/broadcast');
    expect((await request('/matches/3/broadcast')).status).toBe(403);
  });

  it('shows the match broadcast controls and OBS addresses to staff only', async () => {
    const { request, logIn, jar } = site();
    await logIn('/matches/3', 'code-lea');
    expect(await (await request('/matches/3/staff')).text()).toContain(
      'href="/matches/3/broadcast"',
    );
    const page = await (await request('/matches/3/broadcast')).text();
    expect(page).toContain('Diffusion');
    expect(page).toContain('action="/matches/3/staff/broadcast/on-air"');
    expect(page).toContain('Mes adresses OBS');
    expect(page).toContain('src="/static/share.js"');
    // The copy buttons' script is served (it was not, for the images page, before this check).
    expect((await request('/static/share.js')).status).toBe(200);
    expect(page).toContain('action="/matches/3/staff/broadcast/countdown"');
    expect(page).toContain('name="minutes" value="5"');
    expect(page).not.toContain('name="stop"');
    expect(page).toContain('name="caster_count"');
    expect(page).toContain('name="guest_camera_url"');
    expect(page).toContain('name="host_2_camera_url"');
    for (const scene of [
      'starting',
      'pause',
      'ending',
      'matchup',
      'veto',
      'maps',
      'ingame',
      'casters',
      'interview',
    ]) {
      expect(page).toContain('/overlay/1.');
      expect(page).toContain(`/${scene}`);
      // Each scene also has its beta address, with the animations, for every caster.
      expect(page).toMatch(new RegExp(`/overlay/1\\.[^"/]+/${scene}\\?beta=1"`));
    }

    jar.clear();
    await logIn('/matches/3', 'code-ana');
    const publicPage = await (await request('/matches/3')).text();
    expect(publicPage).not.toContain('/matches/3/broadcast');
    expect(publicPage).not.toContain('/overlay/');
    expect((await request('/matches/3/broadcast')).status).toBe(403);
  });

  it.each(['on-air', 'game', 'countdown', 'mvp', 'settings', 'renew', 'revoke'] as const)(
    'requires staff and CSRF for the broadcast %s POST',
    async (action) => {
      const { request, logIn, act, db } = site();
      await logIn('/matches/3', 'code-ana');
      expect((await act(`broadcast/${action}`)).status).toBe(403);
      expect(
        (
          await request(`/matches/3/staff/broadcast/${action}`, {
            method: 'POST',
            headers: {
              Origin: 'http://localhost:3000',
              'Content-Type': 'application/x-www-form-urlencoded',
            },
            body: new URLSearchParams(),
          })
        ).status,
      ).toBe(403);
      expect(
        db
          .select()
          .from(schema.auditLog)
          .all()
          .some((row) => row.action.startsWith('broadcast.')),
      ).toBe(false);
    },
  );

  it('ranks the players once a map has figures, and puts the one chosen on the MVP scene', async () => {
    const { db, request, logIn, act } = site();
    await logIn('/matches/3', 'code-lea');
    expect(await (await request('/matches/3/broadcast')).text()).toContain(
      'Le classement apparaît ici',
    );
    const players = playedMatch(db, 3, false);
    replayRounds(db, 3, players);
    const key = `p${String(players.a[0])}`;
    // Off the air, the figures are there and nothing can be put on a scene.
    const offAir = await (await request('/matches/3/broadcast')).text();
    expect(offAir).toContain('Inconnu');
    expect(offAir).not.toContain(`value="${key}"`);
    expect(offAir).not.toContain('secret-account');
    expect(where(await act('broadcast/mvp', { scope: 'map', game: '1', player: key }))).toContain(
      'staff_error=',
    );

    await act('broadcast/on-air', { on_air: 'yes' });
    const board = await (await request('/matches/3/broadcast')).text();
    const other = /name="player"\s+value="(x[0-9a-f]{16})"/.exec(board)?.[1] ?? '';
    const scene = async (name: string) => {
      const address = new RegExp(`/overlay/[^"/]+/${name}`).exec(board)?.[0] ?? '';
      return (await request(address)).text();
    };
    expect(await scene('mvp-map')).not.toContain('Inconnu');
    expect(await scene('mvp-map')).toContain('Ash');
    expect(where(await act('broadcast/mvp', { scope: 'map', game: '1', player: other }))).toBe(
      '/matches/3/broadcast?mvp=1',
    );
    const shown = await scene('mvp-map');
    expect(shown).toContain('Inconnu');
    expect(shown).toContain('SVP');
    expect(await scene('mvp-match')).not.toContain('Inconnu');
    // A click on the next map's score keeps the choice; going back to the MVP ends it.
    await act('broadcast/game', { game: '1', winner: 'a', score_a: '7', score_b: '3' });
    expect(await scene('mvp-map')).toContain('Inconnu');
    expect(await (await request('/matches/3/broadcast?mvp=1')).text()).toContain('Revenir au MVP');
    await act('broadcast/mvp', { scope: 'map', game: '1', reset: 'yes', player: other });
    expect(await scene('mvp-map')).not.toContain('Inconnu');
    expect(where(await act('broadcast/mvp', { scope: 'map', game: '1', player: 'x' }))).toContain(
      'staff_error=',
    );
    // The leaderboard is the casters' alone.
    expect(await (await request('/matches/3')).text()).not.toContain('broadcast-mvp');
  });

  it('lets staff set the stream’s events and casters test, sync and pause them', async () => {
    const { db, logIn, act, jar, request } = site();
    const competition = db.select().from(schema.competition).get();
    if (!competition) throw new Error('missing competition fixture');
    const events = () => readBroadcast(db, competition.id);
    const page = async () => (await request('/matches/3/broadcast')).text();
    await logIn('/matches/3', 'code-lea');
    // Off: staff see the settings, open, and no control yet.
    const off = await page();
    expect(off).toContain('id="events"');
    expect(off).toContain('Les événements sont désactivés pour cette ligue.');
    expect(off).toContain('action="/matches/3/staff/broadcast/events-settings"');
    expect(off).not.toContain('action="/matches/3/staff/broadcast/events-sync"');
    const kinds = Object.fromEntries(
      [
        'multi_kill',
        'clutch',
        'opening_kill',
        'trade',
        'round_won',
        'map_won',
        'series_won',
      ].flatMap((kind) => [
        [`kind_${kind}_on`, kind === 'trade' ? '' : 'on'],
        [`kind_${kind}_min`, '3'],
        [`kind_${kind}_form`, 'corner'],
      ]),
    );
    const settings = {
      enabled: 'on',
      gap_s: '20',
      per_round: '2',
      delay_s: '120',
      multi_kill_window_s: '',
      ...kinds,
      custom_0_title: 'Sponsorisé par X',
      custom_0_line: '',
      custom_0_form: 'corner',
      custom_0_trigger: 'every',
      custom_0_every: '20',
      custom_1_title: '',
    };
    expect(where(await act('broadcast/events-settings', settings))).toBe(
      '/matches/3/broadcast?staff=broadcast#events',
    );
    const saved = events().settings.events;
    expect(saved).toMatchObject({
      enabled: true,
      gap_s: 20,
      per_round: 2,
      multi_kill_window_s: null,
      kinds: { trade: { on: false }, clutch: { on: true, min: 3, form: 'corner' } },
      custom: [{ title: 'Sponsorisé par X', trigger: 'every', every_min: 20 }],
    });
    // A row keeps its ID when saved again.
    const id = saved.custom[0]?.id ?? '';
    await act('broadcast/events-settings', { ...settings, custom_0_id: id, custom_0_line: 'Y' });
    expect(events().settings.events.custom).toMatchObject([{ id, line: 'Y' }]);
    expect(where(await act('broadcast/events-settings', { ...settings, gap_s: '1' }))).toBe(
      '/matches/3/broadcast?staff_error=events_invalid#events',
    );
    const on = await page();
    expect(on).toContain('action="/matches/3/staff/broadcast/events-sync"');
    expect(on).toContain('Manches reçues : 0.');
    // The league's message has its button, and its row keeps its ID.
    expect(on).toContain(`name="custom" value="${id}"`);
    expect(on).toContain(`name="custom_0_id" value="${id}"`);
    expect(on).toContain('name="custom_1_title" value=""');
    await act('broadcast/events-preset', { preset: 'quiet' });
    expect(events().settings.events.gap_s).toBe(45);
    expect(where(await act('broadcast/events-test', { event: 'clutch', form: 'lower' }))).toBe(
      '/matches/3/broadcast?staff_error=not_on_air#events',
    );

    // A commentator: the casters' controls, never the settings.
    const player = db
      .insert(schema.player)
      .values({
        orgId: competition.orgId,
        slug: 'events-commentator',
        displayName: CASTER.displayName,
        discordUserId: CASTER.id,
        createdAt: 1,
      })
      .returning()
      .get();
    grantAccreditation(
      db,
      STAFF,
      { competitionId: competition.id, playerId: player.id, kind: 'commentator' },
      2,
    );
    jar.clear();
    await logIn('/matches/3', 'code-caster');
    await act('broadcast/on-air', { on_air: 'yes' });
    expect((await act('broadcast/events-preset', { preset: 'all' })).status).toBe(403);
    expect((await act('broadcast/events-settings', settings)).status).toBe(403);
    expect(where(await act('broadcast/events-test', { event: 'clutch', form: 'lower' }))).toBe(
      '/matches/3/broadcast?staff=broadcast#events',
    );
    await act('broadcast/events-nudge', { ms: '-2000' });
    await act('broadcast/events-pause', { paused: 'yes' });
    expect(where(await act('broadcast/events-nudge', { ms: '5000' }))).toBe(
      '/matches/3/broadcast?staff_error=events_invalid#events',
    );
    expect(events().live.events).toMatchObject({
      nudge_ms: -2000,
      paused: true,
      items: [{ kind: 'clutch', form: 'lower', player: 'Joueur' }],
    });
    expect((await act('broadcast/events-nope')).status).toBe(404);
    const theirs = await page();
    expect(theirs).toContain('En pause : aucun événement ne s’affiche.');
    expect(theirs).toContain('Ajusté de -2 s.');
    expect(theirs).toContain('action="/matches/3/staff/broadcast/events-test"');
    expect(theirs).not.toContain('events-settings');
    expect(theirs).not.toContain('events-preset');
  });

  it('audits on-air, live score, settings, link renewal and revocation POSTs', async () => {
    const { request, logIn, act, db } = site();
    await logIn('/matches/3', 'code-lea');
    expect(where(await act('broadcast/on-air', { on_air: 'yes' }))).toBe(
      '/matches/3/broadcast?staff=broadcast',
    );
    const competition = db.select().from(schema.competition).get();
    if (!competition) throw new Error('missing competition fixture');
    expect(readBroadcast(db, competition.id).matchId).toBe(3);

    expect(
      where(
        await act('broadcast/game', {
          game: '1',
          winner: 'a',
          score_a: '7',
          score_b: '5',
        }),
      ),
    ).toBe('/matches/3/broadcast');
    expect(readBroadcast(db, competition.id).live.games[0]).toMatchObject({
      winner: 'a',
      score_a: 7,
      score_b: 5,
    });

    expect(
      where(
        await act('broadcast/settings', {
          caster_count: '1',
          caster_0_name: 'Caster',
          caster_0_handle: '@caster',
          caster_0_camera_url: 'https://camera.test/view',
          guest_name: 'Invité',
          host_count: '0',
          show_maps: 'yes',
        }),
      ),
    ).toBe('/matches/3/broadcast?staff=broadcast');
    const savedSettings = readBroadcast(db, competition.id).settings;
    expect(savedSettings).toMatchObject({
      caster_count: 1,
      guest: { name: 'Invité' },
      show_maps: true,
    });
    expect(savedSettings.casters[0]).toMatchObject({
      name: 'Caster',
      handle: '@caster',
      camera_url: 'https://camera.test/view',
    });

    expect(where(await act('broadcast/countdown', { time: 'x' }))).toBe(
      '/matches/3/broadcast?staff_error=invalid_time',
    );
    expect(where(await act('broadcast/countdown', { minutes: '5' }))).toBe(
      '/matches/3/broadcast?staff=broadcast',
    );
    expect(readBroadcast(db, competition.id).settings.countdown_at).not.toBeNull();

    const ownPage = await (await request('/matches/3/broadcast')).text();
    expect(ownPage).toContain('name="stop"');
    // The map won shows as won, with its rounds and a way to undo it.
    expect(ownPage).toContain('aria-pressed="true"');
    expect(ownPage).toContain('value="7"');
    expect(ownPage).toContain('name="winner" value="none"');
    const oldToken = /\/overlay\/([1-9]\d{0,9}\.[A-Za-z0-9_-]{43})\/starting/.exec(ownPage)?.[1];
    expect(oldToken).toBeDefined();
    expect(where(await act('broadcast/renew'))).toBe('/matches/3/broadcast?staff=broadcast');
    const renewedPage = await (await request('/matches/3/broadcast')).text();
    const newToken = /\/overlay\/([1-9]\d{0,9}\.[A-Za-z0-9_-]{43})\/starting/.exec(
      renewedPage,
    )?.[1];
    expect(newToken).toBeDefined();
    expect(newToken).not.toBe(oldToken);

    const otherLink = myOverlayLink(
      db,
      OTHER_STAFF,
      { matchId: 3, renew: false },
      1_800_000_000_000,
    );
    if (!otherLink.ok) throw new Error(otherLink.error);
    const activePage = await (await request('/matches/3/broadcast')).text();
    expect(activePage).toContain('Autre staff');
    // Staff see whose addresses are active, never someone else's address itself.
    const linkIds = [...activePage.matchAll(/\/overlay\/([1-9]\d{0,9})\./g)].map((m) => m[1]);
    expect(linkIds.length).toBeGreaterThan(0);
    expect(linkIds.every((id) => id === newToken?.split('.')[0])).toBe(true);
    expect(activePage).toContain('/interview');
    expect(activePage).toContain('action="/matches/3/staff/broadcast/revoke"');
    expect(where(await act('broadcast/revoke', { link_id: String(otherLink.link.id) }))).toBe(
      '/matches/3/broadcast?staff=broadcast',
    );
    expect(overlayLinks(db, competition.id).some((link) => link.id === otherLink.link.id)).toBe(
      false,
    );
    expect(where(await act('broadcast/on-air', { on_air: 'no' }))).toBe(
      '/matches/3/broadcast?staff=broadcast',
    );
    expect(readBroadcast(db, competition.id).matchId).toBeNull();

    const actions = db
      .select()
      .from(schema.auditLog)
      .all()
      .map((row) => row.action);
    for (const action of [
      'broadcast.on_air',
      'broadcast.off_air',
      'broadcast.live',
      'broadcast.settings',
      'broadcast.link_create',
      'broadcast.link_renew',
      'broadcast.link_revoke',
    ])
      expect(actions).toContain(action);
  });

  // Staff reset a veto from the match page itself (M-59), once it has started.
  it('resets the veto from the panel, once it has started', async () => {
    const { request, logIn, post } = site();
    await logIn('/matches/3', 'code-lea');
    const before = await (await request('/matches/3/staff')).text();
    expect(before).toContain('href="/matches/3/veto"');
    expect(before).not.toContain('action="/matches/3/veto/reset"');
    await post('/matches/3/veto/start', {});
    const after = await (await request('/matches/3/staff')).text();
    expect(after).toContain('action="/matches/3/veto/reset"');
    expect(where(await post('/matches/3/veto/reset', { reason: 'Lancé trop tôt' }))).toBe(
      '/matches/3/veto?veto=reset',
    );
    expect(await (await request('/matches/3/staff')).text()).not.toContain(
      'action="/matches/3/veto/reset"',
    );
  });

  it('enters a result with its screenshot: it counts at once and is announced', async () => {
    const { logIn, enter, stored, gateway, evidence } = site();
    await logIn('/matches/3', 'code-lea');
    expect(where(await enter())).toBe('/matches/3/staff?staff=entered');
    expect(stored()?.status).toBe('validated');
    expect(evidence.files.size).toBe(1);
    expect(gateway.posted).toMatchObject([
      {
        channelId: RESULTS,
        message: { content: 'Résultat validé — Ligue 1, semaine 3 : Bravo 7–5 Charlie.' },
      },
    ]);
  });

  it('corrects a validated result, without a screenshot', async () => {
    const { request, logIn, enter, gateway } = site();
    await logIn('/matches/1', 'code-lea');
    expect(await (await request('/matches/1/staff')).text()).toContain('Corriger le résultat');
    expect(where(await enter({ score_a: '4', score_b: '7' }, null, 1))).toBe(
      '/matches/1/staff?staff=entered',
    );
    expect(gateway.posted[0]?.message.content).toBe(
      'Résultat corrigé — Ligue 1, semaine 1 : Alpha Esport 4–7 Bravo (au lieu de 7–4).',
    );
  });

  it('refuses an impossible score or a file that is not an image, and records nothing', async () => {
    const { logIn, enter, stored } = site();
    await logIn('/matches/3', 'code-lea');
    expect(where(await enter({ score_a: '7', score_b: '6' }))).toBe(
      '/matches/3/staff?staff_error=impossible_score',
    );
    const text = new File([new Uint8Array([1, 2, 3])], 'score.png', { type: 'image/png' });
    expect(where(await enter(undefined, text))).toBe(
      '/matches/3/staff?staff_error=invalid_screenshot',
    );
    expect(stored()?.status).toBe('scheduled');
  });

  it('validates or refuses the report waiting, named by its screenshot', async () => {
    const { request, logIn, jar, postFile, act, stored } = site();
    await logIn('/matches/3');
    await postFile('/matches/3/report', { score_a: '7', score_b: '5' }, { screenshot: png() });
    jar.clear();
    await logIn('/matches/3', 'code-lea');
    const page = await (await request('/matches/3/staff')).text();
    // The tab says first what waits, and links to it.
    expect(page).toContain('<a href="#st-report">Un signalement attend une décision du staff.</a>');
    const evidence = /name="evidence"\s+value="(\d+)"/.exec(page)?.[1] ?? '';
    expect(evidence).not.toBe('');
    expect(where(await act('reject', { evidence: '999' }))).toBe(
      '/matches/3/staff?staff_error=stale',
    );
    expect(where(await act('reject', { evidence }))).toBe('/matches/3/staff?staff=rejected');
    expect(stored()?.status).toBe('scheduled');
  });

  it('annuls a match only with a reason', async () => {
    const { logIn, act, stored } = site();
    await logIn('/matches/3', 'code-lea');
    expect(where(await act('void', { reason: ' ' }))).toBe(
      '/matches/3/staff?staff_error=reason_required',
    );
    expect(where(await act('void', { reason: 'Joueur non inscrit' }))).toBe(
      '/matches/3/staff?staff=voided',
    );
    expect(stored()?.status).toBe('void');
  });

  it('records a forfeit and announces it', async () => {
    const { logIn, act, stored, gateway } = site();
    await logIn('/matches/3', 'code-lea');
    expect(where(await act('forfeit', { side: 'both' }))).toBe('/matches/3/staff?staff=forfeited');
    expect(stored()?.status).toBe('forfeit');
    expect(gateway.posted[0]?.message.content).toContain('Aucune des deux équipes');
    expect(where(await act('forfeit', { side: 'a' }))).toBe(
      '/matches/3/staff?staff_error=wrong_status',
    );
  });

  it('records a forfeit that does not count, only with a reason', async () => {
    const { request, logIn, act, stored, db } = site();
    await logIn('/matches/3', 'code-lea');
    expect(await (await request('/matches/3/staff')).text()).toContain('name="uncounted"');
    expect(where(await act('forfeit', { side: 'both', uncounted: 'yes' }))).toBe(
      '/matches/3/staff?staff_error=reason_required',
    );
    expect(stored()?.status).toBe('scheduled');
    expect(
      where(
        await act('forfeit', {
          side: 'both',
          uncounted: 'yes',
          uncounted_reason: 'Match non joué en fin de saison',
        }),
      ),
    ).toBe('/matches/3/staff?staff=forfeited');
    expect(db.select().from(schema.game).all().at(-1)).toMatchObject({ forfeitCounts: false });
  });

  it('refuses everyone else, checked again on every POST', async () => {
    const { logIn, jar, enter, act, stored, setRoles, advance } = site();
    await logIn('/matches/3');
    expect((await enter()).status).toBe(403);
    expect((await act('forfeit', { side: 'a' })).status).toBe(403);
    expect((await act('cheat')).status).toBe(404);
    // A staff member whose role was removed in Discord, once the role cache has expired.
    jar.clear();
    await logIn('/matches/3', 'code-lea');
    setRoles([], LEA.id);
    advance(61_000);
    expect((await act('forfeit', { side: 'a' })).status).toBe(403);
    expect(stored()?.status).toBe('scheduled');
  });

  it('sets any time on a match to play, and announces it (3f-3)', async () => {
    const { request, logIn, act, stored, gateway } = site();
    await logIn('/matches/3', 'code-lea');
    expect(await (await request('/matches/3/staff')).text()).toContain(
      'action="/matches/3/staff/time"',
    );
    expect(await (await request('/matches/1/staff')).text()).not.toContain(
      'action="/matches/1/staff/time"',
    );
    // Paris time, outside the match's week: staff bend the deadlines.
    expect(where(await act('time', { date: '2026-12-20', time: '18:30' }))).toBe(
      '/matches/3/staff?staff=timed',
    );
    const at = Date.parse('2026-12-20T17:30:00Z');
    expect(stored()).toMatchObject({ scheduledAt: at, autoScheduled: false });
    expect(gateway.posted).toMatchObject([
      {
        channelId: SCHEDULE,
        message: {
          content: `Horaire fixé — Ligue 1, semaine 3 : Bravo – Charlie : <t:${String(at / 1000)}:F>.`,
        },
      },
    ]);
  });

  it.each([
    [{ date: '20/12/2026', time: '18:30' }, 3, 'invalid_date'],
    [{ date: '2026-12-20', time: '18h' }, 3, 'invalid_time'],
    [{ date: '2026-12-20', time: '18:30' }, 1, 'not_schedulable'],
  ])('refuses a time %j on match %i', async (fields, id, error) => {
    const { logIn, act } = site();
    await logIn('/matches/3', 'code-lea');
    expect(where(await act('time', fields, id))).toBe(
      `/matches/${String(id)}/staff?staff_error=${error}`,
    );
  });
});
