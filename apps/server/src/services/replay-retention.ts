import { schema, type Db } from '@ligo/db';
import type { ObjectStore } from '@ligo/storage';
import { and, eq, inArray, isNotNull, isNull } from 'drizzle-orm';

// Raw replay files are kept for re-parsing after a parser fix, disputes and investigations
// (design doc section 8, retention): `replays.raw_retention_seasons` seasons after the match's
// own (1 by default), then deleted, once that many later seasons of the competition are closed.
// The parsed reading, the round facts and the stats stay forever. A match whose files staff hold
// during an investigation keeps them. The row stays, `raw_status` deleted.

const { auditLog, competition, match, replayFile, season, stage } = schema;

/** Files deleted per tick: a season's worth spreads over a few minutes. */
const BATCH = 50;

export interface DueRaw {
  id: number;
  matchId: number;
  key: string;
}

/** The raw files to delete now, oldest first. */
export function dueRawReplays(db: Pick<Db, 'select'>): DueRaw[] {
  const seasons = db.select().from(season).all();
  /** Each closed season whose raw files are due: enough later seasons are closed. */
  const due = new Set<number>();
  const keep = new Map(
    db
      .select({ id: competition.id, ruleset: competition.rulesetJson })
      .from(competition)
      .all()
      .map((row) => [row.id, row.ruleset.replays.raw_retention_seasons]),
  );
  for (const row of seasons) {
    if (row.status !== 'closed') continue;
    const later = seasons.filter(
      (other) =>
        other.competitionId === row.competitionId &&
        other.status === 'closed' &&
        other.startsOn > row.startsOn,
    ).length;
    if (later >= (keep.get(row.competitionId) ?? 1)) due.add(row.id);
  }
  if (due.size === 0) return [];
  return db
    .select({ id: replayFile.id, matchId: replayFile.matchId, key: replayFile.rawKey })
    .from(replayFile)
    .innerJoin(match, eq(replayFile.matchId, match.id))
    .innerJoin(stage, eq(match.stageId, stage.id))
    .where(
      and(
        eq(replayFile.rawStatus, 'stored'),
        isNotNull(replayFile.rawKey),
        isNull(match.mossHeldAt),
        inArray(stage.seasonId, [...due]),
      ),
    )
    .orderBy(replayFile.id)
    .limit(BATCH)
    .all()
    .flatMap((row) =>
      row.key === null ? [] : [{ id: row.id, matchId: row.matchId, key: row.key }],
    );
}

/**
 * Deletes the raw files due: each from storage first, then marked deleted, with one audit row
 * per match. A file storage could not delete is tried again on the next tick.
 */
export async function deleteDueRawReplays(
  db: Db,
  objects: ObjectStore,
  now: number,
  onError: (details: object) => void,
): Promise<number> {
  const deleted: DueRaw[] = [];
  for (const file of dueRawReplays(db)) {
    try {
      await objects.delete(file.key);
      deleted.push(file);
    } catch {
      onError({ replayFileId: file.id });
    }
  }
  if (deleted.length === 0) return 0;
  db.transaction((tx) => {
    const byMatch = new Map<number, number[]>();
    for (const file of deleted) {
      tx.update(replayFile)
        .set({ rawStatus: 'deleted' })
        .where(and(eq(replayFile.id, file.id), eq(replayFile.rawStatus, 'stored')))
        .run();
      byMatch.set(file.matchId, [...(byMatch.get(file.matchId) ?? []), file.id]);
    }
    for (const [matchId, ids] of byMatch) {
      tx.insert(auditLog)
        .values({
          actorKind: 'system',
          action: 'match.replays_raw_delete',
          entity: 'match',
          entityId: String(matchId),
          afterJson: { replayFileIds: ids },
          at: now,
        })
        .run();
    }
  });
  return deleted.length;
}
