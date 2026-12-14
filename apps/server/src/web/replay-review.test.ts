import { addReplayAlert, schema } from '@ligo/db';
import { fakeObjectStore } from '@ligo/storage';
import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import type { Actor } from '../services/permissions.ts';
import { setTeamOwner } from '../services/team-staff.ts';
import { leagueDatabase, playedMatch, TEST_GUILD, TEST_STAFF_ROLE } from '../testing.ts';
import { ANA, testSite } from './testing.ts';

// The staff's replay review page (5-11): each game's stitch plan, the lobbies and their files,
// the alerts; staff apply a plan the checks left to them, hand it back, set a lobby aside, and
// say who called a re-host. Match 3 is Bravo (Ana's) v Charlie, reported 7–5, with one lobby.

const LEA = { id: '222222222222222222', displayName: 'Léa Staff' };
const STAFF: Actor = { guildId: TEST_GUILD, user: LEA, memberRoleIds: [TEST_STAFF_ROLE] };

function site() {
  const db = leagueDatabase();
  setTeamOwner(db, STAFF, { teamId: 2, member: ANA }, 100);
  const browser = testSite({
    db,
    users: { 'code-lea': LEA },
    replays: { objects: fakeObjectStore(), parserVersion: null, uploadOrigin: null },
  });
  const players = playedMatch(db, 3, false);
  db.update(schema.match).set({ status: 'reported' }).where(eq(schema.match.id, 3)).run();
  const game = db.select().from(schema.game).where(eq(schema.game.matchId, 3)).get();
  const segment = db.select().from(schema.replaySegment).get();
  if (!game || !segment) throw new Error('no game');
  db.update(schema.game)
    .set({
      scoreA: 7,
      scoreB: 5,
      stitchStatus: 'needs_review',
      stitchChecksJson: [{ code: 'reported_score', ok: false }],
    })
    .where(eq(schema.game.id, game.id))
    .run();
  // One counted round, won by Bravo's side, where its first player made two kills.
  db.insert(schema.gameRound)
    .values({
      gameId: game.id,
      n: 1,
      kind: 'replay',
      segmentId: segment.id,
      localN: 0,
      winnerSide: 'a',
    })
    .run();
  db.insert(schema.roundPlayer)
    .values({
      segmentId: segment.id,
      localN: 0,
      idx: 0,
      account: 'm3a1',
      playerId: players.a[0] ?? null,
      name: 'm3a1',
      sideIdx: 0,
      kills: 2,
      died: false,
      assists: 0,
      headshots: 1,
      openingKill: true,
      openingDeath: false,
      tradeKills: 0,
      traded: false,
      survived: true,
      left: false,
      kost: true,
      clutchVs: 0,
      clutchWon: false,
    })
    .run();
  addReplayAlert(
    db,
    {
      matchId: 3,
      key: 'needs_review:1',
      kind: 'needs_review',
      details: { game: 1, issue: 'reported_score' },
    },
    5,
  );
  const act = (fields: Record<string, string>) => browser.post('/matches/3/staff/replays', fields);
  const stored = () => db.select().from(schema.game).where(eq(schema.game.id, game.id)).get();
  return { ...browser, db, players, game, segment, act, stored };
}
const where = (response: Response) => response.headers.get('location');

describe('the replay review page', () => {
  it('is for league staff only', async () => {
    const { request, logIn, setRoles } = site();
    await logIn('/matches/3/staff/replays');
    expect((await request('/matches/3/staff/replays')).status).toBe(403);
    setRoles([TEST_STAFF_ROLE], LEA.id);
    await logIn('/matches/3/staff/replays', 'code-lea');
    const page = await (await request('/matches/3/staff/replays')).text();
    expect(page).toContain('À vérifier par le staff');
    expect(page).toContain('le score diffère du score déclaré');
    expect(page).toContain('lobby-3');
    expect(page).toContain('Score déclaré : 7–5 · d&#39;après les replays : 1–0');
    expect(await (await request('/matches/3/staff')).text()).toContain('/matches/3/staff/replays');
  });

  it('applies a plan into replay stats, then hands it back to Ligo', async () => {
    const { db, logIn, setRoles, act, stored, game, players } = site();
    setRoles([TEST_STAFF_ROLE], LEA.id);
    await logIn('/matches/3/staff/replays', 'code-lea');
    const applied = await act({ action: 'apply', game: String(game.id) });
    expect(where(applied)).toBe('/matches/3/staff/replays?done=applied');
    expect(stored()).toMatchObject({ stitchStatus: 'staff', statsSource: 'replay' });
    const kills = db
      .select()
      .from(schema.stat)
      .where(eq(schema.stat.playerId, players.a[0] ?? 0))
      .all()
      .find((row) => row.metric === 'kills');
    expect(kills).toMatchObject({ value: 2, source: 'replay', verified: true });
    expect(where(await act({ action: 'apply', game: String(game.id) }))).toBe(
      '/matches/3/staff/replays?error=wrong_status',
    );

    const reset = await act({ action: 'reset', game: String(game.id) });
    expect(where(reset)).toBe('/matches/3/staff/replays?done=reset');
    expect(stored()).toMatchObject({ stitchStatus: 'none', statsSource: 'none' });
    expect(db.select().from(schema.stat).all()).toEqual([]);
    expect(
      db
        .select()
        .from(schema.job)
        .all()
        .map((job) => job.kind),
    ).toEqual(['stitch_game']);
    expect(
      db
        .select({ action: schema.auditLog.action })
        .from(schema.auditLog)
        .where(eq(schema.auditLog.entity, 'game'))
        .all(),
    ).toEqual([{ action: 'game.stitch_apply' }, { action: 'game.stitch_reset' }]);
  });

  it('sets a lobby aside, takes it back, and records who called its re-host', async () => {
    const { db, logIn, setRoles, act, segment } = site();
    setRoles([TEST_STAFF_ROLE], LEA.id);
    await logIn('/matches/3/staff/replays', 'code-lea');
    const lobby = () =>
      db.select().from(schema.replaySegment).where(eq(schema.replaySegment.id, segment.id)).get();
    await act({ action: 'ignore', segment: String(segment.id) });
    expect(lobby()).toMatchObject({ status: 'ignored', gameId: null });
    await act({ action: 'restore', segment: String(segment.id) });
    expect(lobby()).toMatchObject({ status: 'unassigned', issue: null });
    await act({ action: 'called_by', segment: String(segment.id), side: 'b' });
    expect(lobby()?.rehostCalledBy).toBe('b');
    // Each change stitches again; the queue keeps one stitch waiting for the match.
    expect(db.select().from(schema.job).all()).toHaveLength(1);
    // Read again with the current build: the worker's job, audited.
    expect(where(await act({ action: 'reparse' }))).toBe('/matches/3/staff/replays?done=reparsed');
    expect(
      db
        .select()
        .from(schema.job)
        .all()
        .map((job) => job.kind),
    ).toEqual(['stitch_game', 'reparse_game']);
    expect(where(await act({ action: 'ignore', segment: '999' }))).toBe(
      '/matches/3/staff/replays?error=not_found',
    );
  });

  it('shows each counted round’s winner on the match page once the result counts', async () => {
    const { db, request, stored } = site();
    db.update(schema.game).set({ stitchStatus: 'auto' }).run();
    db.update(schema.match).set({ status: 'validated' }).where(eq(schema.match.id, 3)).run();
    expect(stored()?.stitchStatus).toBe('auto');
    expect(await (await request('/matches/3')).text()).toContain('Manches : BRV');
  });
});
