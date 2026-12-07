import { listLeagueMatches, reportScreenshots, schema } from '@ligo/db';
import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { fakeEvidenceStore } from '../assets/evidence-store.ts';
import { PNG_HEADER_FOR_TESTS } from '../assets/store.ts';
import { fakeGateway } from '../discord/testing.ts';
import { leagueDatabase, TEST_GUILD, TEST_STAFF_ROLE } from '../testing.ts';
import type { Actor } from './permissions.ts';
import { answerReport, checkReport, rejectResult, reportResult } from './reports.ts';
import { enterResult, recordResult } from './results.ts';
import { readScoreEntry } from './series.ts';
import { setTeamOwner } from './team-staff.ts';

// Results of a series (BO3, BO5; Coupe de France, maintainer, 2 December 2026): entered map by
// map, by the teams or by staff, checked as a whole, and stored as one game per map.

const { auditLog, game, leagueGuild, match } = schema;

const STAFF: Actor = {
  guildId: TEST_GUILD,
  user: { id: '222222222222222222', displayName: 'Léa Staff' },
  memberRoleIds: [TEST_STAFF_ROLE],
};
const member = (n: number): Actor => ({
  guildId: TEST_GUILD,
  user: { id: `70000000000000000${String(n)}`, displayName: `Member ${String(n)}` },
  memberRoleIds: [],
});
const BRAVO = member(1);
const CHARLIE = member(2);
const R6 = { win_at: 7, overtime_rounds: 3 };
/** A map's screenshot as the website uploads it: each map's own file. */
const shot = (n: number) => ({ data: new Uint8Array([...PNG_HEADER_FOR_TESTS, n]) });
const SHOTS = [shot(1), shot(2), shot(3)];
const TWO_NIL = [
  { a: 7, b: 3 },
  { a: 8, b: 6 },
];

/**
 * The test league with match 3, Bravo v Charlie, as a BO3 whose veto picked three maps; with
 * `vetoed: false`, one whose veto was not run on Ligo: its games have no map yet.
 */
function league({ vetoed = true } = {}) {
  const db = leagueDatabase();
  setTeamOwner(db, STAFF, { teamId: 2, member: BRAVO.user }, 100);
  setTeamOwner(db, STAFF, { teamId: 3, member: CHARLIE.user }, 100);
  db.update(leagueGuild).set({ alertsChannelId: '800000000000000001' }).run();
  db.update(match).set({ bestOf: 3 }).where(eq(match.id, 3)).run();
  if (vetoed) {
    db.insert(game)
      .values(
        ['Bank', 'Villa', 'Lair'].map((map, index) => ({
          matchId: 3,
          n: index + 1,
          map,
          bansJson: [],
        })),
      )
      .run();
  }
  const gateway = fakeGateway();
  const store = fakeEvidenceStore();
  const report = (
    maps: { a: number; b: number }[] | null,
    actor: Actor = BRAVO,
    screenshots: readonly ({ data: Uint8Array } | null)[] = SHOTS,
    mapNames: readonly (string | null)[] | null = null,
  ) =>
    reportResult(
      db,
      gateway,
      store,
      actor,
      { matchId: 3, scoreA: 0, scoreB: 0, maps, screenshot: null, screenshots, mapNames },
      () => ({ content: 'queue' }),
      9000,
    );
  const games = () =>
    db
      .select()
      .from(game)
      .where(eq(game.matchId, 3))
      .all()
      .map((row) => [row.n, row.map, row.scoreA, row.scoreB, row.status]);
  const found = () => listLeagueMatches(db, { matchId: 3 })[0];
  return { db, gateway, store, report, games, found };
}

describe('readScoreEntry', () => {
  it('reads a best of 1 as its rounds, and a series as its maps won', () => {
    expect(readScoreEntry({ bestOf: 1 }, R6, { scoreA: 7, scoreB: 5 })).toEqual({
      ok: true,
      score: { a: 7, b: 5 },
      maps: null,
    });
    expect(readScoreEntry({ bestOf: 3 }, R6, { scoreA: 0, scoreB: 0, maps: TWO_NIL })).toEqual({
      ok: true,
      score: { a: 2, b: 0 },
      maps: TWO_NIL,
    });
  });

  it('refuses a series without its maps, unfinished, or with an impossible map', () => {
    expect(readScoreEntry({ bestOf: 3 }, R6, { scoreA: 2, scoreB: 0 })).toEqual({
      ok: false,
      error: 'unsupported_series',
    });
    expect(
      readScoreEntry({ bestOf: 3 }, R6, { scoreA: 0, scoreB: 0, maps: TWO_NIL.slice(0, 1) }),
    ).toEqual({ ok: false, error: 'invalid_series' });
    expect(
      readScoreEntry({ bestOf: 3 }, R6, {
        scoreA: 0,
        scoreB: 0,
        maps: [
          { a: 7, b: 6 },
          { a: 7, b: 1 },
        ],
      }),
    ).toEqual({ ok: false, error: 'impossible_score', rule: R6 });
    expect(readScoreEntry({ bestOf: 1 }, R6, { scoreA: 7, scoreB: 6 })).toEqual({
      ok: false,
      error: 'impossible_score',
      rule: R6,
    });
    expect(readScoreEntry({ bestOf: 1 }, null, { scoreA: 4, scoreB: 4 })).toEqual({
      ok: false,
      error: 'invalid_score',
    });
  });
});

describe('a series reported by a team', () => {
  it('stores each map on its game, keeps the veto maps, and voids the map not played', async () => {
    const { report, games, found } = league();
    const reply = await report(TWO_NIL);
    expect(reply).toMatchObject({ ok: true, scoreA: 2, scoreB: 0 });
    expect(games()).toEqual([
      [1, 'Bank', 7, 3, 'pending'],
      [2, 'Villa', 8, 6, 'pending'],
      [3, 'Lair', 0, 0, 'void'],
    ]);
    expect(found()).toMatchObject({ status: 'reported', series: { a: 2, b: 0 } });
  });

  it('counts every map once the other team confirms', async () => {
    const { db, report, games, found } = league();
    const reply = await report([
      { a: 7, b: 3 },
      { a: 2, b: 7 },
      { a: 5, b: 7 },
    ]);
    if (!reply.ok) throw new Error(reply.error);
    expect(games().map((row) => row[4])).toEqual(['pending', 'pending', 'pending']);
    const answer = answerReport(
      db,
      CHARLIE,
      { matchId: 3, evidenceId: reply.evidenceId, action: 'confirm' },
      9500,
    );
    expect(answer).toMatchObject({ ok: true, status: 'validated' });
    expect(games().map((row) => row[4])).toEqual(['final', 'final', 'final']);
    expect(found()).toMatchObject({ status: 'validated', series: { a: 1, b: 2 } });
  });

  it('is refused when its maps do not finish the series, or without maps', () => {
    const { db } = league();
    const request = { matchId: 3, scoreA: 0, scoreB: 0, screenshot: null, screenshots: SHOTS };
    expect(checkReport(db, BRAVO, { ...request, maps: TWO_NIL.slice(0, 1) })).toEqual({
      ok: false,
      error: 'invalid_series',
    });
    expect(checkReport(db, BRAVO, request)).toEqual({ ok: false, error: 'unsupported_series' });
  });

  it('keeps one screenshot per map played, each on its map, and posts them all', async () => {
    const { db, gateway, store, report } = league();
    const reply = await report(TWO_NIL);
    if (!reply.ok) throw new Error(reply.error);
    const shots = reportScreenshots(db, 3);
    expect(shots.map((row) => [row.n, row.map, row.evidence.visibility])).toEqual([
      [1, 'Bank', 'teams'],
      [2, 'Villa', 'teams'],
    ]);
    // Map 1's row names the report: its buttons and its disputes.
    expect(reply.evidenceId).toBe(shots[0]?.evidence.id);
    expect(store.files.size).toBe(2);
    expect(reply.screenshots.map((file) => file.name)).toEqual([
      'score-3-map1.png',
      'score-3-map2.png',
    ]);
    expect(gateway.posted[0]?.message.files?.map((file) => file.name)).toEqual([
      'score-3-map1.png',
      'score-3-map2.png',
    ]);
  });

  it('is refused without the screenshot of a map played, or with a file that is not an image', async () => {
    const { db, store, report } = league();
    expect(await report(TWO_NIL, BRAVO, [shot(1)])).toEqual({
      ok: false,
      error: 'screenshot_required',
    });
    expect(await report(TWO_NIL, BRAVO, [shot(1), null, shot(3)])).toEqual({
      ok: false,
      error: 'screenshot_required',
    });
    const html = { data: new Uint8Array(Buffer.from('<!doctype html>')) };
    expect(await report(TWO_NIL, BRAVO, [shot(1), html])).toEqual({
      ok: false,
      error: 'invalid_screenshot',
    });
    expect(store.files.size).toBe(0);
    expect(db.select().from(schema.evidence).all()).toEqual([]);
  });

  it('needs no screenshot for a map not played', async () => {
    const { db, report } = league();
    expect(await report(TWO_NIL, BRAVO, [shot(1), shot(2), null])).toMatchObject({ ok: true });
    expect(reportScreenshots(db, 3)).toHaveLength(2);
  });

  it('voids every map when staff refuse the report', async () => {
    const { db, report, games } = league();
    await report(TWO_NIL);
    db.update(match).set({ status: 'disputed' }).where(eq(match.id, 3)).run();
    expect(rejectResult(db, STAFF, { matchId: 3 }, 9500)).toMatchObject({ ok: true });
    expect(games().map((row) => row[4])).toEqual(['void', 'void', 'void']);
    // A new report brings the maps back, names and all.
    await report(TWO_NIL, member(1));
    expect(games()).toEqual([
      [1, 'Bank', 7, 3, 'pending'],
      [2, 'Villa', 8, 6, 'pending'],
      [3, 'Lair', 0, 0, 'void'],
    ]);
  });
});

// A series whose veto was not run on Ligo has games without maps, and its replays cannot find
// their game: the team that reports names each map played, from the season's pool, and the
// other team's confirmation checks it as it checks the score (maintainer, 7 December 2026).
describe('a series whose maps the veto did not name', () => {
  it('takes each map played from the report, from the season’s pool', async () => {
    const { report, games } = league({ vetoed: false });
    const reply = await report(TWO_NIL, BRAVO, SHOTS, ['Bank', 'Villa', null]);
    expect(reply).toMatchObject({ ok: true });
    expect(games()).toEqual([
      [1, 'Bank', 7, 3, 'pending'],
      [2, 'Villa', 8, 6, 'pending'],
    ]);
  });

  it('is refused without the name of a map played, or with a map outside the pool', async () => {
    const { db, report, games } = league({ vetoed: false });
    expect(await report(TWO_NIL, BRAVO, SHOTS, ['Bank', null])).toEqual({
      ok: false,
      error: 'map_required',
    });
    expect(await report(TWO_NIL, BRAVO, SHOTS, null)).toEqual({ ok: false, error: 'map_required' });
    expect(await report(TWO_NIL, BRAVO, SHOTS, ['Bank', 'Atlantis'])).toEqual({
      ok: false,
      error: 'unknown_map',
    });
    expect(games()).toEqual([]);
    expect(db.select().from(schema.evidence).all()).toEqual([]);
  });

  it('keeps the maps the veto picked: a name sent for them is ignored', async () => {
    const { report, games } = league();
    await report(TWO_NIL, BRAVO, SHOTS, ['Chalet', 'Kafe Dostoyevsky']);
    expect(games().map((row) => row[1])).toEqual(['Bank', 'Villa', 'Lair']);
  });

  it('asks no name where the season has no map pool', async () => {
    const { db, report, games } = league({ vetoed: false });
    const row = db.select().from(schema.season).get();
    if (!row) throw new Error('No season');
    db.update(schema.season)
      .set({ settingsJson: { ...row.settingsJson, map_pool: [] } })
      .run();
    expect(await report(TWO_NIL)).toMatchObject({ ok: true });
    expect(games().map((row) => row[1])).toEqual([null, null]);
  });

  it('lets staff name the maps, optionally, when they enter the result', () => {
    const { db, games } = league({ vetoed: false });
    const entry = { matchId: 3, scoreA: 0, scoreB: 0, maps: TWO_NIL };
    expect(recordResult(db, STAFF, { ...entry, mapNames: ['Bank', 'Atlantis'] }, 9000)).toEqual({
      ok: false,
      error: 'unknown_map',
    });
    expect(recordResult(db, STAFF, { ...entry, mapNames: ['Bank', null] }, 9000)).toMatchObject({
      ok: true,
    });
    expect(games().map((row) => row[1])).toEqual(['Bank', null]);
  });
});

describe('a series entered by staff', () => {
  it('counts at once, map by map, and is audited with its maps', () => {
    const { db, games, found } = league();
    const reply = recordResult(
      db,
      STAFF,
      { matchId: 3, scoreA: 0, scoreB: 0, maps: TWO_NIL },
      9000,
    );
    expect(reply).toMatchObject({ ok: true, scoreA: 2, scoreB: 0, previous: null });
    expect(games()).toEqual([
      [1, 'Bank', 7, 3, 'final'],
      [2, 'Villa', 8, 6, 'final'],
      [3, 'Lair', 0, 0, 'void'],
    ]);
    expect(found()).toMatchObject({ status: 'validated', series: { a: 2, b: 0 } });
    expect(db.select().from(auditLog).all().at(-1)?.afterJson).toMatchObject({
      scoreA: 2,
      scoreB: 0,
      maps: TWO_NIL,
    });
  });

  it('corrects a series, naming the maps won before', () => {
    const { db, games } = league();
    recordResult(db, STAFF, { matchId: 3, scoreA: 0, scoreB: 0, maps: TWO_NIL }, 9000);
    const reply = recordResult(
      db,
      STAFF,
      {
        matchId: 3,
        scoreA: 0,
        scoreB: 0,
        maps: [
          { a: 7, b: 3 },
          { a: 3, b: 7 },
          { a: 8, b: 7 },
        ],
      },
      9500,
    );
    expect(reply).toMatchObject({
      ok: true,
      scoreA: 2,
      scoreB: 1,
      previous: { scoreA: 2, scoreB: 0 },
    });
    expect(games().map((row) => [row[2], row[3], row[4]])).toEqual([
      [7, 3, 'final'],
      [3, 7, 'final'],
      [8, 7, 'final'],
    ]);
  });

  it('keeps the screenshots staff attach, each on its map, for staff only', async () => {
    const { db } = league();
    const store = fakeEvidenceStore();
    const reply = await enterResult(
      db,
      store,
      STAFF,
      {
        matchId: 3,
        scoreA: 0,
        scoreB: 0,
        maps: TWO_NIL,
        screenshot: null,
        // Optional for staff: map 1's only here.
        screenshots: [new Uint8Array([...PNG_HEADER_FOR_TESTS, 1]), null],
      },
      9000,
    );
    expect(reply).toMatchObject({ ok: true });
    const first = db
      .select()
      .from(game)
      .where(eq(game.matchId, 3))
      .all()
      .find((row) => row.n === 1);
    const rows = db.select().from(schema.evidence).all();
    expect(rows.map((row) => [row.gameId, row.visibility])).toEqual([[first?.id, 'staff']]);
    expect(store.files.size).toBe(1);
  });

  it('refuses a series that is not over', () => {
    const { db } = league();
    expect(
      recordResult(db, STAFF, { matchId: 3, scoreA: 0, scoreB: 0, maps: TWO_NIL.slice(1) }, 9000),
    ).toEqual({ ok: false, error: 'invalid_series' });
  });
});
