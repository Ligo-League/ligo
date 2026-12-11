import type { MatchSide } from './standings.ts';

// Single elimination (design doc section 5, "Brackets"). A bracket is a graph of matches: each
// side is a seed or the winner of an earlier match. Byes go to the top seeds when the count is
// not a power of two, so only the last seeds play the first round (the Coupe de France's
// preliminary round). Who plays each match is worked out from the outcomes, never stored twice.

export type BracketSource = { kind: 'seed'; seed: number } | { kind: 'winner_of'; node: string };

export interface BracketMatch {
  /** `r{round}-{position}`: stable, so a match row can name its place (`match.bracket_node`). */
  node: string;
  /** From 1, the first round with a match to play; the final is the last. */
  round: number;
  /** From 1, top to bottom inside the round. */
  position: number;
  /** The better seed when both sides are seeds; otherwise the upper feeder. */
  a: BracketSource;
  b: BracketSource;
}

export type SingleEliminationResult =
  { ok: true; rounds: number; matches: BracketMatch[] } | { ok: false; error: 'too_few_entries' };

/**
 * The classic order of a bracket of `size` places (a power of two), top to bottom: seed 1 meets
 * the last seed, and seeds 1 and 2 sit in opposite halves, so they can only meet in the final.
 */
export function seedOrder(size: number): number[] {
  let order = [1];
  while (order.length < size) {
    const next = order.length * 2 + 1;
    order = order.flatMap((seed) => [seed, next - seed]);
  }
  return order;
}

/** A single-elimination bracket for seeds 1 to `count`. */
export function singleElimination(count: number): SingleEliminationResult {
  if (!Number.isInteger(count) || count < 2) return { ok: false, error: 'too_few_entries' };
  let size = 2;
  while (size < count) size *= 2;

  // The full bracket's first round: a pair whose second seed does not exist is a bye, and its
  // first seed goes straight to the next round.
  const order = seedOrder(size);
  let feeders: BracketSource[] = [];
  const firstRound: BracketMatch[] = [];
  for (let i = 0; i < size; i += 2) {
    const top = order[i] as number;
    const bottom = order[i + 1] as number;
    if (bottom > count) {
      feeders.push({ kind: 'seed', seed: top });
      continue;
    }
    const node = `r1-${firstRound.length + 1}`;
    firstRound.push({
      node,
      round: 1,
      position: firstRound.length + 1,
      a: { kind: 'seed', seed: Math.min(top, bottom) },
      b: { kind: 'seed', seed: Math.max(top, bottom) },
    });
    feeders.push({ kind: 'winner_of', node });
  }

  const matches = [...firstRound];
  // The first round always has a match: `size` is the smallest power of two that holds `count`,
  // so more than half of its places are filled.
  let round = 2;
  while (feeders.length > 1) {
    const next: BracketSource[] = [];
    for (let i = 0; i < feeders.length; i += 2) {
      const node = `r${round}-${i / 2 + 1}`;
      let a = feeders[i] as BracketSource;
      let b = feeders[i + 1] as BracketSource;
      if (a.kind === 'seed' && b.kind === 'seed' && b.seed < a.seed) [a, b] = [b, a];
      matches.push({ node, round, position: i / 2 + 1, a, b });
      next.push({ kind: 'winner_of', node });
    }
    feeders = next;
    round += 1;
  }
  return { ok: true, rounds: round - 1, matches };
}

/**
 * Where each match sits in its round's column when the bracket is drawn, from 1 at the top: the
 * two matches feeding row `r` are in rows `2r − 1` and `2r`. A preliminary round leaves the rows
 * of its byes empty, where `position` counts only the matches there are.
 */
export function bracketRows(matches: readonly BracketMatch[]): Map<string, number> {
  const rows = new Map<string, number>();
  // From the final back: a match's row is known before its feeders'.
  for (const match of [...matches].sort((x, y) => y.round - x.round)) {
    const row = rows.get(match.node) ?? 1;
    rows.set(match.node, row);
    if (match.a.kind === 'winner_of') rows.set(match.a.node, 2 * row - 1);
    if (match.b.kind === 'winner_of') rows.set(match.b.node, 2 * row);
  }
  return rows;
}

/** Who won a decided match: a side, or `none` when neither team showed up (both disqualified). */
export type BracketOutcome = MatchSide | 'none';

export type BracketParticipant =
  | { kind: 'seed'; seed: number }
  /** The winner of an earlier match that is not decided yet. */
  | { kind: 'pending' }
  /** Nobody: the earlier match sent no winner. */
  | { kind: 'none' };

export interface BracketNodeState {
  a: BracketParticipant;
  b: BracketParticipant;
  /**
   * `waiting`: a side is not known yet; `ready`: both known, to play; `decided`: an outcome was
   * given; `walkover`: one side is nobody, so the other goes through without playing; `empty`:
   * both sides are nobody.
   */
  state: 'waiting' | 'ready' | 'decided' | 'walkover' | 'empty';
  /** The side that goes through, once known; null when nobody does. */
  winner: MatchSide | null;
}

export type ResolveBracketResult =
  | {
      ok: true;
      nodes: Map<string, BracketNodeState>;
      /** The final's winner, `pending` until it is known, `none` if nobody is left. */
      champion: BracketParticipant;
    }
  | { ok: false; error: 'unknown_node' | 'outcome_before_ready'; node: string };

/**
 * Who plays each match, given the outcomes decided so far. A match fed by nobody on one side is a
 * walkover for the other (design doc section 5: when neither team of a cup match shows up, the
 * next-round opponent goes through). An outcome for a match whose two teams are not both known
 * is an error: it cannot have been played.
 */
export function resolveBracket(
  matches: readonly BracketMatch[],
  outcomes: ReadonlyMap<string, BracketOutcome>,
): ResolveBracketResult {
  for (const node of outcomes.keys())
    if (!matches.some((m) => m.node === node)) return { ok: false, error: 'unknown_node', node };

  const nodes = new Map<string, BracketNodeState>();
  const goesThrough = (source: BracketSource): BracketParticipant => {
    if (source.kind === 'seed') return source;
    const state = nodes.get(source.node);
    if (!state || state.state === 'waiting' || state.state === 'ready') return { kind: 'pending' };
    if (state.winner === null) return { kind: 'none' };
    return state[state.winner];
  };

  // Rounds in order, so each match's feeders are known before it.
  const ordered = [...matches].sort((x, y) => x.round - y.round || x.position - y.position);
  for (const m of ordered) {
    const a = goesThrough(m.a);
    const b = goesThrough(m.b);
    const outcome = outcomes.get(m.node);
    let state: BracketNodeState;
    if (a.kind === 'pending' || b.kind === 'pending') {
      state = { a, b, state: 'waiting', winner: null };
    } else if (a.kind === 'none' && b.kind === 'none') {
      state = { a, b, state: 'empty', winner: null };
    } else if (a.kind === 'none' || b.kind === 'none') {
      state = { a, b, state: 'walkover', winner: a.kind === 'none' ? 'b' : 'a' };
    } else if (outcome === undefined) {
      state = { a, b, state: 'ready', winner: null };
    } else {
      state = { a, b, state: 'decided', winner: outcome === 'none' ? null : outcome };
    }
    if (outcome !== undefined && state.state !== 'decided')
      return { ok: false, error: 'outcome_before_ready', node: m.node };
    nodes.set(m.node, state);
  }

  const final = ordered.at(-1);
  const champion: BracketParticipant = final
    ? goesThrough({ kind: 'winner_of', node: final.node })
    : { kind: 'pending' };
  return { ok: true, nodes, champion };
}

/** The round of a bracket node (`r{round}-{position}`), or null for any other text. */
export function nodeRound(node: string | null): number | null {
  const found = node === null ? null : /^r(\d+)-\d+$/.exec(node);
  return found ? Number(found[1]) : null;
}

/**
 * The cup's seeds drawn at random instead of the ranking (maintainer, 1 December 2026): the teams
 * in a random order, Fisher–Yates from the end. `random` returns a number in [0, 1), like
 * `Math.random`; the server passes a cryptographic one. The list given is left as it is.
 */
export function drawSeeds<T>(teams: readonly T[], random: () => number): T[] {
  const drawn = [...teams];
  for (let i = drawn.length - 1; i > 0; i--) {
    const j = Math.min(i, Math.floor(random() * (i + 1)));
    // Both indices are inside the list: i < length, and 0 <= j <= i.
    const kept = drawn[i] as T;
    drawn[i] = drawn[j] as T;
    drawn[j] = kept;
  }
  return drawn;
}
