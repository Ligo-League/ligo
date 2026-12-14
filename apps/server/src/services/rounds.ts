import { listLeagueMatches, schema, type Db } from '@ligo/db';
import { and, asc, eq, inArray, isNotNull, ne } from 'drizzle-orm';

// A map's rounds for the match page's Manches tab (maintainer, 14 December 2026: clicking a
// round shows what happened in it). Facts come from the replays the stitch counted: who played
// what, the kill feed in feed order, how the round ended. Plants and defuses with their time
// wait for the parser (M-50): until then a round is planted only as its win condition says.
// Like the round strip, nothing shows before the result counts and the stitch applies.

const { game, gameRound, killEvent, player, replaySegment, roundPlayer, segmentRound } = schema;

type Side = 'a' | 'b';

export interface RoundPlayer {
  /** The player's place in the round's file, which events name. */
  idx: number;
  /** The Ligo player's name when the account is known, the in-game name otherwise. */
  name: string;
  /** The Ligo player's page; null for an account Ligo does not know. */
  slug: string | null;
  side: Side;
  operator: string | null;
  kills: number;
  died: boolean;
  assists: number;
  headshots: number;
  left: boolean;
  openingKill: boolean;
  openingDeath: boolean;
  clutchVs: number;
  clutchWon: boolean;
}

export interface RoundEvent {
  kind: 'kill' | 'death' | 'leave';
  /** Seconds since the action phase began; null when the round's clock never started. */
  elapsedS: number | null;
  actor: number | null;
  target: number | null;
  headshot: boolean;
  teamKill: boolean;
  trade: boolean;
}

export type RoundLine =
  | {
      kind: 'replay';
      n: number;
      winner: Side | null;
      /** The attacking team; null when the round's file is missing. */
      attacker: Side | null;
      site: string | null;
      /** The replay's own words: `KilledOpponents`, `Time`, `DefusedBomb`, `DisabledDefuser`… */
      winCondition: string | null;
      planted: boolean;
      players: RoundPlayer[];
      /** In feed order, never by clock. */
      events: RoundEvent[];
    }
  | {
      kind: 'awarded';
      n: number;
      winner: Side | null;
      /** Staff's reason for awarding the round without a replay. */
      reason: string | null;
    };

const countsResult = (status: string) => status === 'validated' || status === 'forfeit';

/** The counted rounds of a match's game `n`, in order; empty until they can be shown. */
export function gameRounds(db: Pick<Db, 'select'>, matchId: number, n: number): RoundLine[] {
  const [found] = listLeagueMatches(db, { matchId });
  if (!found || !countsResult(found.status)) return [];
  const row = db
    .select({ id: game.id, stitchStatus: game.stitchStatus })
    .from(game)
    .where(and(eq(game.matchId, matchId), eq(game.n, n)))
    .get();
  if (!row || (row.stitchStatus !== 'auto' && row.stitchStatus !== 'staff')) return [];
  const rounds = db
    .select()
    .from(gameRound)
    .where(and(eq(gameRound.gameId, row.id), isNotNull(gameRound.n)))
    .orderBy(asc(gameRound.n))
    .all();
  const segmentIds = [
    ...new Set(rounds.flatMap((round) => (round.segmentId === null ? [] : [round.segmentId]))),
  ];
  const teamMaps = new Map(
    segmentIds.length === 0
      ? []
      : db
          .select({ id: replaySegment.id, teamMap: replaySegment.teamMapJson })
          .from(replaySegment)
          .where(inArray(replaySegment.id, segmentIds))
          .all()
          .map((segment) => [segment.id, segment.teamMap] as const),
  );
  return rounds.map((round): RoundLine => {
    const n = round.n ?? 0;
    if (round.kind !== 'replay' || round.segmentId === null || round.localN === null) {
      return { kind: 'awarded', n, winner: round.winnerSide, reason: round.reason };
    }
    const segmentId = round.segmentId;
    const localN = round.localN;
    const teamMap = teamMaps.get(segmentId) ?? null;
    const sideOf = (idx: number | null): Side | null =>
      idx === null || teamMap === null ? null : (teamMap[idx] ?? null);
    const facts = db
      .select()
      .from(segmentRound)
      .where(and(eq(segmentRound.segmentId, segmentId), eq(segmentRound.localN, localN)))
      .get();
    const players = db
      .select({ row: roundPlayer, name: player.displayName, slug: player.slug })
      .from(roundPlayer)
      .leftJoin(player, eq(player.id, roundPlayer.playerId))
      .where(and(eq(roundPlayer.segmentId, segmentId), eq(roundPlayer.localN, localN)))
      .orderBy(asc(roundPlayer.idx))
      .all()
      .flatMap(({ row: p, name, slug }): RoundPlayer[] => {
        const side = sideOf(p.sideIdx);
        return side === null
          ? []
          : [
              {
                idx: p.idx,
                name: name ?? p.name,
                slug,
                side,
                operator: p.operator,
                kills: p.kills,
                died: p.died,
                assists: p.assists,
                headshots: p.headshots,
                left: p.left,
                openingKill: p.openingKill,
                openingDeath: p.openingDeath,
                clutchVs: p.clutchVs,
                clutchWon: p.clutchWon,
              },
            ];
      });
    const events = db
      .select()
      .from(killEvent)
      .where(and(eq(killEvent.segmentId, segmentId), eq(killEvent.localN, localN)))
      .orderBy(asc(killEvent.seq))
      .all()
      .map((e): RoundEvent => ({
        kind: e.kind,
        elapsedS: e.elapsedS,
        actor: e.actorIdx,
        target: e.targetIdx,
        headshot: e.headshot,
        teamKill: e.teamKill,
        trade: e.trade,
      }));
    return {
      kind: 'replay',
      n,
      winner: round.winnerSide,
      attacker: facts ? sideOf(facts.attackerIdx) : null,
      site: facts?.site ?? null,
      winCondition: facts?.winCondition ?? null,
      planted: facts?.planted ?? false,
      players,
      events,
    };
  });
}

export interface OperatorCount {
  operator: string;
  rounds: number;
}

export interface PlayerOperators {
  name: string;
  slug: string | null;
  /** The player's most played operators on each side, most rounds first, at most `top`. */
  attack: OperatorCount[];
  defense: OperatorCount[];
}

/**
 * Each player's most played operators in a match, on attack and on defence (maintainer,
 * 14 December 2026), over the rounds the match page shows: every map's counted replay rounds.
 */
export function matchOperators(
  db: Pick<Db, 'select'>,
  matchId: number,
  top = 2,
): Record<Side, PlayerOperators[]> {
  const out: Record<Side, PlayerOperators[]> = { a: [], b: [] };
  const [found] = listLeagueMatches(db, { matchId });
  if (!found || !countsResult(found.status)) return out;
  const rows = db
    .select({
      playerId: roundPlayer.playerId,
      inGame: roundPlayer.name,
      name: player.displayName,
      slug: player.slug,
      sideIdx: roundPlayer.sideIdx,
      operator: roundPlayer.operator,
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
        inArray(game.stitchStatus, ['auto', 'staff']),
        eq(gameRound.kind, 'replay'),
        isNotNull(gameRound.n),
      ),
    )
    .all();
  type Tally = {
    name: string;
    slug: string | null;
    rounds: number;
    attack: Map<string, number>;
    defense: Map<string, number>;
  };
  const tallies = new Map<string, { side: Side; tally: Tally }>();
  for (const row of rows) {
    const side = row.teamMap?.[row.sideIdx];
    if (side === undefined || row.operator === null) continue;
    // A Ligo player once, whatever name the files give them; an unknown account by its name.
    const key = row.playerId === null ? `${side}:${row.inGame}` : String(row.playerId);
    const entry = tallies.get(key) ?? {
      side,
      tally: {
        name: row.name ?? row.inGame,
        slug: row.slug,
        rounds: 0,
        attack: new Map<string, number>(),
        defense: new Map<string, number>(),
      },
    };
    const counts = row.attackerIdx === row.sideIdx ? entry.tally.attack : entry.tally.defense;
    counts.set(row.operator, (counts.get(row.operator) ?? 0) + 1);
    entry.tally.rounds += 1;
    tallies.set(key, entry);
  }
  const best = (counts: Map<string, number>): OperatorCount[] =>
    [...counts]
      .map(([operator, rounds]) => ({ operator, rounds }))
      .sort((x, y) => y.rounds - x.rounds || x.operator.localeCompare(y.operator))
      .slice(0, top);
  const ordered = [...tallies.values()].sort(
    (x, y) => y.tally.rounds - x.tally.rounds || x.tally.name.localeCompare(y.tally.name),
  );
  for (const { side, tally } of ordered) {
    out[side].push({
      name: tally.name,
      slug: tally.slug,
      attack: best(tally.attack),
      defense: best(tally.defense),
    });
  }
  return out;
}
