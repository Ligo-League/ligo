import { describe, expect, it } from 'vitest';
import { readyRounds, simulationTimes, startWatch } from './round-watch.ts';

const r = (n: number, size: number, folder = 'Match-2026-12-19_20-00-00-1') => ({
  path: `${folder}/${folder}-R${String(n).padStart(2, '0')}.rec`,
  size,
});

describe('the MatchReplay watch', () => {
  it('never sends what the folder held at the start', () => {
    const watch = startWatch([r(1, 100), r(2, 100)]);
    expect(readyRounds(watch, [r(1, 100), r(2, 100)]).ready).toEqual([]);
  });

  it('sends a new file once its size has stayed the same across two looks, and once', () => {
    let watch = startWatch([r(1, 100)]);
    const look = (listed: ReturnType<typeof r>[]) => {
      const next = readyRounds(watch, listed);
      watch = next.watch;
      return next.ready.map((file) => file.path);
    };
    // Still being written: empty, then growing.
    expect(look([r(1, 100), r(2, 0)])).toEqual([]);
    expect(look([r(1, 100), r(2, 0)])).toEqual([]);
    expect(look([r(1, 100), r(2, 50)])).toEqual([]);
    expect(look([r(1, 100), r(2, 90)])).toEqual([]);
    expect(look([r(1, 100), r(2, 90)])).toEqual([r(2, 90).path]);
    expect(look([r(1, 100), r(2, 90)])).toEqual([]);
  });

  it('sends rounds in round order, and those of a lobby started after the watch', () => {
    const other = 'Match-2026-12-19_21-00-00-2';
    let watch = startWatch([]);
    const listed = [r(10, 5), r(9, 5), r(1, 5, other)];
    watch = readyRounds(watch, listed).watch;
    expect(readyRounds(watch, listed).ready.map((file) => file.path)).toEqual([
      r(9, 5).path,
      r(10, 5).path,
      r(1, 5, other).path,
    ]);
  });

  it('spaces a past match’s rounds by each round’s length and a pause', () => {
    expect(simulationTimes([60, null, 30], 1_000)).toEqual([1_000, 71_000, 261_000]);
  });
});
