import { enqueueJob, schema } from '@ligo/db';
import { and, eq, ne } from 'drizzle-orm';
import { mismatchAlert, serverReading, type VerifyDeps } from './verify-replay.ts';

// `reparse_game` (design doc section 8, "Server jobs"): every stored raw file of a match read
// again with the worker's parser build, after a parser fix or at staff's request, then the match
// stitched again, so its rounds and replay stats follow the new reading. Each file's reading
// becomes the server's own (`verified`); a file that no longer reads, or is not the one hashed,
// is a mismatch for staff. Files whose raw copy is gone keep their reading.

const { replayFile } = schema;

export async function reparseMatch(
  deps: VerifyDeps,
  payload: Record<string, unknown>,
): Promise<void> {
  const { db } = deps;
  if (typeof payload.matchId !== 'number') throw new Error('reparse_game needs a matchId');
  const files = db
    .select()
    .from(replayFile)
    .where(and(eq(replayFile.matchId, payload.matchId), eq(replayFile.rawStatus, 'stored')))
    .all();
  const readings: {
    file: (typeof files)[number];
    reading: Awaited<ReturnType<typeof serverReading>>;
  }[] = [];
  // All read first: a file storage cannot give now makes the job run again, changing nothing.
  for (const file of files) readings.push({ file, reading: await serverReading(deps, file) });
  db.transaction((tx) => {
    for (const { file, reading } of readings) {
      tx.update(replayFile)
        .set(
          reading.ok
            ? { parsedJson: reading.unit, parserVersion: deps.parser.version, verified: 'verified' }
            : { verified: 'mismatch' },
        )
        .where(eq(replayFile.id, file.id))
        .run();
      if (!reading.ok) mismatchAlert(tx, file, deps.now());
    }
    if (readings.length > 0) {
      enqueueJob(tx, { kind: 'stitch_game', payload: { matchId: payload.matchId } }, deps.now());
    }
  });
}

/**
 * Matches with a stored raw file another parser build read: queued for `reparse_game` when the
 * worker starts with a new build, so a parser fix reaches every replay still kept.
 */
export function queueReparses(deps: Pick<VerifyDeps, 'db' | 'now' | 'parser'>): number {
  const matches = deps.db
    .selectDistinct({ matchId: replayFile.matchId })
    .from(replayFile)
    .where(
      and(eq(replayFile.rawStatus, 'stored'), ne(replayFile.parserVersion, deps.parser.version)),
    )
    .all()
    .map((row) => row.matchId);
  for (const matchId of matches) {
    enqueueJob(deps.db, { kind: 'reparse_game', payload: { matchId } }, deps.now());
  }
  return matches.length;
}
