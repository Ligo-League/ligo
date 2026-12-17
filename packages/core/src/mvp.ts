import type { MvpSettings } from './settings.ts';

// The MVP of a map and of a match (maintainer, 17 December 2026): each player's totals times the
// league's weights. Totals are summed before this, so a match's score is over all its maps.

type Side = 'a' | 'b';

export interface MvpPlayer {
  /** Names the player in the match: nothing is read from it. */
  key: string;
  side: Side;
  /** The player's totals, by metric. */
  totals: Readonly<Record<string, number>>;
}

export interface MvpRanking<T extends MvpPlayer> {
  /** Best first. */
  players: (T & { score: number })[];
  mvp: string | null;
  /** The best player of the team the MVP is not from. */
  svp: string | null;
}

/** A player's score, to two decimals so that weights like 0.1 add up. */
export function mvpScore(totals: MvpPlayer['totals'], weights: MvpSettings): number {
  const sum = Object.entries(weights).reduce(
    (score, [metric, weight]) => score + (totals[metric] ?? 0) * weight,
    0,
  );
  return Math.round(sum * 100) / 100;
}

/**
 * The players by score; equal ones by kills, then fewer deaths, then KOST rounds. `winner` is the
 * team a match's MVP comes from; null for a map, or a match nobody has won yet: the best player.
 */
export function mvpRanking<T extends MvpPlayer>(
  players: readonly T[],
  weights: MvpSettings,
  winner: Side | null,
): MvpRanking<T> {
  const of = (player: MvpPlayer, metric: string) => player.totals[metric] ?? 0;
  const ranked = players
    .map((player) => ({ ...player, score: mvpScore(player.totals, weights) }))
    .sort(
      (x, y) =>
        y.score - x.score ||
        of(y, 'kills') - of(x, 'kills') ||
        of(x, 'deaths') - of(y, 'deaths') ||
        of(y, 'rounds_kost') - of(x, 'rounds_kost') ||
        (x.key < y.key ? -1 : 1),
    );
  const team = winner ?? ranked[0]?.side ?? null;
  return {
    players: ranked,
    mvp: ranked.find((player) => player.side === team)?.key ?? null,
    svp: ranked.find((player) => player.side !== team)?.key ?? null,
  };
}
