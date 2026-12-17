import { mvpSettingsSchema } from '@ligo/core';
import { schema, type BroadcastLive } from '@ligo/db';
import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { leagueDatabase, playedMatch, replayRounds } from '../testing.ts';
import {
  matchFacts,
  matchMvp,
  mvpShown,
  rehearsalFacts,
  withMvpChoice,
  type GameFacts,
} from './match-mvp.ts';

// The casters' leaderboard and the MVP scenes (maintainer, 17 December 2026).

const WEIGHTS = mvpSettingsSchema.parse({});
type Winner = 'a' | 'b' | null;

const liveOf = (...winners: Winner[]): BroadcastLive => ({
  games: winners.map((winner) => ({ winner, score_a: null, score_b: null })),
  current: 1,
});

/** A map where each player has only kills, deaths and an operator a side. */
function map(n: number, kills: Record<string, number>, operator = 'Ace'): GameFacts {
  return {
    n,
    map: 'Bank',
    rounds: 10,
    players: Object.entries(kills).map(([key, count]) => ({
      key,
      side: key.startsWith('a') ? 'a' : 'b',
      name: key,
      totals: { rounds_played: 10, kills: count, deaths: 5 },
      attack: { [operator]: 5 },
      defense: { Mute: 5 },
    })),
  };
}

describe('matchFacts', () => {
  it('sums the counted rounds of a match not reported yet, whoever the players are', () => {
    const db = leagueDatabase();
    const players = playedMatch(db, 3, false);
    replayRounds(db, 3, players);
    // Without stats consent, a player is still in the match (M-36).
    db.update(schema.player)
      .set({ statsConsentAt: null })
      .where(eq(schema.player.id, players.a[0] ?? 0))
      .run();
    const [facts, ...others] = matchFacts(db, 3);
    expect(others).toEqual([]);
    expect(facts).toMatchObject({ n: 1, rounds: 2 });
    expect(facts?.players).toHaveLength(2);
    const known = facts?.players.find((row) => row.side === 'a');
    expect(known).toMatchObject({
      key: `p${String(players.a[0])}`,
      totals: { rounds_played: 2, kills: 4, opening_kills: 2, clutch_attempts: 2, clutch_wins: 2 },
      attack: { Ash: 1 },
      defense: { Ash: 1 },
    });
    // Someone Ligo does not know: their name in the game, and never their account.
    const unknown = facts?.players.find((row) => row.side === 'b');
    expect(unknown?.name).toBe('Inconnu');
    expect(unknown?.key).toMatch(/^x[0-9a-f]{16}$/);
    expect(JSON.stringify(facts)).not.toContain('secret-account');
  });

  it('leaves out rounds that do not count and maps annulled', () => {
    const db = leagueDatabase();
    replayRounds(db, 3, playedMatch(db, 3, false));
    db.update(schema.gameRound)
      .set({ kind: 'void', n: null, reason: 'Crash' })
      .where(eq(schema.gameRound.localN, 1))
      .run();
    expect(matchFacts(db, 3)[0]?.rounds).toBe(1);
    db.update(schema.game).set({ status: 'void' }).where(eq(schema.game.matchId, 3)).run();
    expect(matchFacts(db, 3)).toEqual([]);
  });
});

describe('matchMvp', () => {
  it('takes a map’s MVP from either team, and the match’s from the winners', () => {
    const games = [map(1, { a1: 8, b1: 14 }), map(2, { a1: 9, b1: 15 }), map(3, { a1: 9, b1: 2 })];
    const open = matchMvp(games.slice(0, 2), WEIGHTS, liveOf('a', 'b'), 3);
    expect(open.games.map((game) => [game.mvp, game.svp])).toEqual([
      ['b1', 'a1'],
      ['b1', 'a1'],
    ]);
    expect(open.match).toMatchObject({ mvp: 'b1', decided: false, counted: 2, played: 2 });
    const over = matchMvp(games, WEIGHTS, liveOf('a', 'b', 'a'), 3);
    expect(over.match).toMatchObject({ mvp: 'a1', svp: 'b1', decided: true });
    expect(over.match?.players.map((row) => [row.key, row.totals.kills])).toEqual([
      ['b1', 31],
      ['a1', 26],
    ]);
  });

  it('says how many of the maps played it counts', () => {
    const mvp = matchMvp([map(1, { a1: 8, b1: 4 })], WEIGHTS, liveOf('a', 'b', 'a'), 5);
    expect(mvp.match).toMatchObject({ counted: 1, played: 3, decided: false });
    expect(matchMvp([], WEIGHTS, liveOf(), 5)).toEqual({ games: [], match: null });
  });

  it('gives each player what they did best, and the operators played most over the match', () => {
    const games = [map(1, { a1: 8, b1: 8 }, 'Ace'), map(2, { a1: 1, b1: 3 }, 'Nomad')];
    const more = games.map((game) => ({
      ...game,
      players: game.players.map((row) => ({ ...row, attack: { ...row.attack, Nomad: 6 } })),
    }));
    const mvp = matchMvp(more, WEIGHTS, liveOf(), 3);
    expect(mvp.games[0]?.players.map((row) => row.best)).toEqual([
      ['kills', 'kd'],
      ['kills', 'kd'],
    ]);
    const shared = matchMvp([map(1, { a1: 8, a2: 8, b1: 8 })], WEIGHTS, liveOf(), 3);
    expect(shared.games[0]?.players.map((row) => row.best)).toEqual([[], [], []]);
    expect(mvp.match?.players[0]).toMatchObject({ key: 'b1', attack: 'Nomad', defense: 'Mute' });
  });
});

describe('the player shown', () => {
  const first = map(1, { a1: 8, a2: 3, b1: 4 });
  const second = map(2, { a1: 3, a2: 9, b1: 4 });
  const mvp = matchMvp([first, second], WEIGHTS, liveOf('a', 'a'), 3);

  it('is the last map’s MVP, then the caster’s choice until the next map', () => {
    expect(mvpShown(mvp, liveOf(), 'map')).toMatchObject({
      row: { key: 'a2' },
      game: { n: 2 },
      chosen: false,
    });
    const chosen = withMvpChoice(liveOf(), mvp, { scope: 'map', game: 1, player: 'b1' });
    if (!chosen) throw new Error('refused');
    expect(mvpShown(mvp, chosen, 'map')).toMatchObject({
      row: { key: 'b1' },
      game: { n: 1 },
      chosen: true,
    });
    // The match's scene keeps its own choice.
    expect(mvpShown(mvp, chosen, 'match')).toMatchObject({ game: null, chosen: false });
    const next = matchMvp([first, second, map(3, { a1: 9, b1: 1 })], WEIGHTS, liveOf(), 5);
    expect(mvpShown(next, chosen, 'map')).toMatchObject({ row: { key: 'a1' }, game: { n: 3 } });
  });

  it('goes back to the MVP, and refuses a player or a map not on the board', () => {
    const chosen = withMvpChoice(liveOf(), mvp, { scope: 'match', game: null, player: 'b1' });
    if (!chosen) throw new Error('refused');
    expect(mvpShown(mvp, chosen, 'match')?.row.key).toBe('b1');
    const back = withMvpChoice(chosen, mvp, { scope: 'match', game: null, player: null });
    expect(back && mvpShown(mvp, back, 'match')?.chosen).toBe(false);
    for (const choice of [
      { scope: 'map', game: 1, player: 'zz' },
      { scope: 'map', game: 4, player: 'a1' },
      { scope: 'map', game: null, player: null },
      { scope: 'match', game: null, player: 'zz' },
    ] as const) {
      expect(withMvpChoice(liveOf(), mvp, choice)).toBeNull();
    }
    expect(mvpShown(matchMvp([], WEIGHTS, liveOf(), 3), liveOf(), 'map')).toBeNull();
  });
});

describe('rehearsalFacts', () => {
  it('makes up the same ten players each time, for the maps with a winner', () => {
    const team = (tag: string) => ({ id: 1, name: tag, tag });
    const rehearsal = {
      teams: { a: team('BRV'), b: team('CHA') },
      live: liveOf('a', null),
    } as unknown as Parameters<typeof rehearsalFacts>[0];
    const facts = rehearsalFacts(rehearsal, ['Bank', 'Villa']);
    expect(facts).toHaveLength(1);
    expect(facts[0]?.players).toHaveLength(10);
    expect(facts[0]?.players[0]?.name).toBe('BRV 1');
    expect(rehearsalFacts(rehearsal, ['Bank', 'Villa'])).toEqual(facts);
  });
});
