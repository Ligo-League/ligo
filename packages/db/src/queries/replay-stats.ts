import { and, eq, inArray, isNotNull, isNull, ne } from 'drizzle-orm';
import type { Tx } from '../client.ts';
import * as schema from '../schema/index.ts';
import { listLeagueMatches } from './matches.ts';

// Replay stats (design doc section 9, level 1; phase 5-11): a game whose stitch applies (by
// itself, or as staff decided) gets each Ligo player's totals over its counted rounds, source
// `replay`, verified, and they replace the stat grid's. Plants and defuses wait for the parser
// (M-50). The match lineup becomes the players the replays show on each side, as a stat sheet's
// does, so player pages and MOSS files follow who played. A side with a player Ligo does not know
// yet keeps the lineup it had too, until staff link them (M-64).

const { game, gameRound, lineup, lineupMember, replaySegment, roundPlayer, stat, statSheet } =
  schema;

type Side = 'a' | 'b';
type Totals = Record<string, number>;

/** Each player's totals in the game, and the side the replays show them on. */
function replayTotals(tx: Tx, gameId: number): Map<number, { side: Side; totals: Totals }> {
  const rows = tx
    .select({ player: roundPlayer, teamMap: replaySegment.teamMapJson })
    .from(gameRound)
    .innerJoin(
      roundPlayer,
      and(eq(roundPlayer.segmentId, gameRound.segmentId), eq(roundPlayer.localN, gameRound.localN)),
    )
    .innerJoin(replaySegment, eq(replaySegment.id, gameRound.segmentId))
    .where(
      and(
        eq(gameRound.gameId, gameId),
        eq(gameRound.kind, 'replay'),
        isNotNull(roundPlayer.playerId),
      ),
    )
    .all();
  const out = new Map<number, { side: Side; totals: Totals }>();
  for (const { player, teamMap } of rows) {
    const side = teamMap?.[player.sideIdx];
    if (player.playerId === null || side === undefined) continue;
    const entry = out.get(player.playerId) ?? { side, totals: {} };
    const add = (key: string, value: number | boolean) => {
      entry.totals[key] = (entry.totals[key] ?? 0) + Number(value);
    };
    add('rounds_played', 1);
    add('kills', player.kills);
    add('deaths', player.died);
    add('assists', player.assists);
    add('headshots', player.headshots);
    add('rounds_kost', player.kost);
    add('rounds_survived', player.survived);
    add('opening_kills', player.openingKill);
    add('opening_deaths', player.openingDeath);
    add('trade_kills', player.tradeKills);
    add('traded_deaths', player.traded);
    add('clutch_attempts', player.clutchVs > 0);
    add('clutch_wins', player.clutchWon);
    out.set(player.playerId, entry);
  }
  return out;
}

/** The sides with a player in the game's counted rounds whose account Ligo does not know. */
function unknownSides(tx: Tx, gameId: number): Set<Side> {
  const rows = tx
    .selectDistinct({ sideIdx: roundPlayer.sideIdx, teamMap: replaySegment.teamMapJson })
    .from(gameRound)
    .innerJoin(
      roundPlayer,
      and(eq(roundPlayer.segmentId, gameRound.segmentId), eq(roundPlayer.localN, gameRound.localN)),
    )
    .innerJoin(replaySegment, eq(replaySegment.id, gameRound.segmentId))
    .where(
      and(eq(gameRound.gameId, gameId), eq(gameRound.kind, 'replay'), isNull(roundPlayer.playerId)),
    )
    .all();
  return new Set(
    rows.flatMap(({ sideIdx, teamMap }) => {
      const side = teamMap?.[sideIdx];
      return side === undefined ? [] : [side];
    }),
  );
}

/** The game's replay stats, written again from its counted rounds; the grid's are replaced. */
export function writeReplayStats(tx: Tx, gameId: number): void {
  const row = tx.select().from(game).where(eq(game.id, gameId)).get();
  if (!row) return;
  const totals = replayTotals(tx, gameId);
  tx.delete(stat).where(eq(stat.gameId, gameId)).run();
  tx.delete(statSheet).where(eq(statSheet.gameId, gameId)).run();
  for (const [playerId, entry] of totals) {
    for (const [metric, value] of Object.entries(entry.totals)) {
      tx.insert(stat)
        .values({ gameId, playerId, metric, value, source: 'replay', verified: true })
        .run();
    }
  }
  tx.update(game).set({ statsSource: 'replay' }).where(eq(game.id, gameId)).run();
  refreshReplayLineup(tx, row.matchId);
}

/** A game whose stitch no longer applies loses its replay stats; manual ones are not touched. */
export function clearReplayStats(tx: Tx, gameId: number): void {
  const row = tx.select().from(game).where(eq(game.id, gameId)).get();
  if (row?.statsSource !== 'replay') return;
  tx.delete(stat)
    .where(and(eq(stat.gameId, gameId), eq(stat.source, 'replay')))
    .run();
  tx.update(game).set({ statsSource: 'none' }).where(eq(game.id, gameId)).run();
}

/**
 * Each side's lineup: the players the replay games show on it, and its members who have stats in
 * the match's other games. Where the replays show someone unknown, nobody is taken out, and a side
 * that announced no one stays so (its roster's starters), or it would be short. Roles stay as they were; a new player is a starter.
 */
function refreshReplayLineup(tx: Tx, matchId: number): void {
  const [found] = listLeagueMatches(tx, { matchId });
  if (!found) return;
  const games = tx
    .select()
    .from(game)
    .where(and(eq(game.matchId, matchId), ne(game.status, 'void')))
    .all();
  const fromReplays = new Map<number, Side>();
  const unknown = new Set<Side>();
  for (const row of games.filter((g) => g.statsSource === 'replay')) {
    for (const side of unknownSides(tx, row.id)) unknown.add(side);
    for (const [playerId, entry] of replayTotals(tx, row.id)) fromReplays.set(playerId, entry.side);
  }
  const otherGames = games.filter((g) => g.statsSource !== 'replay').map((g) => g.id);
  const withOtherStats = new Set(
    otherGames.length === 0
      ? []
      : tx
          .selectDistinct({ playerId: stat.playerId })
          .from(stat)
          .where(inArray(stat.gameId, otherGames))
          .all()
          .map((r) => r.playerId),
  );

  for (const side of ['a', 'b'] as const) {
    let lineupRow = tx
      .select()
      .from(lineup)
      .where(and(eq(lineup.matchId, matchId), eq(lineup.side, side)))
      .get();
    lineupRow ??= tx
      .insert(lineup)
      .values({ matchId, side, teamId: found[side].teamId })
      .returning()
      .get();
    const before = tx
      .select()
      .from(lineupMember)
      .where(eq(lineupMember.lineupId, lineupRow.id))
      .all();
    if (unknown.has(side) && before.length === 0) continue;
    const roles = new Map(before.map((m) => [m.playerId, m.role]));
    const keep = new Set([
      ...[...fromReplays].flatMap(([playerId, at]) => (at === side ? [playerId] : [])),
      ...before.flatMap((m) =>
        (unknown.has(side) || withOtherStats.has(m.playerId)) && !fromReplays.has(m.playerId)
          ? [m.playerId]
          : [],
      ),
    ]);
    tx.delete(lineupMember).where(eq(lineupMember.lineupId, lineupRow.id)).run();
    for (const playerId of keep) {
      tx.insert(lineupMember)
        .values({ lineupId: lineupRow.id, playerId, role: roles.get(playerId) ?? 'starter' })
        .run();
    }
  }
}
