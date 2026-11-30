import { schema, type Db } from '@ligo/db';
import { fakeObjectStore } from '@ligo/storage';
import { eq } from 'drizzle-orm';
import { describe, expect, it, vi } from 'vitest';
import { leagueDatabase, playedMatch } from '../testing.ts';
import { deleteDueRawReplays, dueRawReplays } from './replay-retention.ts';

// Raw replay files stay `replays.raw_retention_seasons` seasons after the match's own (design
// doc section 8), then go; the readings and stats stay, and held matches keep theirs.

const KEY = `replays/3/${'0'.repeat(64)}.rec`;

async function setup() {
  const db = leagueDatabase();
  playedMatch(db, 3, false);
  db.update(schema.replayFile).set({ rawStatus: 'stored', rawKey: KEY }).run();
  const objects = fakeObjectStore();
  await objects.put(KEY, new Uint8Array(1), 'application/octet-stream');
  const first = db.select().from(schema.season).get();
  if (!first) throw new Error('no season');
  return { db, objects, first };
}

/** A later season of the same competition, closed or not. */
function laterSeason(db: Db, competitionId: number, name: string, closed: boolean) {
  const row = db.select().from(schema.season).get();
  if (!row) throw new Error('no season');
  db.insert(schema.season)
    .values({
      competitionId,
      name,
      startsOn: `2099-0${String(name.length)}-01`,
      endsOn: '2099-12-31',
      settingsJson: row.settingsJson,
      status: closed ? 'closed' : 'active',
    })
    .run();
}
const close = (db: Db, seasonId: number) =>
  db.update(schema.season).set({ status: 'closed' }).where(eq(schema.season.id, seasonId)).run();

describe('raw replay retention', () => {
  it('keeps raw files while the season runs, and one more season after it by default', async () => {
    const { db, first } = await setup();
    expect(dueRawReplays(db)).toEqual([]);
    close(db, first.id);
    expect(dueRawReplays(db)).toEqual([]);
    laterSeason(db, first.competitionId, 'Saison 9', false);
    expect(dueRawReplays(db)).toEqual([]);
  });

  it('deletes them once a later season is closed, keeping the rows, with an audit row', async () => {
    const { db, objects, first } = await setup();
    close(db, first.id);
    laterSeason(db, first.competitionId, 'Saison 9', true);
    expect(await deleteDueRawReplays(db, objects, 5, vi.fn())).toBe(1);
    expect(objects.objects.size).toBe(0);
    expect(db.select().from(schema.replayFile).get()).toMatchObject({
      rawStatus: 'deleted',
      rawKey: KEY,
    });
    expect(
      db
        .select()
        .from(schema.auditLog)
        .where(eq(schema.auditLog.action, 'match.replays_raw_delete'))
        .get(),
    ).toMatchObject({ actorKind: 'system', entityId: '3' });
    expect(dueRawReplays(db)).toEqual([]);
  });

  it('follows the league’s setting, and keeps a held match’s files', async () => {
    const { db, first } = await setup();
    const row = db.select().from(schema.competition).get();
    if (!row) throw new Error('no competition');
    db.update(schema.competition)
      .set({
        rulesetJson: {
          ...row.rulesetJson,
          replays: { ...row.rulesetJson.replays, raw_retention_seasons: 0 },
        },
      })
      .run();
    close(db, first.id);
    expect(dueRawReplays(db)).toHaveLength(1);
    db.update(schema.match)
      .set({ mossHeldAt: 1, mossHoldReason: 'enquête' })
      .where(eq(schema.match.id, 3))
      .run();
    expect(dueRawReplays(db)).toEqual([]);
  });

  it('tries a file storage refused again on the next tick', async () => {
    const { db, first } = await setup();
    close(db, first.id);
    laterSeason(db, first.competitionId, 'Saison 9', true);
    const objects = { ...fakeObjectStore(), delete: () => Promise.reject(new Error('503')) };
    const onError = vi.fn();
    expect(await deleteDueRawReplays(db, objects, 5, onError)).toBe(0);
    expect(onError).toHaveBeenCalledWith({ replayFileId: 1 });
    expect(db.select().from(schema.replayFile).get()?.rawStatus).toBe('stored');
  });
});
