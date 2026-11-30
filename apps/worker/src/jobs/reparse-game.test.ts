import { schema } from '@ligo/db';
import type { ParseOutcome, Parser } from '@ligo/parsers';
import { sha256Hex } from '@ligo/parsers';
import { fakeObjectStore } from '@ligo/storage';
import { normalizeR6 } from '@ligo/titles';
import { describe, expect, it } from 'vitest';
import round from '../../../../packages/titles/src/r6/golden/team-kill.round.json' with { type: 'json' };
import { workerDatabase } from '../testing.ts';
import { queueReparses, reparseMatch } from './reparse-game.ts';

// `reparse_game` (design doc section 8): a match's stored raw files read again with the worker's
// build, after a parser fix or at staff's request, then the match stitched again.

const OLD = 'r6-0000000000000000';
const NEW = 'r6-1111111111111111';
const RAW = new Uint8Array([0x64, 0x69, 0x73, 0x73, 0x65, 0x63, 0x74, 0x00, 1, 2, 3]);
const KEY = 'replays/1/raw.rec';

function parser(outcome: ParseOutcome = { ok: true, json: JSON.stringify(round) }): Parser {
  return {
    title: 'r6',
    version: NEW,
    accepts: () => true,
    parse: () => Promise.resolve(outcome),
    close: () => Promise.resolve(),
  };
}

async function setup(rawStatus: 'stored' | 'deleted' = 'stored') {
  const { db, matchId, uploaderId } = workerDatabase();
  const sha256 = await sha256Hex(RAW);
  const unit = normalizeR6(round, { parser: OLD, fileSha256: sha256, tradeWindowS: 10 });
  if (!unit.ok) throw new Error(unit.message);
  const objects = fakeObjectStore();
  await objects.put(KEY, RAW, 'application/octet-stream');
  db.insert(schema.replayFile)
    .values({
      matchId,
      uploaderPlayerId: uploaderId,
      title: 'r6',
      fileName: 'Match-R04.rec',
      size: RAW.length,
      sha256,
      lobbyId: unit.unit.lobby_id,
      unitNumber: unit.unit.unit.number,
      parserVersion: OLD,
      parsedJson: unit.unit as unknown as Record<string, unknown>,
      rawStatus,
      rawKey: KEY,
      verified: 'verified',
      createdAt: 0,
    })
    .run();
  const stored = () =>
    db.select().from(schema.replayFile).get() as typeof schema.replayFile.$inferSelect;
  const jobs = () => db.select().from(schema.job).all();
  return { db, objects, matchId, stored, jobs };
}

describe('reparseMatch', () => {
  it('reads every stored raw file again with the new build, then stitches the match', async () => {
    const { db, objects, matchId, stored, jobs } = await setup();
    await reparseMatch({ db, objects, parser: parser(), now: () => 5 }, { matchId });
    expect(stored()).toMatchObject({ parserVersion: NEW, verified: 'verified' });
    expect(stored().parsedJson).toMatchObject({ parser: NEW });
    expect(jobs()).toEqual([
      expect.objectContaining({ kind: 'stitch_game', payloadJson: { matchId } }),
    ]);
  });

  it('marks a file that no longer reads a mismatch, for staff', async () => {
    const { db, objects, matchId, stored } = await setup();
    const broken = parser({ ok: false, error: 'parse_failed', message: 'bad header' });
    await reparseMatch({ db, objects, parser: broken, now: () => 5 }, { matchId });
    expect(stored()).toMatchObject({ parserVersion: OLD, verified: 'mismatch' });
    expect(db.select().from(schema.replayFile).all()).toHaveLength(1);
    expect(db.select().from(schema.replayAlert).get()?.kind).toBe('mismatch');
  });

  it('runs again, changing nothing, when storage cannot give a file now', async () => {
    const { db, matchId, stored, jobs } = await setup();
    const empty = fakeObjectStore();
    await expect(
      reparseMatch({ db, objects: empty, parser: parser(), now: () => 5 }, { matchId }),
    ).rejects.toThrow('missing');
    expect(stored().parserVersion).toBe(OLD);
    expect(jobs()).toEqual([]);
  });

  it('leaves files whose raw copy is gone, and queues nothing for them', async () => {
    const { db, objects, matchId, stored, jobs } = await setup('deleted');
    await reparseMatch({ db, objects, parser: parser(), now: () => 5 }, { matchId });
    expect(stored().parserVersion).toBe(OLD);
    expect(jobs()).toEqual([]);
    expect(queueReparses({ db, parser: parser(), now: () => 5 })).toBe(0);
  });
});

describe('queueReparses', () => {
  it('queues each match another build read, once', async () => {
    const { db, matchId, jobs } = await setup();
    expect(queueReparses({ db, parser: parser(), now: () => 5 })).toBe(1);
    queueReparses({ db, parser: parser(), now: () => 5 });
    expect(jobs()).toEqual([
      expect.objectContaining({ kind: 'reparse_game', payloadJson: { matchId } }),
    ]);
    expect(queueReparses({ db, parser: { ...parser(), version: OLD }, now: () => 5 })).toBe(0);
  });
});
