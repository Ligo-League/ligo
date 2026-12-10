import { describe, expect, it } from 'vitest';
import { accountGroups, groupTeams, suggestLinks } from './replay-links.ts';

// Linking a match's game accounts to its players (design doc section 8; M-64): which accounts
// played together, and whom each most likely is. Staff decide; a name never identifies anyone.

describe('accountGroups', () => {
  it('keeps a team together when the sides of a later lobby are swapped', () => {
    const groups = accountGroups([
      [
        ['a1', 'a2', 'a3'],
        ['b1', 'b2'],
      ],
      [
        ['b1', 'b2', 'b3'],
        ['a1', 'a2', 'a4'],
      ],
    ]);
    expect(Object.fromEntries(groups)).toEqual({
      a1: 0,
      a2: 0,
      a3: 0,
      a4: 0,
      b1: 1,
      b2: 1,
      b3: 1,
    });
  });
});

describe('suggestLinks', () => {
  const suggest = (accounts: string[], players: Record<number, string[]>) =>
    Object.fromEntries(
      suggestLinks(
        accounts.map((name) => ({ account: `id-${name}`, name })),
        Object.entries(players).map(([id, names]) => ({ playerId: Number(id), names })),
      ),
    );

  it('suggests the player whose declared name it is, whatever the case', () => {
    expect(suggest(['Sm7rty.', 'SMY.Fate'], { 1: ['Smarty', 'sm7rty.'], 2: ['SMY.fate'] })).toEqual(
      { 'id-Sm7rty.': 1, 'id-SMY.Fate': 2 },
    );
  });

  it('looks past a team tag when the exact name is nobody’s', () => {
    expect(suggest(['wnz.Fate'], { 1: ['wnz'], 2: ['elyyysex'] })).toEqual({ 'id-wnz.Fate': 1 });
  });

  it('prefers the exact name to the one without its tag', () => {
    expect(suggest(['Yami.SHD'], { 1: ['Yami'], 2: ['Yami.SHD'] })).toEqual({ 'id-Yami.SHD': 2 });
  });

  it('suggests nobody when two players, or two accounts, could match', () => {
    expect(suggest(['Yami'], { 1: ['Yami'], 2: ['yami'] })).toEqual({});
    expect(suggest(['Yami.A', 'Yami.B'], { 1: ['Yami'] })).toEqual({});
  });

  it('does not match on what is left of a name too short to tell', () => {
    expect(suggest(['K2.SHD'], { 1: ['K2.AAA'] })).toEqual({});
    expect(suggest(['...'], { 1: ['⚜️✦'] })).toEqual({});
  });
});

describe('groupTeams', () => {
  const rows = (...sides: [0 | 1, 'a' | 'b' | null][]) =>
    sides.map(([group, side]) => ({ group, side }));

  it('says which team a group is from one player linked, and the other is its opponent', () => {
    expect(groupTeams(rows([0, null], [0, 'b'], [1, null]))).toEqual(['b', 'a']);
    expect(groupTeams(rows([0, null], [1, 'b']))).toEqual(['a', 'b']);
    expect(groupTeams(rows([0, 'a'], [1, 'b']))).toEqual(['a', 'b']);
  });

  it('goes with most of them, and says nothing when they do not tell', () => {
    expect(groupTeams(rows([0, 'a'], [0, 'a'], [0, 'b'], [1, null]))).toEqual(['a', 'b']);
    expect(groupTeams(rows([0, null], [1, null]))).toEqual([null, null]);
    expect(groupTeams(rows([0, 'a'], [0, 'b']))).toEqual([null, null]);
    expect(groupTeams(rows([0, 'a'], [1, 'a']))).toEqual([null, null]);
  });
});
