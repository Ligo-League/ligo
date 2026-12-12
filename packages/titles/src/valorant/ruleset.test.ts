import { gameScoreSchema, isPossibleGameScore, vetoSchema } from '@ligo/core';
import { describe, expect, it } from 'vitest';
import { VALORANT_GAME_SCORE, VALORANT_VETO_FORMATS } from './ruleset.ts';

describe('Valorant game score default', () => {
  it('is a valid game_score setting', () => {
    expect(gameScoreSchema.parse(VALORANT_GAME_SCORE)).toEqual(VALORANT_GAME_SCORE);
  });

  it.each([
    [13, 0],
    [13, 11],
    [14, 12],
    [15, 13],
    [12, 14],
  ])('allows a map to end %i-%i', (a, b) => {
    expect(isPossibleGameScore(VALORANT_GAME_SCORE, a, b)).toBe(true);
  });

  it.each([
    [13, 12],
    [14, 13],
    [14, 11],
    [12, 12],
  ])('does not allow a map to end %i-%i', (a, b) => {
    expect(isPossibleGameScore(VALORANT_GAME_SCORE, a, b)).toBe(false);
  });
});

// VCT Pacific - SEA Opens 2027 Competition Ruleset, 10.10.5 to 10.10.7: a pool of 7 maps.
describe('Valorant veto defaults (VCT)', () => {
  it('are valid veto settings', () => {
    expect(vetoSchema.parse({ formats: VALORANT_VETO_FORMATS }).formats).toEqual(
      VALORANT_VETO_FORMATS,
    );
  });

  it('bans 6 of the 7 maps in a BO1, alternately from team A, who picks its side', () => {
    expect(VALORANT_VETO_FORMATS.bo1).toEqual({
      sequence: ['A_ban', 'B_ban', 'A_ban', 'B_ban', 'A_ban', 'B_ban'],
      decider_side: 'team_a',
      overtime_side: false,
    });
  });

  it('bans, picks two maps, then bans again in a BO3; team A picks the decider’s side', () => {
    expect(VALORANT_VETO_FORMATS.bo3).toEqual({
      sequence: ['A_ban', 'B_ban', 'A_pick', 'B_pick', 'A_ban', 'B_ban'],
      decider_side: 'team_a',
      overtime_side: false,
    });
  });

  it('bans twice, then picks four maps in a BO5; team B picks the decider’s side', () => {
    expect(VALORANT_VETO_FORMATS.bo5).toEqual({
      sequence: ['A_ban', 'B_ban', 'A_pick', 'B_pick', 'A_pick', 'B_pick'],
      decider_side: 'team_b',
      overtime_side: false,
    });
  });

  it('uses every map of a 7-map pool, the last as the decider', () => {
    for (const format of Object.values(VALORANT_VETO_FORMATS)) {
      expect(format.sequence).toHaveLength(6);
    }
  });
});
