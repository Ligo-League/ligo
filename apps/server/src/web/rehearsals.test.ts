import { schema } from '@ligo/db';
import { describe, expect, it } from 'vitest';
import { grantAccreditation } from '../services/accreditations.ts';
import { readBroadcast } from '../services/broadcasts.ts';
import type { Actor } from '../services/permissions.ts';
import { myRehearsal } from '../services/rehearsals.ts';
import { setStreamEventSettings } from '../services/stream-events.ts';
import { leagueDatabase, TEST_GUILD, TEST_STAFF_ROLE } from '../testing.ts';
import { testSite } from './testing.ts';

// A caster's rehearsal page (maintainer, 13 December 2026): `/matches/:id/rehearsal`, for league
// staff and accredited commentators, with a made-up match on their own rehearsal scenes.
// In leagueDatabase(): match 3 is Bravo v Charlie, a BO1 still to play.

const LEA = { id: '222222222222222222', displayName: 'Léa Staff' };
const CASTER = { id: '700000000000000020', displayName: 'Caster' };
const STAFF: Actor = { guildId: TEST_GUILD, user: LEA, memberRoleIds: [TEST_STAFF_ROLE] };

function site() {
  const db = leagueDatabase();
  const browser = testSite({ db, users: { 'code-lea': LEA, 'code-caster': CASTER } });
  browser.setRoles([TEST_STAFF_ROLE], LEA.id);
  const act = (action: string, fields: Record<string, string> = {}) =>
    browser.post(`/matches/3/rehearsal/${action}`, fields);
  return { ...browser, db, act };
}
const where = (response: Response) => response.headers.get('location');
const teamIds = (page: string) =>
  [...page.matchAll(/<option value="(\d+)"/g)].map((match) => match[1] ?? '');

describe('the rehearsal page', () => {
  it('is linked from the broadcast page, and for staff and commentators only', async () => {
    const { db, request, logIn, jar } = site();
    await logIn('/matches/3/broadcast', 'code-lea');
    expect(await (await request('/matches/3/broadcast')).text()).toContain(
      'href="/matches/3/rehearsal"',
    );
    const page = await (await request('/matches/3/rehearsal')).text();
    expect(page).toContain('Répétition');
    expect(page).toContain('action="/matches/3/rehearsal/start"');
    // Not started: no veto or score yet, but the rehearsal scenes' addresses already.
    expect(page).not.toContain('action="/matches/3/rehearsal/step"');
    expect(page).toMatch(/\/overlay\/[1-9]\d*\.[A-Za-z0-9_-]{43}\/rehearsal\/veto/);
    expect(page).not.toContain('/staff/broadcast/renew');

    const competition = db.select().from(schema.competition).get();
    if (!competition) throw new Error('missing competition fixture');
    const caster = db
      .insert(schema.player)
      .values({
        orgId: competition.orgId,
        slug: 'rehearsal-caster',
        displayName: CASTER.displayName,
        discordUserId: CASTER.id,
        createdAt: 1,
      })
      .returning()
      .get();
    jar.clear();
    await logIn('/matches/3/rehearsal', 'code-caster');
    expect((await request('/matches/3/rehearsal')).status).toBe(403);
    grantAccreditation(
      db,
      STAFF,
      { competitionId: competition.id, playerId: caster.id, kind: 'commentator' },
      2,
    );
    expect((await request('/matches/3/rehearsal')).status).toBe(200);
  });

  it('plays a veto for both teams and a score, never the match’s or the league’s', async () => {
    const { db, request, logIn, act } = site();
    await logIn('/matches/3/rehearsal', 'code-lea');
    const page = await (await request('/matches/3/rehearsal')).text();
    const [a, b] = teamIds(page);
    if (!a || !b) throw new Error('no teams');
    expect(where(await act('start', { team_a: a, team_b: a, best_of: '1' }))).toBe(
      '/matches/3/rehearsal?rehearsal_error=invalid',
    );
    expect(where(await act('start', { team_a: a, team_b: b, best_of: '1' }))).toBe(
      '/matches/3/rehearsal?rehearsal=started',
    );

    const started = await (await request('/matches/3/rehearsal')).text();
    expect(started).toContain('action="/matches/3/rehearsal/step"');
    expect(started).toContain('action="/matches/3/rehearsal/game"');
    expect(started).toContain('action="/matches/3/rehearsal/settings"');
    expect(started).not.toContain('/staff/broadcast/on-air');

    expect(where(await act('step', { step: '0', choice: 'Bank' }))).toBe('/matches/3/rehearsal');
    expect(where(await act('step', { step: '0', choice: 'Chalet' }))).toBe(
      '/matches/3/rehearsal?rehearsal_error=stale',
    );
    const after = await (await request('/matches/3/rehearsal')).text();
    expect(after).toMatch(/bannit Bank/);

    expect(where(await act('game', { game: '1', winner: 'b', score_a: '3', score_b: '7' }))).toBe(
      '/matches/3/rehearsal',
    );
    expect(
      where(await act('settings', { caster_count: '1', caster_0_name: 'Essai', host_count: '0' })),
    ).toBe('/matches/3/rehearsal?rehearsal=settings');

    expect(where(await act('countdown', { time: 'x' }))).toBe(
      '/matches/3/rehearsal?rehearsal_error=invalid',
    );
    expect(where(await act('countdown', { minutes: '10' }))).toBe('/matches/3/rehearsal');
    const counting = await (await request('/matches/3/rehearsal')).text();
    expect(counting).toContain('name="stop"');

    const competition = db.select().from(schema.competition).get();
    if (!competition) throw new Error('missing competition fixture');
    const league = readBroadcast(db, competition.id);
    expect(league.matchId).toBeNull();
    expect(league.live.games).toEqual([]);
    expect(league.settings.casters).toEqual([]);
    expect(league.settings.countdown_at).toBeNull();
    expect(db.select().from(schema.vetoStep).all()).toEqual([]);
  });

  it('shows made-up players on the rehearsal’s MVP scenes, and the one chosen', async () => {
    const { request, logIn, act } = site();
    await logIn('/matches/3/rehearsal', 'code-lea');
    const before = await (await request('/matches/3/rehearsal')).text();
    const [a = '', b = ''] = teamIds(before);
    await act('start', { team_a: a, team_b: b, best_of: '3' });
    await act('game', { game: '1', winner: 'a', score_a: '7', score_b: '4' });
    const page = await (await request('/matches/3/rehearsal')).text();
    expect(page.match(/name="player"/g)).toHaveLength(9);
    const address = /\/overlay\/[^"/]+\/rehearsal\/mvp-map/.exec(page)?.[0] ?? '';
    const name = async () =>
      /class="mvp-name">([^<]*)</.exec(await (await request(address)).text())?.[1];
    const first = await name();
    const other = /name="player"\s+value="(r[ab]\d)"/.exec(page)?.[1] ?? '';
    expect(where(await act('mvp', { scope: 'map', game: '1', player: other }))).toBe(
      '/matches/3/rehearsal?mvp=1',
    );
    expect(await name()).not.toBe(first);
    await act('mvp', { scope: 'map', game: '1', reset: 'yes' });
    expect(await name()).toBe(first);
  });

  it('lets a caster test and pause the events on their own rehearsal, never set them', async () => {
    const { db, request, logIn, act } = site();
    await logIn('/matches/3/rehearsal', 'code-lea');
    expect(where(await act('events-test', { event: 'multi_kill', form: 'lower' }))).toBe(
      '/matches/3/rehearsal?rehearsal_error=events_off#events',
    );
    expect(
      setStreamEventSettings(db, STAFF, { matchId: 3, settings: { enabled: true } }, 1),
    ).toEqual({ ok: true });
    expect(where(await act('events-test', { event: 'multi_kill', form: 'lower' }))).toBe(
      '/matches/3/rehearsal?rehearsal_error=no_rehearsal#events',
    );
    const [a, b] = teamIds(await (await request('/matches/3/rehearsal')).text());
    await act('start', { team_a: a ?? '', team_b: b ?? '', best_of: '1' });
    expect(where(await act('events-test', { event: 'multi_kill', form: 'lower' }))).toBe(
      '/matches/3/rehearsal#events',
    );
    expect(where(await act('events-pause', { paused: 'yes' }))).toBe('/matches/3/rehearsal#events');
    const page = await (await request('/matches/3/rehearsal')).text();
    expect(page).toContain('action="/matches/3/rehearsal/events-sync"');
    expect(page).not.toContain('events-settings');
    const competition = db.select().from(schema.competition).get();
    const mine = myRehearsal(db, STAFF, 3);
    expect(mine.ok && mine.rehearsal?.live.events).toMatchObject({
      paused: true,
      items: [{ level: 5 }],
    });
    // The match on air's events are another's: none of it reaches them.
    expect(readBroadcast(db, competition?.id ?? 0).live.events).toBeUndefined();
    for (const action of ['events-settings', 'events-preset'])
      expect((await act(action, { preset: 'all' })).status).toBe(404);
  });

  it('requires staff or a commentator, and CSRF, for every POST', async () => {
    const { request, logIn, act } = site();
    await logIn('/matches/3/rehearsal', 'code-caster');
    for (const action of ['start', 'step', 'game', 'countdown', 'mvp', 'settings']) {
      expect((await act(action)).status).toBe(403);
    }
    const noToken = await request('/matches/3/rehearsal/start', {
      method: 'POST',
      headers: {
        Origin: 'http://localhost:3000',
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: new URLSearchParams(),
    });
    expect(noToken.status).toBe(403);
    expect((await act('nope')).status).toBe(404);
  });
});
