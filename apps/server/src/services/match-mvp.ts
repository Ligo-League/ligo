import { createHash } from 'node:crypto';
import { mvpRanking, type MvpSettings } from '@ligo/core';
import { schema, type BroadcastLive, type BroadcastRehearsal, type Db } from '@ligo/db';
import { computeDerived, statsOf } from '@ligo/titles';
import { and, asc, eq, isNotNull, ne } from 'drizzle-orm';

// The MVP of each map and of the match, for the casters (maintainer, 17 December 2026): from the
// rounds the replays give, before any result is reported, since the casters send their own
// recording as soon as a map ends. Every player of the match can be it, stats consent or not: it is
// part of the match (M-36). Never a result, and never on the public pages.

const { game, gameRound, player, replaySegment, roundPlayer, segmentRound } = schema;

type Side = 'a' | 'b';

/** One player's totals on one map, with the rounds played on each operator. */
interface PlayerFacts {
  key: string;
  side: Side;
  name: string;
  totals: Record<string, number>;
  attack: Record<string, number>;
  defense: Record<string, number>;
}

export interface GameFacts {
  n: number;
  map: string | null;
  rounds: number;
  players: PlayerFacts[];
}

/** Why a caster may want to show a player, besides the MVP and the SVP. */
export const MVP_REASONS = ['kills', 'kd', 'opening', 'clutch', 'kost', 'hs'] as const;
export type MvpReason = (typeof MVP_REASONS)[number];

export interface MvpPlayerRow {
  key: string;
  side: Side;
  name: string;
  score: number;
  totals: Record<string, number>;
  kd: number | null;
  /** Shares from 0 to 1. */
  kost: number | null;
  hs: number | null;
  /** The most played operator on each side of the map. */
  attack: string | null;
  defense: string | null;
  /** What the player did better than everyone else, or with one other player at most. */
  best: MvpReason[];
}

export interface MvpBoard {
  /** Best first. */
  players: MvpPlayerRow[];
  mvp: string | null;
  svp: string | null;
}

export interface MatchMvp {
  /** The maps Ligo has figures for, in play order. */
  games: (MvpBoard & { n: number; map: string | null; rounds: number })[];
  /** The whole match, over those maps; null without any. */
  match: (MvpBoard & { counted: number; played: number; decided: boolean }) | null;
}

/** The facts of each map of a match, from its replays' counted rounds. */
export function matchFacts(db: Pick<Db, 'select'>, matchId: number): GameFacts[] {
  const rows = db
    .select({
      n: game.n,
      map: game.map,
      round: gameRound.n,
      facts: roundPlayer,
      name: player.displayName,
      attackerIdx: segmentRound.attackerIdx,
      teamMap: replaySegment.teamMapJson,
    })
    .from(game)
    .innerJoin(gameRound, eq(gameRound.gameId, game.id))
    .innerJoin(
      roundPlayer,
      and(eq(roundPlayer.segmentId, gameRound.segmentId), eq(roundPlayer.localN, gameRound.localN)),
    )
    .innerJoin(
      segmentRound,
      and(
        eq(segmentRound.segmentId, gameRound.segmentId),
        eq(segmentRound.localN, gameRound.localN),
      ),
    )
    .innerJoin(replaySegment, eq(replaySegment.id, gameRound.segmentId))
    .leftJoin(player, eq(player.id, roundPlayer.playerId))
    .where(
      and(
        eq(game.matchId, matchId),
        ne(game.status, 'void'),
        eq(gameRound.kind, 'replay'),
        isNotNull(gameRound.n),
      ),
    )
    .orderBy(asc(game.n), asc(gameRound.n))
    .all();
  const games = new Map<number, GameFacts & { seen: Set<number> }>();
  for (const { facts: p, ...row } of rows) {
    const side = row.teamMap?.[p.sideIdx];
    if (side === undefined) continue;
    const entry = games.get(row.n) ?? {
      n: row.n,
      map: row.map,
      rounds: 0,
      players: [],
      seen: new Set<number>(),
    };
    games.set(row.n, entry);
    entry.seen.add(row.round ?? 0);
    const key = keyOf(p);
    let line = entry.players.find((candidate) => candidate.key === key);
    if (!line) {
      line = { key, side, name: row.name ?? p.name, totals: {}, attack: {}, defense: {} };
      entry.players.push(line);
    }
    const { totals } = line;
    const add = (metric: string, value: number | boolean) => {
      totals[metric] = (totals[metric] ?? 0) + Number(value);
    };
    add('rounds_played', 1);
    add('kills', p.kills);
    add('deaths', p.died);
    add('assists', p.assists);
    add('headshots', p.headshots);
    add('rounds_kost', p.kost);
    add('opening_kills', p.openingKill);
    add('opening_deaths', p.openingDeath);
    add('trade_kills', p.tradeKills);
    add('clutch_attempts', p.clutchVs > 0);
    add('clutch_wins', p.clutchWon);
    if (p.operator !== null) {
      const operators = row.attackerIdx === p.sideIdx ? line.attack : line.defense;
      operators[p.operator] = (operators[p.operator] ?? 0) + 1;
    }
  }
  return [...games.values()].map(({ seen, ...entry }) => ({ ...entry, rounds: seen.size }));
}

/**
 * Names a player in the pages' forms. One Ligo does not know yet goes by a hash of their account:
 * a page never shows a profile ID (M-42).
 */
const keyOf = (row: { playerId: number | null; account: string | null; name: string }): string =>
  row.playerId === null
    ? `x${createHash('sha256')
        .update((row.account ?? row.name).toLowerCase())
        .digest('hex')
        .slice(0, 16)}`
    : `p${String(row.playerId)}`;

function addCounts(into: Record<string, number>, from: Readonly<Record<string, number>>): void {
  for (const [name, value] of Object.entries(from)) into[name] = (into[name] ?? 0) + value;
}

/** The players over several maps: totals are summed, never averaged. */
function together(games: readonly GameFacts[]): PlayerFacts[] {
  const players = new Map<string, PlayerFacts>();
  for (const line of games.flatMap((entry) => entry.players)) {
    const sum = players.get(line.key) ?? { ...line, totals: {}, attack: {}, defense: {} };
    players.set(line.key, sum);
    addCounts(sum.totals, line.totals);
    addCounts(sum.attack, line.attack);
    addCounts(sum.defense, line.defense);
  }
  return [...players.values()];
}

const mostPlayed = (operators: Readonly<Record<string, number>>): string | null =>
  Object.entries(operators).sort(
    ([x, roundsX], [y, roundsY]) => roundsY - roundsX || x.localeCompare(y),
  )[0]?.[0] ?? null;

function board(players: readonly PlayerFacts[], weights: MvpSettings, winner: Side | null) {
  const stats = statsOf('r6');
  const ranking = mvpRanking(players, weights, winner);
  const rows = ranking.players.map(({ attack, defense, ...line }) => {
    const derived = stats ? computeDerived(stats, line.totals) : {};
    return {
      ...line,
      kd: derived.kd ?? null,
      kost: derived.kost ?? null,
      hs: derived.hs ?? null,
      attack: mostPlayed(attack),
      defense: mostPlayed(defense),
    };
  });
  type Row = (typeof rows)[number];
  // A high headshot share over one or two kills says nothing: the upper half in kills only.
  const kills = rows.map((row) => row.totals.kills ?? 0).sort((x, y) => x - y);
  const enough = kills[Math.floor(kills.length / 2)] ?? 0;
  const figures: Record<MvpReason, (row: Row) => number | null> = {
    kills: (row) => row.totals.kills ?? 0,
    kd: (row) => row.kd,
    opening: (row) => row.totals.opening_kills ?? 0,
    clutch: (row) => row.totals.clutch_wins ?? 0,
    kost: (row) => row.kost,
    hs: (row) => ((row.totals.kills ?? 0) >= enough ? row.hs : null),
  };
  // A best figure three players share is no reason to show one of them.
  const best = new Map(
    MVP_REASONS.map((reason) => {
      const top = Math.max(0, ...rows.map((row) => figures[reason](row) ?? 0));
      const keys = rows.filter((row) => top > 0 && figures[reason](row) === top);
      return [reason, keys.length > 2 ? [] : keys.map((row) => row.key)];
    }),
  );
  return {
    mvp: ranking.mvp,
    svp: ranking.svp,
    players: rows.map((row): MvpPlayerRow => ({
      ...row,
      best: MVP_REASONS.filter((reason) => best.get(reason)?.includes(row.key)),
    })),
  };
}

/** Each map's ranking and the match's, the series being at the score the casters typed. */
export function matchMvp(
  games: readonly GameFacts[],
  weights: MvpSettings,
  live: Pick<BroadcastLive, 'games'>,
  bestOf: number,
): MatchMvp {
  const wins = (side: Side) => live.games.filter((entry) => entry.winner === side).length;
  const needed = Math.ceil(bestOf / 2);
  const winner = wins('a') >= needed ? 'a' : wins('b') >= needed ? 'b' : null;
  return {
    games: games.map(({ n, map, rounds, players }) => ({
      n,
      map,
      rounds,
      ...board(players, weights, null),
    })),
    match:
      games.length === 0
        ? null
        : {
            ...board(together(games), weights, winner),
            counted: games.length,
            played: Math.max(games.length, wins('a') + wins('b')),
            decided: winner !== null,
          },
  };
}

export interface MvpShown {
  board: MvpBoard;
  row: MvpPlayerRow;
  /** The map shown; null for the match. */
  game: { n: number; map: string | null } | null;
  /** Whether a caster chose this player, or it is the MVP by itself. */
  chosen: boolean;
}

/**
 * Who a scene shows: the MVP of the last map with figures, or of the match, unless a caster chose
 * someone. A choice ends when the next map's figures arrive, so an old one never stays on air.
 */
export function mvpShown(
  mvp: MatchMvp,
  live: Pick<BroadcastLive, 'mvp'>,
  scope: 'map' | 'match',
): MvpShown | null {
  const latest = mvp.games.at(-1);
  if (!latest) return null;
  const choice = live.mvp?.[scope] ?? null;
  const current = choice?.latest === latest.n ? choice : null;
  const picked =
    scope === 'match'
      ? mvp.match
      : (mvp.games.find((entry) => entry.n === current?.game) ?? latest);
  if (!picked) return null;
  const game = scope === 'map' && 'n' in picked ? { n: picked.n, map: picked.map } : null;
  const chosen = picked.players.find((row) => row.key === current?.player);
  const row = chosen ?? picked.players.find((entry) => entry.key === picked.mvp);
  return row ? { board: picked, row, game, chosen: chosen !== undefined } : null;
}

export interface MvpChoice {
  scope: 'map' | 'match';
  game: number | null;
  /** Null goes back to the MVP. */
  player: string | null;
}

/** The live score with a caster's choice in it; null when the choice names nobody on the board. */
export function withMvpChoice(
  live: BroadcastLive,
  mvp: MatchMvp,
  choice: MvpChoice,
): BroadcastLive | null {
  const shown = { map: null, match: null, ...live.mvp };
  const latest = mvp.games.at(-1)?.n;
  if (latest === undefined) return null;
  if (choice.scope === 'match') {
    if (choice.player === null) return { ...live, mvp: { ...shown, match: null } };
    if (!mvp.match?.players.some((row) => row.key === choice.player)) return null;
    return {
      ...live,
      mvp: { ...shown, match: { game: null, player: choice.player, latest } },
    };
  }
  const picked = mvp.games.find((entry) => entry.n === choice.game);
  if (!picked) return null;
  const player = choice.player ?? picked.mvp;
  if (player === null || !picked.players.some((row) => row.key === player)) return null;
  // The last map's MVP is what the scene shows by itself.
  const own = picked.n === latest && player === picked.mvp;
  return { ...live, mvp: { ...shown, map: own ? null : { game: picked.n, player, latest } } };
}

const REHEARSAL_OPERATORS = {
  attack: ['Nomad', 'Ace', 'Dokkaebi', 'Thermite', 'Flores'],
  defense: ['Jäger', 'Smoke', 'Azami', 'Mute', 'Mira'],
} as const;

/**
 * A rehearsal's figures: made up, the same at each refresh, for each map the caster gave a
 * winner, with players named after their team's tag so that nobody real is shown any.
 */
export function rehearsalFacts(
  rehearsal: Pick<BroadcastRehearsal, 'teams' | 'live'>,
  maps: readonly (string | null)[],
): GameFacts[] {
  return rehearsal.live.games.flatMap((entry, index): GameFacts[] => {
    if (entry.winner === null) return [];
    const n = index + 1;
    const typed = (entry.score_a ?? 0) + (entry.score_b ?? 0);
    const rounds = typed > 0 ? typed : 12;
    const players = (['a', 'b'] as const).flatMap((side) =>
      REHEARSAL_OPERATORS.attack.map((_, i): PlayerFacts => {
        const seed = createHash('sha256')
          .update(`${String(n)}${side}${String(i)}`)
          .digest();
        const roll = (at: number, max: number) => (seed[at] ?? 0) % (max + 1);
        const won = side === entry.winner;
        const kills = 4 + roll(0, 6) + (won ? 3 : 0);
        const half = Math.ceil(rounds / 2);
        const operator = (list: readonly string[]) => list[(i + n) % list.length] ?? '';
        return {
          key: `r${side}${String(i + 1)}`,
          side,
          name: `${rehearsal.teams[side].tag ?? rehearsal.teams[side].name} ${String(i + 1)}`,
          totals: {
            rounds_played: rounds,
            kills,
            deaths: Math.min(rounds, 5 + roll(1, 4) - (won ? 2 : 0)),
            assists: roll(2, 5),
            headshots: Math.min(kills, 1 + roll(3, 6)),
            rounds_kost: Math.min(rounds, half + roll(4, 4)),
            opening_kills: roll(5, 3),
            opening_deaths: roll(6, 2),
            trade_kills: roll(7, 3),
            clutch_attempts: 1 + roll(8, 1),
            clutch_wins: roll(9, 1),
          },
          attack: { [operator(REHEARSAL_OPERATORS.attack)]: half },
          defense: { [operator(REHEARSAL_OPERATORS.defense)]: rounds - half },
        };
      }),
    );
    return [{ n, map: maps[index] ?? null, rounds, players }];
  });
}
