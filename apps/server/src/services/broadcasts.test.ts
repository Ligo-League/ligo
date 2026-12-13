import { schema, type Db } from '@ligo/db';
import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { leagueDatabase, TEST_GUILD, TEST_STAFF_ROLE } from '../testing.ts';
import { grantAccreditation, revokeAccreditation } from './accreditations.ts';
import {
  findOverlayLink,
  myOverlayLink,
  overlayAllowed,
  overlayLinks,
  overlayToken,
  putOnAir,
  readBroadcast,
  revokeOverlayLink,
  setBroadcastLive,
  setBroadcastSettings,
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
      countdown_to: '20:30',
      caster_count: 2,
      casters: [{ name: 'Caster 1', handle: '@c1', camera_url: 'https://vdo.ninja/?view=abc' }],
    };
    expect(setBroadcastSettings(db, STAFF, { matchId: MATCH, settings }, 10)).toEqual({ ok: true });
    expect(readBroadcast(db, competitionId(db)).settings).toMatchObject({
      countdown_to: '20:30',
      casters: [{ name: 'Caster 1', camera_url: 'https://vdo.ninja/?view=abc' }],
    });
    const bad = (patch: object) =>
      setBroadcastSettings(db, STAFF, { matchId: MATCH, settings: { ...settings, ...patch } }, 11);
    expect(bad({ casters: [{ name: 'x', camera_url: 'javascript:alert(1)' }] })).toEqual({
      ok: false,
      error: 'invalid',
    });
    expect(bad({ countdown_to: '25:00' })).toEqual({ ok: false, error: 'invalid' });
    expect(bad({ caster_count: 4 })).toEqual({ ok: false, error: 'invalid' });
    expect(setBroadcastSettings(db, PLAYER, { matchId: MATCH, settings }, 12)).toEqual({
      ok: false,
      error: 'not_staff',
    });
    expect(auditActions(db)).toEqual(['broadcast.settings']);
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
