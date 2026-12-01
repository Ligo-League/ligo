import {
  cupRoundAt,
  cupRoundTimes,
  nodeRound,
  stageConfigSchema,
  type CupRound,
  type CupRoundTimes,
} from '@ligo/core';
import { schema, type Db, type LeagueMatch } from '@ligo/db';
import { and, eq, inArray } from 'drizzle-orm';

// What is different about a cup match (Coupe de France, maintainer, 1 and 2 December 2026): its
// round's own days and format, no extension, and seeds instead of ranks for who leads the veto
// (the lower seed, as the lower-ranked team in the league).

const { matchSlot, stage, stageEntry } = schema;

export const isCupMatch = (found: Pick<LeagueMatch, 'stageKind'>): boolean =>
  found.stageKind === 'single_elim';

/** The settings of the cup round the match belongs to; null outside a cup. */
export function cupRoundOf(
  db: Pick<Db, 'select'>,
  found: Pick<LeagueMatch, 'stageId' | 'stageKind' | 'bracketNode'>,
): CupRound | null {
  if (!isCupMatch(found)) return null;
  const round = nodeRound(found.bracketNode);
  const row = db
    .select({ config: stage.configJson })
    .from(stage)
    .where(eq(stage.id, found.stageId))
    .get();
  if (!row || round === null) return null;
  return cupRoundAt(stageConfigSchema.parse(row.config).rounds ?? [], round);
}

/** The instants of the match's cup round in the league's time zone; null outside a cup. */
export function cupTimesOf(
  db: Pick<Db, 'select'>,
  found: Pick<LeagueMatch, 'stageId' | 'stageKind' | 'bracketNode'>,
  timeZone: string,
): CupRoundTimes | null {
  const round = cupRoundOf(db, found);
  return round && cupRoundTimes(round, timeZone);
}

/** Each side's seed in the cup, from its stage entry; null when a side has none. */
export function cupSeedsOf(
  db: Pick<Db, 'select'>,
  found: Pick<LeagueMatch, 'id'>,
): { a: number; b: number } | null {
  const rows = db
    .select({ side: matchSlot.side, seed: stageEntry.seed })
    .from(matchSlot)
    .innerJoin(stageEntry, eq(matchSlot.sourceRef, stageEntry.id))
    .where(and(eq(matchSlot.matchId, found.id), inArray(matchSlot.sourceKind, ['entry'])))
    .all();
  const a = rows.find((row) => row.side === 'a')?.seed;
  const b = rows.find((row) => row.side === 'b')?.seed;
  return a === undefined || b === undefined ? null : { a, b };
}
