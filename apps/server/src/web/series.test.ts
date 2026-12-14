import { schema } from '@ligo/db';
import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { PNG_HEADER_FOR_TESTS } from '../assets/store.ts';
import type { Actor } from '../services/permissions.ts';
import { setTeamOwner } from '../services/team-staff.ts';
import { leagueDatabase, TEST_GUILD, TEST_STAFF_ROLE } from '../testing.ts';
import { ANA, TEST_ORIGIN, testSite } from './testing.ts';

// A series on the match page (BO3, BO5; Coupe de France, maintainer, 2 December 2026): the
// teams report and staff enter the rounds of each map, the veto's maps named on each row.
// Match 3 is Bravo (side A, Ana's) v Charlie (side B, Ben's), made a BO3 here.

const LEA = { id: '222222222222222222', displayName: 'Léa Staff' };
const BEN = { id: '700000000000000002', displayName: 'Ben' };
const STAFF: Actor = { guildId: TEST_GUILD, user: LEA, memberRoleIds: [TEST_STAFF_ROLE] };
const PNG = new Uint8Array([...PNG_HEADER_FOR_TESTS, 1, 2, 3]);
const where = (response: Response) => response.headers.get('location');

/** With `vetoed: false`, the veto was not run on Ligo: the games have no map yet. */
function site({ vetoed = true } = {}) {
  const db = leagueDatabase();
  setTeamOwner(db, STAFF, { teamId: 2, member: ANA }, 100);
  setTeamOwner(db, STAFF, { teamId: 3, member: BEN }, 100);
  db.update(schema.leagueGuild).set({ alertsChannelId: '800000000000000001' }).run();
  db.update(schema.match).set({ bestOf: 3 }).where(eq(schema.match.id, 3)).run();
  if (vetoed) {
    db.insert(schema.game)
      .values(
        ['Bank', 'Villa', 'Lair'].map((map, i) => ({ matchId: 3, n: i + 1, map, bansJson: [] })),
      )
      .run();
  }
  const browser = testSite({ db, users: { 'code-ben': BEN, 'code-lea': LEA } });
  browser.setRoles([TEST_STAFF_ROLE], LEA.id);
  /**
   * A form with the maps typed, rows left empty as a player leaves them, and the screenshots of
   * the maps listed in `shots` (by default, each row typed).
   */
  const send = async (
    path: string,
    rows: [string, string][],
    shots: number[] = rows.flatMap(([a], index) => (a === '' ? [] : [index + 1])),
    names: string[] = [],
  ) => {
    const page = await (await browser.request('/me')).text();
    const body = new FormData();
    body.set('_csrf', /name="_csrf" value="([^"]+)"/.exec(page)?.[1] ?? '');
    for (const [a, b] of rows) {
      body.append('map_a[]', a);
      body.append('map_b[]', b);
    }
    for (const [index, name] of names.entries()) body.set(`map_name_${String(index + 1)}`, name);
    for (const n of shots) {
      const png = new Uint8Array([...PNG, n]);
      body.set(
        `screenshot_${String(n)}`,
        new File([png], `map${String(n)}.png`, { type: 'image/png' }),
      );
    }
    return browser.request(path, { method: 'POST', headers: { Origin: TEST_ORIGIN }, body });
  };
  const games = () =>
    db
      .select()
      .from(schema.game)
      .where(eq(schema.game.matchId, 3))
      .all()
      .map((row) => `${String(row.scoreA)}-${String(row.scoreB)} ${row.status}`);
  const status = () => db.select().from(schema.match).where(eq(schema.match.id, 3)).get()?.status;
  return { ...browser, send, games, status };
}

describe('a series on the match page', () => {
  it('asks a team for each map, named, and takes the maps played', async () => {
    const { request, logIn, send, games, status } = site();
    await logIn('/matches/3');
    const page = await (await request('/matches/3')).text();
    expect(page).toContain('Carte 1 · Bank');
    expect(page).toContain('Carte 3 · Lair');
    expect(page).toContain('name="map_a[]"');
    // One screenshot per map, on its row, instead of one for the whole series.
    expect(page).toContain('name="screenshot_1"');
    expect(page).toContain('name="screenshot_3"');
    expect(page).not.toContain('name="screenshot"');
    const reply = await send('/matches/3/report', [
      ['7', '3'],
      ['8', '6'],
      ['', ''],
    ]);
    expect(where(reply)).toBe('/matches/3?report=reported_unposted#result');
    expect(status()).toBe('reported');
    expect(games()).toEqual(['7-3 pending', '8-6 pending', '0-0 void']);
    // The report shows the maps won, and each map's screenshot.
    const reported = await (await request('/matches/3')).text();
    expect(reported).toContain('Bravo 2–0 Charlie');
    const shots = [...reported.matchAll(/<img\s+src="\/evidence\/(\d+)"/g)].map(
      (found) => found[1],
    );
    expect(shots).toHaveLength(2);
    for (const id of shots) {
      expect((await request(`/evidence/${id ?? ''}`)).status).toBe(200);
    }
  });

  it('refuses a report without the screenshot of a map played', async () => {
    const { logIn, send, status } = site();
    await logIn('/matches/3');
    const reply = await send(
      '/matches/3/report',
      [
        ['7', '3'],
        ['8', '6'],
        ['', ''],
      ],
      [1],
    );
    expect(where(reply)).toBe('/matches/3?report_error=screenshot_required#result');
    expect(status()).toBe('scheduled');
  });

  it('shows staff every screenshot once the series is validated', async () => {
    const { request, logIn, send, status } = site();
    await logIn('/matches/3');
    await send('/matches/3/report', [
      ['7', '3'],
      ['3', '7'],
      ['8', '6'],
    ]);
    await logIn('/matches/3', 'code-lea');
    // The staff queue shows the report with each map's screenshot.
    const queue = await (await request('/staff')).text();
    expect([...queue.matchAll(/<img\s+src="\/evidence\/(\d+)"/g)]).toHaveLength(3);
    const panel = await (await request('/matches/3/staff')).text();
    const evidence = /name="evidence"\s+value="(\d+)"/.exec(panel)?.[1] ?? '';
    const page = await request('/me');
    const csrf = /name="_csrf" value="([^"]+)"/.exec(await page.text())?.[1] ?? '';
    const decided = await request('/matches/3/staff/validate', {
      method: 'POST',
      headers: { Origin: TEST_ORIGIN },
      body: new URLSearchParams({ _csrf: csrf, evidence }),
    });
    expect(where(decided)).toBe('/matches/3/staff?staff=validated');
    expect(status()).toBe('validated');
    const staffPanel = /<section id="staff">[\s\S]*<\/section>/.exec(
      await (await request('/matches/3/staff')).text(),
    )?.[0];
    expect(staffPanel).toContain('Carte 1 · Bank');
    expect(staffPanel).toContain('Carte 3 · Lair');
    expect([...(staffPanel ?? '').matchAll(/<img\s+src="\/evidence\/(\d+)"/g)]).toHaveLength(3);
  });

  it('links each map played to its own stat grid, the map not played left out', async () => {
    const { request, logIn, send } = site();
    await logIn('/matches/3');
    await send('/matches/3/report', [
      ['7', '3'],
      ['8', '6'],
      ['', ''],
    ]);
    const page = await (await request('/matches/3')).text();
    expect(page).toContain('href="/matches/3/stats?game=1"');
    expect(page).toContain('href="/matches/3/stats?game=2"');
    expect(page).not.toContain('href="/matches/3/stats?game=3"');
    const grid = await (await request('/matches/3/stats?game=2')).text();
    expect(grid).toContain('Carte 2 (8–6) · Villa');
    expect(grid).not.toContain('?game=3');
  });

  it('refuses maps that do not finish the series', async () => {
    const { logIn, send, status } = site();
    await logIn('/matches/3');
    const reply = await send('/matches/3/report', [
      ['7', '3'],
      ['', ''],
      ['', ''],
    ]);
    expect(where(reply)).toBe('/matches/3?report_error=invalid_series#result');
    expect(status()).toBe('scheduled');
  });

  it('lets staff enter the series, which counts at once', async () => {
    const { db, request, logIn, send, games, status } = site();
    await logIn('/matches/3', 'code-lea');
    expect(await (await request('/matches/3/staff')).text()).toContain('Carte 2 · Villa');
    const reply = await send(
      '/matches/3/staff/result',
      [
        ['7', '3'],
        ['2', '7'],
        ['8', '7'],
      ],
      // Optional for staff: map 2's only.
      [2],
    );
    expect(where(reply)).toBe('/matches/3/staff?staff=entered');
    expect(status()).toBe('validated');
    expect(games()).toEqual(['7-3 final', '2-7 final', '8-7 final']);
    expect(db.select().from(schema.evidence).all()).toHaveLength(1);
  });
});

// A series whose veto was not run on Ligo: the team that reports names each map played, from
// the season's pool, so that the replays find their game (maintainer, 7 December 2026).
describe('a series whose maps the veto did not name', () => {
  it('asks the map of each row, from the pool, and keeps it on its game', async () => {
    const { db, request, logIn, send } = site({ vetoed: false });
    await logIn('/matches/3');
    const page = await (await request('/matches/3')).text();
    expect(page).toContain('name="map_name_1"');
    expect(page).toContain('name="map_name_3"');
    expect(page).toContain('<option value="Bank">Bank</option>');
    const rows: [string, string][] = [
      ['7', '3'],
      ['8', '6'],
      ['', ''],
    ];
    expect(where(await send('/matches/3/report', rows, [1, 2], ['Bank']))).toBe(
      '/matches/3?report_error=map_required#result',
    );
    expect(where(await send('/matches/3/report', rows, [1, 2], ['Bank', 'Atlantis']))).toBe(
      '/matches/3?report_error=unknown_map#result',
    );
    expect(where(await send('/matches/3/report', rows, [1, 2], ['Bank', 'Villa']))).toBe(
      '/matches/3?report=reported_unposted#result',
    );
    const maps = db
      .select()
      .from(schema.game)
      .where(eq(schema.game.matchId, 3))
      .all()
      .map((row) => row.map);
    expect(maps).toEqual(['Bank', 'Villa']);
  });

  it('asks no name for a map the veto picked', async () => {
    const { request, logIn } = site();
    await logIn('/matches/3');
    expect(await (await request('/matches/3')).text()).not.toContain('name="map_name_');
  });
});

// The veto of a series, shown once in its own order (M-59): BLAST's BO3 is four bans, a pick
// each, two bans and the decider (2025 rulebook, 5.1.3.2), not every ban by every map.
describe('a series’ veto on the match page', () => {
  it('lists the maps in the veto’s order, and each game its own pick', async () => {
    const { db, request } = site();
    const steps: [('a' | 'b') | null, 'ban' | 'pick' | 'decider', string, number | null][] = [
      ['a', 'ban', 'Chalet', null],
      ['b', 'ban', 'Clubhouse', null],
      ['a', 'ban', 'Border', null],
      ['b', 'ban', 'Fortress', null],
      ['a', 'pick', 'Bank', 1],
      ['b', 'pick', 'Villa', 2],
      ['a', 'ban', 'Kafe Dostoyevsky', null],
      ['b', 'ban', 'Nighthaven Labs', null],
      [null, 'decider', 'Lair', 3],
    ];
    db.insert(schema.vetoStep)
      .values(
        steps.map(([side, action, map, gameN], seq) => ({
          matchId: 3,
          seq,
          side,
          action,
          map,
          gameN,
          at: 1,
        })),
      )
      .run();
    const page = await (await request('/matches/3/veto')).text();
    const panel = /<h2>Veto<\/h2>[\s\S]*?<\/ol>/.exec(page)?.[0] ?? '';
    const maps = [...panel.matchAll(/class="vm-map">([^<]+)<|<strong>([^<]+)<\/strong/g)].map(
      (found) => found[1] ?? found[2],
    );
    expect(maps).toEqual([
      'Chalet',
      'Clubhouse',
      'Border',
      'Fortress',
      'Bank',
      'Villa',
      'Kafe Dostoyevsky',
      'Nighthaven Labs',
      'Lair',
    ]);
    expect(panel).toContain('carte 1, choix de Bravo');
    expect(panel).toContain('carte 2, choix de Charlie');
    expect(panel).toContain('carte 3, décisive');
    // The bans appear once, in the Veto tab; the summary shows each game its own pick only.
    expect(page.match(/class="vm-map">Chalet</g)).toHaveLength(1);
    const summary = await (await request('/matches/3')).text();
    expect(summary).not.toContain('class="vm-map">Chalet<');
  });
});
