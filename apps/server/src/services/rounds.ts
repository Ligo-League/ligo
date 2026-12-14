import { listLeagueMatches, schema, type Db } from '@ligo/db';
import { and, asc, eq, inArray, isNotNull } from 'drizzle-orm';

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
