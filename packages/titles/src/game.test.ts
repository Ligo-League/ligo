import { describe, expect, it } from 'vitest';
import { gameInfo, GAMES } from './game.ts';
import { R6_RANKS } from './r6/ranks.ts';
import { R6_GAME_SCORE } from './r6/ruleset.ts';
import { R6_PLAYERS_PER_SIDE } from './r6/stats.ts';
import { VALORANT_RANKS } from './valorant/ranks.ts';
import { VALORANT_GAME_SCORE, VALORANT_VETO_FORMATS } from './valorant/ruleset.ts';

// What each game has (design doc section 12, "Adding a title"): pages, forms and defaults read
// it instead of R6 constants.
describe('gameInfo', () => {
  it('describes R6 from its existing constants, with core’s own veto default', () => {
    expect(gameInfo('r6')).toMatchObject({
      title: 'r6',
      playersPerSide: R6_PLAYERS_PER_SIDE,
      account: 'ubisoft_profile',
      ranks: R6_RANKS,
      gameScore: R6_GAME_SCORE,
      hasReplays: true,
      overtimeSideChoice: true,
      veto: null,
    });
  });

  it('describes Valorant: 5 a side, a Riot ID, maps to 13 won by 2, no replays', () => {
    expect(gameInfo('valorant')).toMatchObject({
      title: 'valorant',
      playersPerSide: 5,
      account: 'riot_id',
      ranks: VALORANT_RANKS,
      gameScore: VALORANT_GAME_SCORE,
      hasReplays: false,
      overtimeSideChoice: false,
      veto: VALORANT_VETO_FORMATS,
    });
  });

  it('checks each game’s account with its own rule', () => {
    expect(gameInfo('r6')?.checkAccount({ name: 'Nivalem', accountId: null }).ok).toBe(true);
    expect(gameInfo('valorant')?.checkAccount({ name: 'Nivalem', accountId: null }).ok).toBe(false);
    expect(gameInfo('valorant')?.checkAccount({ name: 'Nivalem#EUW', accountId: null }).ok).toBe(
      true,
    );
  });

  it('knows the R6 maps whose picture the server ships, and none for Valorant yet', () => {
    expect(gameInfo('r6')?.knownMaps).toHaveLength(27);
    expect(gameInfo('r6')?.knownMaps).toContain('Kafe Dostoyevsky');
    expect(new Set(gameInfo('r6')?.knownMaps).size).toBe(27);
    expect(gameInfo('valorant')?.knownMaps).toEqual([]);
  });

  it('knows nothing of a game no league plays on Ligo yet', () => {
    expect(gameInfo('rocket_league')).toBeNull();
    expect(gameInfo('lol')).toBeNull();
    expect(gameInfo('cs')).toBeNull();
  });

  it('lists the games it describes, R6 first', () => {
    expect(GAMES.map((game) => game.title)).toEqual(['r6', 'valorant']);
  });
});

describe('ranks', () => {
  it('start with "unranked", then go up, each once', () => {
    for (const ranks of [R6_RANKS, VALORANT_RANKS]) {
      expect(ranks[0]).toBe('unranked');
      expect(new Set(ranks).size).toBe(ranks.length);
    }
  });

  it('are Valorant’s tiers from Iron to Radiant, without divisions', () => {
    expect(VALORANT_RANKS).toEqual([
      'unranked',
      'iron',
      'bronze',
      'silver',
      'gold',
      'platinum',
      'diamond',
      'ascendant',
      'immortal',
      'radiant',
    ]);
  });
});
