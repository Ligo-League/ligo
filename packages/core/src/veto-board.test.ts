import { describe, expect, it } from 'vitest';
import { DEFAULT_VETO, type VetoFormat } from './settings.ts';
import { vetoBoard, type VetoConfig, type VetoRecord, type VetoTeam } from './veto.ts';

// The veto as a stream overlay shows it (design doc section 18): every ban and pick of the
// sequence in order, those still to come included, then the decider.

const POOL = [
  'Bank',
  'Chalet',
  'Clubhouse',
  'Nighthaven Labs',
  'Lair',
  'Villa',
  'Kafe Dostoyevsky',
  'Border',
  'Fortress',
];
const BO1 = DEFAULT_VETO.formats.bo1 as VetoFormat;
const BO3 = DEFAULT_VETO.formats.bo3 as VetoFormat;
const BO5 = DEFAULT_VETO.formats.bo5 as VetoFormat;
const ranked = (format: VetoFormat): VetoConfig => ({ format, pool: POOL, opening: 'ranked' });
const coin = (format: VetoFormat): VetoConfig => ({ format, pool: POOL, opening: 'coin' });

const record = (
  team: VetoTeam | null,
  action: VetoRecord['action'],
  map: string | null = null,
  extra: Partial<VetoRecord> = {},
): VetoRecord => ({
  team,
  action,
  map,
  side: null,
  choice: null,
  game: null,
  timedOut: false,
  ...extra,
});

describe('vetoBoard', () => {
  it('lists a BO5 in the rulebook order before any step, team A banning first', () => {
    const board = vetoBoard(ranked(BO5), []);
    expect(board.map((slot) => slot.action)).toEqual([
      'ban',
      'ban',
      'pick',
      'pick',
      'ban',
      'ban',
      'pick',
      'pick',
      'decider',
    ]);
    expect(board.map((slot) => slot.team)).toEqual(['A', 'B', 'A', 'B', 'A', 'B', 'A', 'B', null]);
    expect(board.every((slot) => slot.map === null)).toBe(true);
    // Picks are played in order, the decider last.
    expect(board.map((slot) => slot.game)).toEqual([null, null, 1, 2, null, null, 3, 4, 5]);
  });

  it('has as many slots as the pool for every format', () => {
    for (const format of [BO1, BO3, BO5]) expect(vetoBoard(ranked(format), [])).toHaveLength(9);
  });

  it('gives the sequence’s "A" to the team that bans first, B after a coin toss', () => {
    const board = vetoBoard(coin(BO3), [record('A', 'first_ban', null, { choice: 'B' })]);
    expect(board.slice(0, 4).map((slot) => slot.team)).toEqual(['B', 'A', 'B', 'A']);
    expect(board[4]).toMatchObject({ action: 'pick', team: 'B', game: 1 });
  });

  it('names no team while nobody knows who bans first', () => {
    const board = vetoBoard(coin(BO5), []);
    expect(board).toHaveLength(9);
    expect(board.every((slot) => slot.team === null)).toBe(true);
  });

  it('fills the maps chosen so far, side steps in between shifting nothing', () => {
    const board = vetoBoard(ranked(BO3), [
      record('A', 'ban', 'Bank'),
      record('B', 'ban', 'Chalet'),
      record('A', 'ban', 'Clubhouse'),
      record('B', 'ban', 'Nighthaven Labs'),
      record('A', 'pick', 'Lair', { game: 1 }),
      record('B', 'side', null, { side: 'attack', game: 1 }),
      record('A', 'ot_side', null, { side: 'defense', game: 1 }),
      record('B', 'pick', 'Villa', { game: 2 }),
    ]);
    expect(board.map((slot) => slot.map)).toEqual([
      'Bank',
      'Chalet',
      'Clubhouse',
      'Nighthaven Labs',
      'Lair',
      'Villa',
      null,
      null,
      null,
    ]);
    expect(board[5]).toMatchObject({ action: 'pick', team: 'B', game: 2 });
  });

  it('shows a finished BO1: eight bans, then the decider played as game 1', () => {
    const bans = POOL.slice(0, 8).map((map, i) => record(i % 2 === 0 ? 'A' : 'B', 'ban', map));
    const board = vetoBoard(ranked(BO1), [
      ...bans,
      record(null, 'decider', 'Fortress', { game: 1 }),
    ]);
    expect(board.at(-1)).toEqual({ action: 'decider', team: null, map: 'Fortress', game: 1 });
    expect(board.filter((slot) => slot.action === 'ban')).toHaveLength(8);
  });
});
