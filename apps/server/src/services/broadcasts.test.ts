import { schema, type Db } from '@ligo/db';
import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { leagueDatabase, TEST_GUILD, TEST_STAFF_ROLE } from '../testing.ts';
import { grantAccreditation, revokeAccreditation } from './accreditations.ts';
import {
  currentGameOf,
  findOverlayLink,
  myOverlayLink,
  overlayAllowed,
  overlayLinks,
  overlayToken,
  putOnAir,
  readBroadcast,
  recordBroadcastGame,
  revokeOverlayLink,
  runningCountdown,
  setBroadcastCountdown,
  setBroadcastLive,
  setBroadcastSettings,
  type CountdownRequest,
} from './broadcasts.ts';
import type { Actor } from './permissions.ts';

// Stream overlays (design doc section 18; maintainer, 13 December 2026): league staff put a match
// on air, type the score shown on stream, and each get an address for OBS that works while they
// are still staff.

const STAFF: Actor = {
  guildId: TEST_GUILD,
  user: { id: '200000000000000001', displayName: 'Régie' },
  memberRoleIds: [TEST_STAFF_ROLE],
};
const OTHER_STAFF: Actor = { ...STAFF, user: { id: '200000000000000002', displayName: 'Autre' } };
const PLAYER: Actor = {
  ...STAFF,
  user: { id: '200000000000000003', displayName: 'Joueur' },
  memberRoleIds: [],
};
const SECRET = 'x'.repeat(48);
const MATCH = 3; // BRV v CHA, still to play
const OTHER_MATCH = 4; // Ligue 2's

function commentatorOf(db: Db) {
  const competition = db.select().from(schema.competition).get();
  if (!competition) throw new Error('no competition');
  const player = db
    .insert(schema.player)
    .values({
      orgId: competition.orgId,
      slug: 'broadcast-commentator',
      displayName: 'Commentator',
      discordUserId: '200000000000000004',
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
  return {
    actor: {
      guildId: TEST_GUILD,
      user: { id: player.discordUserId ?? '', displayName: player.displayName },
      memberRoleIds: [],
    } satisfies Actor,
    competitionId: competition.id,
    accreditationId: granted.accreditationId,
    playerId: player.id,
  };
}

function bo5(db: Db) {
  db.update(schema.match).set({ bestOf: 5 }).where(eq(schema.match.id, MATCH)).run();
}
const auditActions = (db: Db) =>
  db
    .select()
    .from(schema.auditLog)
    .all()
    .map((row) => row.action)
    .filter((action) => action.startsWith('broadcast.'));
const competitionId = (db: Db) => {
  const row = db.select().from(schema.competition).get();
  if (!row) throw new Error('no competition');
  return row.id;
};
let nonces = 0;
const nonce = () => `nonce-${String(++nonces)}`;

describe('the match on air', () => {
  it('is put on air and taken off by staff only, audited', () => {
    const db = leagueDatabase();
    expect(putOnAir(db, PLAYER, { matchId: MATCH, onAir: true }, 10)).toEqual({
      ok: false,
      error: 'not_staff',
    });
    expect(putOnAir(db, STAFF, { matchId: MATCH, onAir: true }, 10)).toEqual({ ok: true });
    expect(readBroadcast(db, competitionId(db)).matchId).toBe(MATCH);
    expect(putOnAir(db, STAFF, { matchId: OTHER_MATCH, onAir: false }, 11)).toEqual({
      ok: false,
      error: 'not_on_air',
    });
    expect(putOnAir(db, STAFF, { matchId: MATCH, onAir: false }, 12)).toEqual({ ok: true });
    expect(readBroadcast(db, competitionId(db)).matchId).toBeNull();
    expect(auditActions(db)).toEqual(['broadcast.on_air', 'broadcast.off_air']);
  });

  it('starts the live score again for another match', () => {
    const db = leagueDatabase();
    bo5(db);
    putOnAir(db, STAFF, { matchId: MATCH, onAir: true }, 10);
    const live = { games: [{ winner: 'a', score_a: 7, score_b: 5 }], current: 2 };
    expect(setBroadcastLive(db, STAFF, { matchId: MATCH, live }, 11)).toEqual({ ok: true });
    // Putting the same match on air again keeps its score.
    putOnAir(db, STAFF, { matchId: MATCH, onAir: true }, 12);
    expect(readBroadcast(db, competitionId(db)).live.current).toBe(2);
    putOnAir(db, STAFF, { matchId: OTHER_MATCH, onAir: true }, 13);
    expect(readBroadcast(db, competitionId(db)).live).toEqual({ games: [], current: 1 });
  });
});

describe('the live score', () => {
  it('is only for the match on air, and never more games than the series', () => {
    const db = leagueDatabase();
    const set = (live: unknown) => setBroadcastLive(db, STAFF, { matchId: MATCH, live }, 10);
    expect(set({ games: [], current: 1 })).toEqual({ ok: false, error: 'not_on_air' });
    putOnAir(db, STAFF, { matchId: MATCH, onAir: true }, 10);
    // A BO1 has one game.
    expect(set({ games: [{ winner: 'a' }, { winner: 'b' }], current: 1 })).toEqual({
      ok: false,
      error: 'invalid',
    });
    expect(set({ games: [], current: 2 })).toEqual({ ok: false, error: 'invalid' });
    expect(set({ games: [{ winner: 'c' }], current: 1 })).toEqual({ ok: false, error: 'invalid' });
    expect(set({ games: [{ winner: 'b', score_a: 3, score_b: 7 }], current: 1 })).toEqual({
      ok: true,
    });
    expect(readBroadcast(db, competitionId(db)).live.games[0]).toEqual({
      winner: 'b',
      score_a: 3,
      score_b: 7,
    });
    expect(setBroadcastLive(db, PLAYER, { matchId: MATCH, live: { games: [] } }, 11)).toEqual({
      ok: false,
      error: 'not_staff',
    });
  });

  it('records one map at a time, and moves on to the next map by itself', () => {
    const db = leagueDatabase();
    bo5(db);
    const record = (
      game: number,
      winner: unknown,
      scoreA: unknown = null,
      scoreB: unknown = null,
    ) => recordBroadcastGame(db, STAFF, { matchId: MATCH, game, winner, scoreA, scoreB }, 10);
    expect(record(1, 'a')).toEqual({ ok: false, error: 'not_on_air' });
    putOnAir(db, STAFF, { matchId: MATCH, onAir: true }, 10);
    expect(record(1, 'a', 7, 5)).toEqual({ ok: true });
    expect(readBroadcast(db, competitionId(db)).live).toEqual({
      games: [{ winner: 'a', score_a: 7, score_b: 5 }],
      current: 2,
    });
    // Rounds are optional; a map further on leaves the ones before it empty.
    expect(record(3, 'b')).toEqual({ ok: true });
    expect(readBroadcast(db, competitionId(db)).live).toEqual({
      games: [
        { winner: 'a', score_a: 7, score_b: 5 },
        { winner: null, score_a: null, score_b: null },
        { winner: 'b', score_a: null, score_b: null },
      ],
      current: 2,
    });
    // Undoing a click clears its winner and keeps the map where it was.
    expect(record(3, null)).toEqual({ ok: true });
    expect(readBroadcast(db, competitionId(db)).live.games[2]?.winner).toBeNull();
    expect(record(6, 'a')).toEqual({ ok: false, error: 'invalid' });
    expect(record(0, 'a')).toEqual({ ok: false, error: 'invalid' });
    expect(record(2, 'c')).toEqual({ ok: false, error: 'invalid' });
    expect(record(2, 'a', 100, 0)).toEqual({ ok: false, error: 'invalid' });
    expect(
      recordBroadcastGame(
        db,
        PLAYER,
        { matchId: MATCH, game: 2, winner: 'a', scoreA: null, scoreB: null },
        11,
      ),
    ).toEqual({ ok: false, error: 'not_staff' });
  });

  it('stays on the last map once a team has won the series', () => {
    expect(currentGameOf([], 5)).toBe(1);
    const won = (winner: 'a' | 'b' | null) => ({ winner, score_a: null, score_b: null });
    expect(currentGameOf([won('a'), won('b')], 5)).toBe(3);
    expect(currentGameOf([won('a'), won('a'), won('a')], 5)).toBe(3);
    expect(currentGameOf([won('a'), won('b'), won('a'), won('a')], 5)).toBe(4);
    expect(currentGameOf([won('b')], 1)).toBe(1);
    expect(currentGameOf([won(null), won('a')], 3)).toBe(1);
  });

  it('is never a result: the match keeps its status and score', () => {
    const db = leagueDatabase();
    putOnAir(db, STAFF, { matchId: MATCH, onAir: true }, 10);
    setBroadcastLive(db, STAFF, { matchId: MATCH, live: { games: [{ winner: 'a' }] } }, 11);
    const row = db.select().from(schema.match).where(eq(schema.match.id, MATCH)).get();
    expect(row?.status).toBe('scheduled');
  });
});

describe('the overlays’ settings', () => {
  it('keep names and https camera links, and refuse anything else', () => {
    const db = leagueDatabase();
    const settings = {
      caster_count: 2,
      casters: [{ name: 'Caster 1', handle: '@c1', camera_url: 'https://vdo.ninja/?view=abc' }],
    };
    expect(setBroadcastSettings(db, STAFF, { matchId: MATCH, settings }, 10)).toEqual({ ok: true });
    expect(readBroadcast(db, competitionId(db)).settings).toMatchObject({
      casters: [{ name: 'Caster 1', camera_url: 'https://vdo.ninja/?view=abc' }],
    });
    const bad = (patch: object) =>
      setBroadcastSettings(db, STAFF, { matchId: MATCH, settings: { ...settings, ...patch } }, 11);
    expect(bad({ casters: [{ name: 'x', camera_url: 'javascript:alert(1)' }] })).toEqual({
      ok: false,
      error: 'invalid',
    });
    expect(bad({ caster_count: 4 })).toEqual({ ok: false, error: 'invalid' });
    expect(setBroadcastSettings(db, PLAYER, { matchId: MATCH, settings }, 12)).toEqual({
      ok: false,
      error: 'not_staff',
    });
    expect(auditActions(db)).toEqual(['broadcast.settings']);
  });
});

describe('the scenes’ countdown', () => {
  it('runs for minutes or until a time, stops, and outlives a save of the settings', () => {
    const db = leagueDatabase();
    const now = Date.parse('2026-12-20T19:50:00Z'); // 20:50 in Paris
    const start = (countdown: CountdownRequest, actor = STAFF) =>
      setBroadcastCountdown(db, actor, { matchId: MATCH, countdown }, now);
    const end = () => readBroadcast(db, competitionId(db)).settings.countdown_at;

    expect(start({ minutes: 5 })).toEqual({ ok: true });
    expect(end()).toBe(now + 5 * 60_000);
    expect(start({ time: '21:00' })).toEqual({ ok: true });
    expect(end()).toBe(now + 10 * 60_000);

    const settings = { caster_count: 1, casters: [{ name: 'Alpha' }], countdown_at: 1 };
    expect(setBroadcastSettings(db, STAFF, { matchId: MATCH, settings }, now)).toEqual({
      ok: true,
    });
    expect(end()).toBe(now + 10 * 60_000);

    for (const countdown of [
      { minutes: 0 },
      { minutes: -1 },
      { minutes: 181 },
      { minutes: 1.5 },
      { time: '25:00' },
      { time: '' },
    ])
      expect(start(countdown)).toEqual({ ok: false, error: 'invalid' });
    expect(start('stop', PLAYER)).toEqual({ ok: false, error: 'not_staff' });
    expect(end()).toBe(now + 10 * 60_000);

    const ended = { countdown_at: now + 10 * 60_000 };
    expect(runningCountdown(ended, now)).toBe(now + 10 * 60_000);
    // Over, it stays over: it does not start again for the next day.
    expect(runningCountdown(ended, now + 10 * 60_000)).toBeNull();

    expect(start('stop')).toEqual({ ok: true });
    expect(end()).toBeNull();
    expect(readBroadcast(db, competitionId(db)).settings.casters[0]?.name).toBe('Alpha');
    expect(auditActions(db)).toEqual([
      'broadcast.countdown',
      'broadcast.countdown',
      'broadcast.settings',
      'broadcast.countdown',
    ]);
  });
});

describe('commentator broadcast access', () => {
  it('lets an active commentator operate broadcasts and use their link, but not revoke links', () => {
    const db = leagueDatabase();
    const commentator = commentatorOf(db);
    expect(putOnAir(db, commentator.actor, { matchId: MATCH, onAir: true }, 10)).toEqual({
      ok: true,
    });
    expect(
      setBroadcastLive(
        db,
        commentator.actor,
        { matchId: MATCH, live: { games: [{ winner: 'a', score_a: 7, score_b: 5 }], current: 1 } },
        11,
      ),
    ).toEqual({ ok: true });
    expect(
      setBroadcastSettings(db, commentator.actor, { matchId: MATCH, settings: {} }, 12),
    ).toEqual({ ok: true });

    const created = myOverlayLink(
      db,
      commentator.actor,
      { matchId: MATCH, renew: false },
      13,
      nonce,
    );
    if (!created.ok) throw new Error(created.error);
    const link = findOverlayLink(db, SECRET, overlayToken(SECRET, created.link));
    if (!link) throw new Error('no commentator overlay link');
    expect(overlayAllowed(db, commentator.actor, link)).toBe(true);
    expect(
      revokeOverlayLink(db, commentator.actor, { matchId: MATCH, linkId: created.link.id }, 14),
    ).toEqual({ ok: false, error: 'not_staff' });

    expect(
      revokeAccreditation(
        db,
        STAFF,
        { competitionId: commentator.competitionId, accreditationId: commentator.accreditationId },
        15,
      ),
    ).toEqual({ ok: true });
    expect(overlayAllowed(db, commentator.actor, link)).toBe(false);
    expect(putOnAir(db, commentator.actor, { matchId: MATCH, onAir: true }, 16)).toEqual({
      ok: false,
      error: 'not_staff',
    });
    expect(
      setBroadcastLive(db, commentator.actor, { matchId: MATCH, live: { games: [] } }, 17),
    ).toEqual({ ok: false, error: 'not_staff' });
    expect(
      setBroadcastSettings(db, commentator.actor, { matchId: MATCH, settings: {} }, 18),
    ).toEqual({ ok: false, error: 'not_staff' });
    expect(
      setBroadcastCountdown(db, commentator.actor, { matchId: MATCH, countdown: 'stop' }, 18),
    ).toEqual({ ok: false, error: 'not_staff' });
    expect(
      myOverlayLink(db, commentator.actor, { matchId: MATCH, renew: true }, 19, nonce),
    ).toEqual({ ok: false, error: 'not_staff' });
  });
});

describe('overlay addresses', () => {
  it('give each staff member one address, the same until renewed', () => {
    const db = leagueDatabase();
    const mine = (renew = false) => myOverlayLink(db, STAFF, { matchId: MATCH, renew }, 10, nonce);
    const first = mine();
    if (!first.ok) throw new Error(first.error);
    const again = mine();
    expect(again.ok && again.link.id).toBe(first.link.id);
    const renewed = mine(true);
    if (!renewed.ok) throw new Error(renewed.error);
    expect(renewed.link.id).not.toBe(first.link.id);
    // The old address stops working, the new one works.
    expect(findOverlayLink(db, SECRET, overlayToken(SECRET, first.link))).toBeNull();
    expect(findOverlayLink(db, SECRET, overlayToken(SECRET, renewed.link))?.id).toBe(
      renewed.link.id,
    );
    expect(myOverlayLink(db, PLAYER, { matchId: MATCH, renew: false }, 10, nonce)).toEqual({
      ok: false,
      error: 'not_staff',
    });
    expect(auditActions(db)).toEqual(['broadcast.link_create', 'broadcast.link_renew']);
  });

  it('refuse a tampered, unknown or other-secret address', () => {
    const db = leagueDatabase();
    const reply = myOverlayLink(db, STAFF, { matchId: MATCH, renew: false }, 10, nonce);
    if (!reply.ok) throw new Error(reply.error);
    const token = overlayToken(SECRET, reply.link);
    expect(findOverlayLink(db, SECRET, token)).toMatchObject({
      id: reply.link.id,
      owner: { name: 'Régie', discordUserId: STAFF.user.id },
    });
    const [id, mac = ''] = token.split('.');
    const flipped = `${mac[0] === 'A' ? 'B' : 'A'}${mac.slice(1)}`;
    expect(findOverlayLink(db, SECRET, `${String(id)}.${flipped}`)).toBeNull();
    expect(findOverlayLink(db, SECRET, `999.${mac}`)).toBeNull();
    expect(findOverlayLink(db, 'y'.repeat(48), token)).toBeNull();
    expect(findOverlayLink(db, SECRET, 'nonsense')).toBeNull();
    expect(findOverlayLink(db, SECRET, `${token}x`)).toBeNull();
  });

  it('are revoked by any staff member of the league, and listed while active', () => {
    const db = leagueDatabase();
    const reply = myOverlayLink(db, STAFF, { matchId: MATCH, renew: false }, 10, nonce);
    if (!reply.ok) throw new Error(reply.error);
    expect(overlayLinks(db, competitionId(db))).toEqual([
      { id: reply.link.id, name: 'Régie', createdAt: 10, nonce: reply.link.nonce },
    ]);
    expect(revokeOverlayLink(db, PLAYER, { matchId: MATCH, linkId: reply.link.id }, 11)).toEqual({
      ok: false,
      error: 'not_staff',
    });
    expect(
      revokeOverlayLink(db, OTHER_STAFF, { matchId: MATCH, linkId: reply.link.id }, 11),
    ).toEqual({ ok: true });
    expect(findOverlayLink(db, SECRET, overlayToken(SECRET, reply.link))).toBeNull();
    expect(overlayLinks(db, competitionId(db))).toEqual([]);
    expect(revokeOverlayLink(db, STAFF, { matchId: MATCH, linkId: reply.link.id }, 12)).toEqual({
      ok: false,
      error: 'not_found',
    });
  });

  it('work only while their owner is still the league’s staff', () => {
    const db = leagueDatabase();
    const reply = myOverlayLink(db, STAFF, { matchId: MATCH, renew: false }, 10, nonce);
    if (!reply.ok) throw new Error(reply.error);
    const link = findOverlayLink(db, SECRET, overlayToken(SECRET, reply.link));
    if (!link) throw new Error('no link');
    expect(overlayAllowed(db, STAFF, link)).toBe(true);
    // The staff role taken away in Discord: the same address stops working.
    expect(overlayAllowed(db, { ...STAFF, memberRoleIds: [] }, link)).toBe(false);
    expect(overlayAllowed(db, null, link)).toBe(false);
  });
});
