// The MatchReplay folder as the stream's events read it (beta, maintainer, 19 December 2026):
// R6 writes each round's file once the round ends, in the lobby's folder. A file is sent once its
// size has stayed the same across two looks, so a file still being written is never read; the
// files already there when the watch starts are past rounds, never sent.

/** A round file as one look at the folder finds it. */
export interface ListedRound {
  /** Its folder and name: `Match-…/Match-…-R03.rec`. */
  path: string;
  size: number;
}

export interface RoundWatch {
  /** Sent, or there before the watch started. */
  done: ReadonlySet<string>;
  /** The size each new file had at the last look. */
  sizes: ReadonlyMap<string, number>;
}

/** The watch's start: what the folder holds is already past. */
export const startWatch = (listed: readonly ListedRound[]): RoundWatch => ({
  done: new Set(listed.map((file) => file.path)),
  sizes: new Map(),
});

/** The files ready to send at this look, in round order, and the watch after it. */
export function readyRounds(
  watch: RoundWatch,
  listed: readonly ListedRound[],
): { ready: ListedRound[]; watch: RoundWatch } {
  const done = new Set(watch.done);
  const sizes = new Map<string, number>();
  const ready: ListedRound[] = [];
  for (const file of listed) {
    if (done.has(file.path)) continue;
    if (file.size > 0 && watch.sizes.get(file.path) === file.size) {
      ready.push(file);
      done.add(file.path);
    } else {
      sizes.set(file.path, file.size);
    }
  }
  ready.sort((x, y) => x.path.localeCompare(y.path, 'en', { numeric: true }));
  return { ready, watch: { done, sizes } };
}

/** The pause between two simulated rounds, as between a round's end and the next one's action. */
export const SIMULATION_PAUSE_MS = 10_000;

/**
 * When each round of a past match is sent, from the first: once the one before has played out on
 * the scenes. `endS` is each round's length in seconds from its action phase, or null when its
 * file does not say, taken as a full round.
 */
export function simulationTimes(ends: readonly (number | null)[], start: number): number[] {
  let at = start;
  return ends.map((endS) => {
    const send = at;
    at += (endS ?? 180) * 1000 + SIMULATION_PAUSE_MS;
    return send;
  });
}
