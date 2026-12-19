import { describe, expect, it } from 'vitest';
import clutch1v3 from './golden/clutch-1v3.round.json' with { type: 'json' };
import defusedBomb from './golden/defused-bomb.round.json' with { type: 'json' };
import teamKill from './golden/team-kill.round.json' with { type: 'json' };
import timeClutch1v2 from './golden/time-clutch-1v2.round.json' with { type: 'json' };
import { normalizeR6, type R6Unit } from './normalize.ts';
import { r6Moments, r6RoundEnd } from './stream-moments.ts';

const unitOf = (raw: unknown): R6Unit => {
  const read = normalizeR6(raw, { parser: 'test', fileSha256: 'x', tradeWindowS: 10 });
  if (!read.ok) throw new Error(read.message);
  return read.unit;
};

describe('an R6 round’s moments for the stream', () => {
  it('ends a round at its last event, or when its clock or the defuser ran out', () => {
    expect(r6RoundEnd(clutch1v3)).toBe(130);
    // Won on time: the last kill had 8 s left on the clock.
    expect(r6RoundEnd(timeClutch1v2)).toBe(179);
    // The defuser went off 40 s after the last kill.
    expect(r6RoundEnd(defusedBomb)).toBe(178);
    expect(r6RoundEnd({ matchFeedback: null })).toBeNull();
  });

  it('finds a 4K and a clutch 1v3 won, at the moment of each', () => {
    const unit = unitOf(clutch1v3);
    const moments = r6Moments(unit, 130, null);
    // In the order they happen: two kills of player 5's, the second at 108 s, then player 2's 4K.
    expect(moments.filter((m) => m.kind === 'multi_kill')).toEqual([
      { kind: 'multi_kill', at_s: 108, player: 5, side: 1, level: 2, how: null },
      { kind: 'multi_kill', at_s: 130, player: 2, side: 0, level: 4, how: null },
    ]);
    expect(moments.filter((m) => m.kind === 'clutch')).toEqual([
      { kind: 'clutch', at_s: 130, player: 2, side: 0, level: 3, how: null },
    ]);
    expect(moments.find((m) => m.kind === 'opening_kill')).toEqual({
      kind: 'opening_kill',
      at_s: 79,
      player: 6,
      side: 1,
      level: 1,
      how: null,
    });
    expect(moments.filter((m) => m.kind === 'trade').map((m) => [m.player, m.at_s])).toEqual([
      [9, 100],
      [2, 108],
    ]);
    expect(moments.find((m) => m.kind === 'round_won')).toEqual({
      kind: 'round_won',
      at_s: 130,
      player: null,
      side: 0,
      level: 1,
      how: 'KilledOpponents',
    });
  });

  it('counts kills close together only, when the league sets a window', () => {
    // Player 2's kills at 94, 108, 116 and 130: at most three within 25 s.
    const moments = r6Moments(unitOf(clutch1v3), 130, 25);
    expect(moments.find((m) => m.kind === 'multi_kill' && m.player === 2)).toMatchObject({
      level: 3,
      at_s: 116,
    });
  });

  it('leaves a team kill out of a multi-kill and of the opening', () => {
    const moments = r6Moments(unitOf(teamKill), 130, null);
    expect(moments.find((m) => m.kind === 'multi_kill' && m.player === 3)?.level).toBe(3);
    expect(moments.find((m) => m.kind === 'multi_kill' && m.player === 0)).toBeUndefined();
    expect(moments.find((m) => m.kind === 'opening_kill')?.player).toBe(3);
  });

  it('shows a clutch won on time when the time runs out, not at the last kill', () => {
    const moments = r6Moments(unitOf(timeClutch1v2), 179, null);
    expect(moments.filter((m) => m.kind === 'clutch')).toEqual([
      { kind: 'clutch', at_s: 179, player: 4, side: 0, level: 2, how: null },
    ]);
  });
});
