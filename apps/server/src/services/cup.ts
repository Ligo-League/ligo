import { randomInt } from 'node:crypto';
import {
  computeStandings,
  cupRoundSchema,
  cupRoundTimes,
  drawSeeds,
  resolveBracket,
  singleElimination,
  stageConfigSchema,
  type BracketOutcome,
  type CupRound,
} from '@ligo/core';
import { loadStandingsInput, schema, type Db } from '@ligo/db';
import { and, asc, eq, inArray } from 'drizzle-orm';
import { z } from 'zod';
import { openSeason } from './admin-seasons.ts';
import type { OrgUser } from './orgs.ts';
import { competitionPath, seasonSlug } from './paths.ts';

// The Coupe de France on Ligo (design doc section 5, "Brackets"; maintainer, 1 and 2 December
// 2026): a single-elimination stage across the divisions. Staff give the seed order, where a team
// without a place in the divisions can be invited (AR3SS ESPORT, with RCK Esport's seed), and the
// days and format of each round. Every match of the bracket exists from the start; a side waits
// as `winner_of` until the match before it is decided, then holds the winner's entry.

const { auditLog, division, game, match, matchSlot, slot, stage, stageEntry, team } = schema;

type Tx = Parameters<Parameters<Db['transaction']>[0]>[0];

export type CupSeedInput = { slotId: number } | { teamId: number };

type Key = { orgSlug: string; compSlug: string; staffIds: readonly number[]; seasonId: number };

export interface CreateCupRequest {
  /** Seed 1 first. */
  seeds: CupSeedInput[];
  /** Round 1 first, one per round of the bracket; checked here, as typed on the admin page. */
  rounds: unknown[];
  /**
   * Draw the seeds at random (maintainer, 1 December 2026: the players asked for it): the teams
   * given are placed in a random order, which decides the pairings and the byes. Off: the order
   * given, the ranking by default.
   */
  draw?: boolean;
}

/** A cryptographic number in [0, 1): a draw nobody can predict from the server's state. */
const secureRandom = () => randomInt(0, 2 ** 32) / 2 ** 32;

export type CreateCupError =
  | 'not_found'
  | 'not_allowed'
  | 'cup_exists'
  | 'too_few_teams'
  | 'unknown_team'
  | 'duplicate_team'
  | 'wrong_round_count'
  | 'invalid_rounds';

export type CreateCupReply =
  { ok: true; stageId: number; matchCount: number } | { ok: false; error: CreateCupError };

/**
 * The organisation's owner or the competition's staff create the season's cup on its admin page,
 * published at once: its stage, the seeded entries and every match of the bracket, the first
 * ones between known teams. Audited in the same transaction. One cup per season.
 */
export function createCup(
  db: Db,
  user: OrgUser,
  key: Key,
  typed: CreateCupRequest,
  now: number,
  random: () => number = secureRandom,
): CreateCupReply {
  const access = openSeason(db, user, key);
  if (!access.ok) return access;
  const { orgRow, row: competitionRow, seasonRow } = access;
  // A draw shuffles the places in the ranking; each seed keeps its team's place for the sides.
  const order =
    typed.draw === true
      ? drawSeeds(
          typed.seeds.map((_, index) => index),
          random,
        )
      : null;
  const request = order
    ? { ...typed, seeds: order.flatMap((index) => typed.seeds[index] ?? []) }
    : typed;
  const ranks = order?.map((index) => index + 1);
  const built = singleElimination(request.seeds.length);
  if (!built.ok) return { ok: false, error: 'too_few_teams' };
  if (request.rounds.length !== built.rounds) return { ok: false, error: 'wrong_round_count' };
  const rounds = z.array(cupRoundSchema).safeParse(request.rounds);
  if (!rounds.success) return { ok: false, error: 'invalid_rounds' };
  const timeZone = competitionRow.schedulingJson.time_zone;

  return db.transaction((tx): CreateCupReply => {
    const stages = tx.select().from(stage).where(eq(stage.seasonId, seasonRow.id)).all();
    if (stages.some((row) => row.kind === 'single_elim')) return { ok: false, error: 'cup_exists' };

    const teams = request.seeds.map((seed) => teamOfSeed(tx, seasonRow.id, orgRow.id, seed));
    if (teams.some((teamId) => teamId === null)) return { ok: false, error: 'unknown_team' };
    if (new Set(teams).size !== teams.length) return { ok: false, error: 'duplicate_team' };

    const config = stageConfigSchema.parse({ rounds: rounds.data, ...(ranks ? { ranks } : {}) });
    const created = tx
      .insert(stage)
      .values({
        seasonId: seasonRow.id,
        divisionId: null,
        ord: Math.max(0, ...stages.map((row) => row.ord)) + 1,
        kind: 'single_elim',
        configJson: config,
        status: 'published',
      })
      .returning({ id: stage.id })
      .get();
    const entryOfSeed = new Map<number, number>();
    request.seeds.forEach((seed, index) => {
      const values = 'slotId' in seed ? { slotId: seed.slotId } : { teamId: seed.teamId };
      const entry = tx
        .insert(stageEntry)
        .values({ stageId: created.id, seed: index + 1, ...values })
        .returning({ id: stageEntry.id })
        .get();
      entryOfSeed.set(index + 1, entry.id);
    });

    // Rounds in order, so that a match's feeders exist before it.
    const matchOfNode = new Map<string, number>();
    for (const node of built.matches) {
      const round = rounds.data[node.round - 1] as CupRound;
      const times = cupRoundTimes(round, timeZone);
      const row = tx
        .insert(match)
        .values({
          stageId: created.id,
          bracketNode: node.node,
          bestOf: round.best_of,
          windowStart: times.start,
          windowEnd: times.end,
          scheduledAt: times.fixedAt,
        })
        .returning({ id: match.id })
        .get();
      matchOfNode.set(node.node, row.id);
      tx.insert(matchSlot)
        .values(
          (['a', 'b'] as const).map((side) => {
            const source = node[side];
            return source.kind === 'seed'
              ? {
                  matchId: row.id,
                  side,
                  sourceKind: 'entry' as const,
                  sourceRef: entryOfSeed.get(source.seed) ?? 0,
                }
              : {
                  matchId: row.id,
                  side,
                  sourceKind: 'winner_of' as const,
                  sourceRef: matchOfNode.get(source.node) ?? 0,
                };
          }),
        )
        .run();
    }

    tx.insert(auditLog)
      .values({
        actorPlayerId: user.playerId,
        actorKind: 'user',
        action: 'cup.create',
        entity: 'stage',
        entityId: String(created.id),
        beforeJson: null,
        afterJson: {
          seasonId: seasonRow.id,
          seeds: request.seeds.map((seed, index) => ({ seed: index + 1, ...seed })),
          rounds: config.rounds,
          draw: request.draw === true,
        },
        at: now,
      })
      .run();
    return { ok: true, stageId: created.id, matchCount: built.matches.length };
  });
}

/** A team the cup can seed: by its slot in a division, or invited by its team. */
export interface CupCandidate {
  /** `slot:<id>` or `team:<id>`, as the admin form sends it back. */
  value: string;
  name: string;
  tag: string;
  /** The division and official rank, for a team with a place; null for one to invite. */
  place: { division: string; rank: number; excluded: boolean } | null;
}

export type CupAdminView =
  | {
      ok: true;
      org: { name: string; slug: string };
      competition: { name: string; slug: string };
      season: { id: number; name: string };
      /** The cup's stage, once created. */
      cupStageId: number | null;
      /** Its public bracket page. */
      bracketPath: string;
      /** The seed order Ligo suggests: each division's official table, top division first, without excluded teams. */
      suggested: string[];
      candidates: CupCandidate[];
    }
  | { ok: false; error: 'not_found' | 'not_allowed' };

/** The season's cup page for staff: the suggested seeds and every team that can be seeded. */
export function cupAdmin(db: Db, user: OrgUser, key: Key): CupAdminView {
  const access = openSeason(db, user, key);
  if (!access.ok) return access;
  const { orgRow, row: competitionRow, seasonRow } = access;
  const cupStage = db
    .select({ id: stage.id })
    .from(stage)
    .where(and(eq(stage.seasonId, seasonRow.id), eq(stage.kind, 'single_elim')))
    .get();

  const candidates: CupCandidate[] = [];
  const suggested: string[] = [];
  const divisions = db
    .select()
    .from(division)
    .where(eq(division.seasonId, seasonRow.id))
    .orderBy(asc(division.level), asc(division.name))
    .all();
  const placed = new Set<number>();
  for (const row of divisions) {
    const robin = db
      .select({ id: stage.id })
      .from(stage)
      .where(and(eq(stage.divisionId, row.id), eq(stage.kind, 'round_robin')))
      .get();
    const data = robin && loadStandingsInput(db, robin.id);
    const standings = data ? computeStandings(data.input) : null;
    if (!data || !standings?.ok) continue;
    for (const standing of standings.rows) {
      const entry = data.teams.find((candidate) => candidate.entry === standing.entry);
      if (!entry) continue;
      // The place's team now, which plays its cup matches, even when another team played its
      // league matches (`ruleset.slot_team_change`).
      const holder = db
        .select({ id: team.id, name: team.name, tag: team.tag })
        .from(slot)
        .innerJoin(team, eq(slot.teamId, team.id))
        .where(eq(slot.id, entry.slotId))
        .get() ?? { id: entry.teamId, name: entry.name, tag: entry.tag };
      placed.add(holder.id);
      const value = `slot:${String(entry.slotId)}`;
      candidates.push({
        value,
        name: holder.name,
        tag: holder.tag,
        place: { division: row.name, rank: standing.rank, excluded: standing.excluded },
      });
      if (!standing.excluded) suggested.push(value);
    }
  }
  const others = db
    .select({ id: team.id, name: team.name, tag: team.tag, title: team.title })
    .from(team)
    .where(eq(team.orgId, orgRow.id))
    .orderBy(asc(team.name))
    .all();
  for (const other of others) {
    if (placed.has(other.id) || other.title !== competitionRow.title) continue;
    candidates.push({
      value: `team:${String(other.id)}`,
      name: other.name,
      tag: other.tag,
      place: null,
    });
  }
  return {
    ok: true,
    org: { name: orgRow.name, slug: orgRow.slug },
    competition: { name: competitionRow.name, slug: competitionRow.slug },
    season: { id: seasonRow.id, name: seasonRow.name },
    cupStageId: cupStage?.id ?? null,
    bracketPath: `${competitionPath(orgRow.slug, competitionRow.slug)}/${seasonSlug(seasonRow)}/bracket`,
    suggested,
    candidates,
  };
}

/** A seed as the admin form sends it (`slot:12`, `team:40`), or null. */
export function readCupSeed(value: string): CupSeedInput | null {
  const found = /^(slot|team):(\d{1,9})$/.exec(value);
  if (!found) return null;
  const id = Number(found[2]);
  return found[1] === 'slot' ? { slotId: id } : { teamId: id };
}

/**
 * The team a seed names: a slot of one of the season's divisions, or a team of the league's
 * organisation invited directly. Null when it names neither.
 */
function teamOfSeed(tx: Tx, seasonId: number, orgId: number, seed: CupSeedInput): number | null {
  if ('slotId' in seed) {
    const row = tx
      .select({ teamId: slot.teamId })
      .from(slot)
      .innerJoin(division, eq(slot.divisionId, division.id))
      .where(and(eq(slot.id, seed.slotId), eq(division.seasonId, seasonId)))
      .get();
    return row?.teamId ?? null;
  }
  const row = tx
    .select({ id: team.id })
    .from(team)
    .where(and(eq(team.id, seed.teamId), eq(team.orgId, orgId)))
    .get();
  return row?.id ?? null;
}

/**
 * Who won a counted cup match: a forfeit is lost by the side that forfeited, or by both when
 * neither showed up; a validated match is won by the side that won more maps. Null otherwise.
 */
function outcomeOf(
  status: string,
  games: readonly { scoreA: number; scoreB: number; forfeitSide: string | null }[],
): BracketOutcome | null {
  if (status === 'forfeit') {
    const side = games[0]?.forfeitSide;
    if (side === 'both') return 'none';
    if (side === 'a') return 'b';
    if (side === 'b') return 'a';
    return null;
  }
  if (status !== 'validated') return null;
  const won = games.reduce((sum, row) => sum + Math.sign(row.scoreA - row.scoreB), 0);
  return won > 0 ? 'a' : won < 0 ? 'b' : null;
}

/**
 * Brings a cup's match sides in line with its results, in the caller's transaction: a decided
 * match's winner fills the next match, and a winner whose result was taken back leaves it again.
 * A match that already has a result is never changed. Each change is audited as the system.
 * Returns the matches whose two teams became known. Does nothing for another kind of stage.
 */
export function syncCup(tx: Tx, stageId: number, now: number): number[] {
  const stageRow = tx.select().from(stage).where(eq(stage.id, stageId)).get();
  if (stageRow?.kind !== 'single_elim') return [];
  const entries = tx.select().from(stageEntry).where(eq(stageEntry.stageId, stageId)).all();
  const built = singleElimination(entries.length);
  if (!built.ok) return [];
  const entryOfSeed = new Map(entries.map((entry) => [entry.seed, entry.id]));

  const rows = tx.select().from(match).where(eq(match.stageId, stageId)).all();
  const ids = rows.map((row) => row.id);
  const matchOfNode = new Map(rows.map((row) => [row.bracketNode, row]));
  const games = tx
    .select()
    .from(game)
    .where(and(inArray(game.matchId, ids), eq(game.status, 'final')))
    .all();
  const outcomes = new Map<string, BracketOutcome>();
  for (const row of rows) {
    const outcome = outcomeOf(
      row.status,
      games.filter((candidate) => candidate.matchId === row.id),
    );
    if (outcome !== null && row.bracketNode !== null) outcomes.set(row.bracketNode, outcome);
  }
  const resolved = resolveBracket(built.matches, outcomes);
  // A result recorded for a match whose teams are no longer both known: staff must sort it out
  // by hand; nothing is moved meanwhile.
  if (!resolved.ok) return [];

  const slots = tx.select().from(matchSlot).where(inArray(matchSlot.matchId, ids)).all();
  const ready: number[] = [];
  for (const node of built.matches) {
    const row = matchOfNode.get(node.node);
    const state = resolved.nodes.get(node.node);
    if (!row || !state || row.status !== 'scheduled') continue;
    const changes: { side: 'a' | 'b'; before: unknown; after: unknown }[] = [];
    for (const side of ['a', 'b'] as const) {
      const participant = state[side];
      const source = node[side];
      const wanted =
        participant.kind === 'seed'
          ? { sourceKind: 'entry' as const, sourceRef: entryOfSeed.get(participant.seed) ?? 0 }
          : source.kind === 'winner_of'
            ? {
                sourceKind: 'winner_of' as const,
                sourceRef: matchOfNode.get(source.node)?.id ?? 0,
              }
            : null;
      const stored = slots.find(
        (candidate) => candidate.matchId === row.id && candidate.side === side,
      );
      if (!wanted || !stored) continue;
      if (stored.sourceKind === wanted.sourceKind && stored.sourceRef === wanted.sourceRef)
        continue;
      tx.update(matchSlot)
        .set(wanted)
        .where(and(eq(matchSlot.matchId, row.id), eq(matchSlot.side, side)))
        .run();
      changes.push({
        side,
        before: { sourceKind: stored.sourceKind, sourceRef: stored.sourceRef },
        after: wanted,
      });
    }
    if (changes.length === 0) continue;
    tx.insert(auditLog)
      .values({
        actorKind: 'system',
        action: 'cup.advance',
        entity: 'match',
        entityId: String(row.id),
        beforeJson: Object.fromEntries(changes.map((change) => [change.side, change.before])),
        afterJson: Object.fromEntries(changes.map((change) => [change.side, change.after])),
        at: now,
      })
      .run();
    if (state.a.kind === 'seed' && state.b.kind === 'seed') ready.push(row.id);
  }
  return ready;
}
