import { schema } from '@ligo/db';
import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { leagueDatabase } from '../testing.ts';
import { gameProfileOf, saveGameProfile } from './game-profile.ts';
import { ensurePlayer } from './players.ts';

// A player's account in each game, as they declare it on their own page (maintainer, 14 November
// 2026): in R6 their Ubisoft name and their profileID when they have it, in Valorant their Riot
// ID, and their rank, which they keep up to date themselves. Nothing is looked up elsewhere; an R6
// replay confirms the account later (M-23).

const ID = 'a1b2c3d4-0000-4000-8000-00000000000f';
const setup = () => {
  const db = leagueDatabase();
  const make = (n: number) =>
    ensurePlayer(
      db,
      { orgId: 1, discordUserId: `70000000000000000${String(n)}`, displayName: `P${String(n)}` },
      1,
    ).id;
  return { db, ana: make(1), ben: make(2) };
};

describe('saveGameProfile: R6', () => {
  it('creates the account, tidied, then changes it, with the time the rank changed', () => {
    const { db, ana } = setup();
    expect(gameProfileOf(db, ana, 'r6')).toBeNull();
    expect(
      saveGameProfile(
        db,
        ana,
        'r6',
        { name: ' Nivalem ', accountId: ID.toUpperCase(), rank: 'gold' },
        100,
      ),
    ).toEqual({ ok: true });
    expect(gameProfileOf(db, ana, 'r6')).toEqual({
      name: 'Nivalem',
      accountId: ID,
      rank: 'gold',
      rankUpdatedAt: 100,
      verified: false,
    });

    // A new name, the same rank: the rank's time does not move.
    saveGameProfile(db, ana, 'r6', { name: 'Nivalem.RCK', accountId: ID, rank: 'gold' }, 200);
    expect(gameProfileOf(db, ana, 'r6')).toMatchObject({
      name: 'Nivalem.RCK',
      rankUpdatedAt: 100,
    });
    saveGameProfile(db, ana, 'r6', { name: 'Nivalem.RCK', accountId: null, rank: 'emerald' }, 300);
    expect(gameProfileOf(db, ana, 'r6')).toMatchObject({
      accountId: null,
      rank: 'emerald',
      rankUpdatedAt: 300,
    });
    expect(db.select().from(schema.gameAccount).all()).toHaveLength(1);
    expect(db.select().from(schema.auditLog).all().at(-1)).toMatchObject({
      actorPlayerId: ana,
      action: 'player.game_profile',
      entity: 'player',
      entityId: String(ana),
      beforeJson: { title: 'r6', name: 'Nivalem.RCK', accountId: ID, rank: 'gold' },
      afterJson: { title: 'r6', name: 'Nivalem.RCK', accountId: null, rank: 'emerald' },
    });
  });

  it('refuses what the rules refuse, every field at once', () => {
    const { db, ana } = setup();
    expect(
      saveGameProfile(db, ana, 'r6', { name: 'a b', accountId: 'x', rank: 'wood' }, 1),
    ).toEqual({
      ok: false,
      errors: [
        { field: 'name', error: 'invalid_name' },
        { field: 'accountId', error: 'invalid_profile_id' },
        { field: 'rank', error: 'invalid_rank' },
      ],
    });
    expect(gameProfileOf(db, ana, 'r6')).toBeNull();
  });

  it('refuses a profileID another player declared', () => {
    const { db, ana, ben } = setup();
    saveGameProfile(db, ana, 'r6', { name: 'Nivalem', accountId: ID, rank: 'gold' }, 1);
    expect(saveGameProfile(db, ben, 'r6', { name: 'Ben', accountId: ID, rank: 'gold' }, 2)).toEqual(
      {
        ok: false,
        errors: [{ field: 'accountId', error: 'account_taken' }],
      },
    );
  });

  it('keeps a profileID a replay confirmed: only the name and the rank change', () => {
    const { db, ana } = setup();
    saveGameProfile(db, ana, 'r6', { name: 'Nivalem', accountId: ID, rank: 'gold' }, 1);
    db.update(schema.gameAccount)
      .set({ verified: true })
      .where(eq(schema.gameAccount.playerId, ana))
      .run();
    expect(
      saveGameProfile(db, ana, 'r6', { name: 'Nivalem', accountId: null, rank: 'gold' }, 2),
    ).toEqual({
      ok: false,
      errors: [{ field: 'accountId', error: 'profile_id_verified' }],
    });
    expect(
      saveGameProfile(db, ana, 'r6', { name: 'Niva', accountId: ID, rank: 'diamond' }, 3),
    ).toEqual({ ok: true });
    expect(gameProfileOf(db, ana, 'r6')).toMatchObject({ name: 'Niva', verified: true });
  });
});

describe('saveGameProfile: Valorant', () => {
  it('keeps the Riot ID as typed, and as the account’s key in lower case', () => {
    const { db, ana } = setup();
    expect(
      saveGameProfile(
        db,
        ana,
        'valorant',
        { name: ' Nivalem #EUW ', accountId: null, rank: 'ascendant' },
        1,
      ),
    ).toEqual({ ok: true });
    expect(gameProfileOf(db, ana, 'valorant')).toEqual({
      name: 'Nivalem#EUW',
      accountId: 'nivalem#euw',
      rank: 'ascendant',
      rankUpdatedAt: 1,
      verified: false,
    });
  });

  it('keeps each game’s account apart', () => {
    const { db, ana } = setup();
    saveGameProfile(db, ana, 'r6', { name: 'Nivalem', accountId: null, rank: 'gold' }, 1);
    saveGameProfile(db, ana, 'valorant', { name: 'Nivalem#EUW', accountId: null, rank: 'iron' }, 2);
    expect(gameProfileOf(db, ana, 'r6')).toMatchObject({ name: 'Nivalem', rank: 'gold' });
    expect(gameProfileOf(db, ana, 'valorant')).toMatchObject({ name: 'Nivalem#EUW', rank: 'iron' });
  });

  it('refuses a Riot ID another player declared, whatever its case, and a rank of another game', () => {
    const { db, ana, ben } = setup();
    saveGameProfile(db, ana, 'valorant', { name: 'Nivalem#EUW', accountId: null, rank: 'gold' }, 1);
    expect(
      saveGameProfile(
        db,
        ben,
        'valorant',
        { name: 'NIVALEM#euw', accountId: null, rank: 'gold' },
        2,
      ),
    ).toEqual({ ok: false, errors: [{ field: 'name', error: 'account_taken' }] });
    expect(
      saveGameProfile(
        db,
        ben,
        'valorant',
        { name: 'Ben#EUW', accountId: null, rank: 'champion' },
        3,
      ),
    ).toEqual({ ok: false, errors: [{ field: 'rank', error: 'invalid_rank' }] });
  });

  it('refuses a game Ligo does not describe', () => {
    const { db, ana } = setup();
    expect(
      saveGameProfile(db, ana, 'rocket_league', { name: 'Ana', accountId: null, rank: 'gold' }, 1),
    ).toEqual({ ok: false, errors: [{ field: 'title', error: 'unknown_game' }] });
  });
});
