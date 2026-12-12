import { stageConfigSchema } from '@ligo/core';
import { schema } from '@ligo/db';
import { and, eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { lateEntryDraft, lateSlots, publishLateEntry } from './late-entry.ts';
import { ensurePlayer } from './players.ts';
import { before, league, SEASON_4 } from './late-entry-testing.ts';

// A team that joins a published division (M-68): it plays every team once from the first week
// not started, at the latest in mid-season, at most 2 matches a week; a match that gives its
// opponent one more than its week holds is a catch-up match; staff may add a week after the last.
// Season 4 runs from Monday 4 January to Sunday 14 March 2027.

describe('a late team’s draft', () => {
  it('lists the team without an entry, and plays each team once from the first week to come', () => {
    const { db, owner, key, ligue1, stageRow, ids } = league(10);
    expect(lateSlots(db, stageRow.id, ligue1.id).map((s) => s.name)).toEqual(['Team 11']);
    const draft = lateEntryDraft(
      db,
      owner,
      key,
      ids,
      { addedWeeks: 0, seed: 1, reroll: false },
      before(3),
    );
    if (!draft.ok) throw new Error(draft.error);
    // Ten teams play 9 weeks: mid-season is week 5; weeks 1 and 2 have started.
    expect(draft).toMatchObject({ firstWeek: 3, latestWeek: 5, maxAddedWeeks: 1 });
    const matches = draft.weeks.flatMap((week) => week.matches);
    expect(matches.map((m) => m.opponent.name).sort()).toEqual(
      Array.from({ length: 10 }, (_, i) => `Team ${String(i + 1)}`).sort(),
    );
    expect(draft.weeks.every((week) => week.matches.length <= 2)).toBe(true);
    // Every team plays each week: each match is one more for its opponent.
    expect(matches.every((m) => m.catchUp)).toBe(true);
  });

  it('gives a resting team its match first, which is no catch-up match', () => {
    const { db, owner, key, ids } = league(9);
    const draft = lateEntryDraft(
      db,
      owner,
      key,
      ids,
      { addedWeeks: 0, seed: 1, reroll: false },
      before(3),
    );
    if (!draft.ok) throw new Error(draft.error);
    expect(draft.weeks.every((week) => week.matches.some((m) => !m.catchUp))).toBe(true);
  });

  it('adds a week after the last, as far as the season allows', () => {
    const { db, owner, key, ids } = league(10);
    const draft = lateEntryDraft(
      db,
      owner,
      key,
      ids,
      { addedWeeks: 1, seed: 1, reroll: false },
      before(5),
    );
    if (!draft.ok) throw new Error(draft.error);
    expect(draft.weeks.at(-1)).toMatchObject({ week: 10, firstDay: '2027-03-08', added: true });
    expect(draft).toMatchObject({ lastDay: '2027-03-14', overrun: false });
    expect(
      lateEntryDraft(db, owner, key, ids, { addedWeeks: 2, seed: 1, reroll: false }, before(5)),
    ).toEqual({
      ok: false,
      error: 'too_many_weeks',
    });
  });

  it('is too late after mid-season, and does not fit when the weeks left are too few', () => {
    const { db, owner, key, ids } = league(10);
    expect(
      lateEntryDraft(db, owner, key, ids, { addedWeeks: 0, seed: 1, reroll: false }, before(6)),
    ).toEqual({
      ok: false,
      error: 'too_late',
    });
    // From week 5: 10 opponents in 5 weeks of 2 fit; a week less would not.
    expect(
      lateEntryDraft(db, owner, key, ids, { addedWeeks: 0, seed: 1, reroll: false }, before(5)).ok,
    ).toBe(true);
    const seasonRow = db.select().from(schema.season).where(eq(schema.season.id, SEASON_4)).get();
    if (!seasonRow) throw new Error('no season');
    db.update(schema.season)
      .set({
        settingsJson: {
          ...seasonRow.settingsJson,
          late_entry: {
            max_per_week: 1,
            opponent_extra_per_week: 1,
            max_added_weeks: 1,
            latest_start_week: null,
          },
        },
      })
      .where(eq(schema.season.id, SEASON_4))
      .run();
    expect(
      lateEntryDraft(db, owner, key, ids, { addedWeeks: 0, seed: 1, reroll: false }, before(5)),
    ).toEqual({
      ok: false,
      error: 'does_not_fit',
    });
  });

  it('is for the season’s staff only', () => {
    const { db, key, ids } = league(10);
    const stranger = {
      discordUserId: '333333333333333333',
      playerId: ensurePlayer(
        db,
        { orgId: 1, discordUserId: '333333333333333333', displayName: 'X' },
        1,
      ).id,
    };
    expect(
      lateEntryDraft(db, stranger, key, ids, { addedWeeks: 0, seed: 1, reroll: false }, before(3)),
    ).toEqual({
      ok: false,
      error: 'not_allowed',
    });
  });
});

describe('a late team entering', () => {
  it('creates its entry and its matches in their weeks, catch-up ones marked, and audits it', () => {
    const { db, owner, key, ligue1, stageRow, late, ids, matchesOf } = league(10);
    const draft = lateEntryDraft(
      db,
      owner,
      key,
      ids,
      { addedWeeks: 1, seed: 4, reroll: false },
      before(3),
    );
    if (!draft.ok) throw new Error(draft.error);
    expect(
      publishLateEntry(
        db,
        owner,
        key,
        ids,
        { addedWeeks: 1, seed: 4, reroll: false, acceptOverrun: false },
        before(3),
      ),
    ).toEqual({ ok: true });
    const created = matchesOf(late);
    expect(created).toHaveLength(10);
    // A catch-up match names its opponent's side as the one asked to play one more.
    const entryId = db
      .select()
      .from(schema.stageEntry)
      .where(eq(schema.stageEntry.slotId, late))
      .get()?.id;
    for (const m of created) {
      if (!m.catchUp) {
        expect(m.catchUpSide).toBeNull();
        continue;
      }
      const side = db
        .select()
        .from(schema.matchSlot)
        .where(
          and(eq(schema.matchSlot.matchId, m.id), eq(schema.matchSlot.side, m.catchUpSide ?? 'a')),
        )
        .get();
      expect(side?.sourceRef).not.toBe(entryId);
    }
    // As the draft showed it.
    expect(created.map((m) => [m.week, m.catchUp]).sort()).toEqual(
      draft.weeks.flatMap((week) => week.matches.map((m) => [week.week, m.catchUp])).sort(),
    );
    const week3 = db
      .select()
      .from(schema.match)
      .where(and(eq(schema.match.stageId, stageRow.id), eq(schema.match.week, 3)))
      .all();
    expect(new Set(week3.map((m) => m.windowStart)).size).toBe(1);
    expect(
      stageConfigSchema.parse(
        db.select().from(schema.stage).where(eq(schema.stage.id, stageRow.id)).get()?.configJson,
      ).added_weeks,
    ).toBe(1);
    expect(lateSlots(db, stageRow.id, ligue1.id)).toEqual([]);
    expect(
      db
        .select()
        .from(schema.auditLog)
        .where(eq(schema.auditLog.action, 'schedule.late_entry'))
        .get()?.afterJson,
    ).toMatchObject({ slotId: late, matches: 10, addedWeeks: 1, firstWeek: 3 });
    // Once in, it does not enter twice; the week added counts against the setting.
    expect(
      publishLateEntry(
        db,
        owner,
        key,
        ids,
        { addedWeeks: 0, seed: 4, reroll: false, acceptOverrun: false },
        before(3),
      ),
    ).toEqual({ ok: false, error: 'already_entered' });
  });

  it('asks staff to confirm a week added past the season’s end', () => {
    const { db, owner, key, ids, late, matchesOf } = league(12);
    // Twelve teams play 11 weeks, already past 14 March.
    const options = { addedWeeks: 1, seed: 1, reroll: false };
    expect(lateEntryDraft(db, owner, key, ids, options, before(3))).toMatchObject({
      overrun: true,
    });
    expect(
      publishLateEntry(db, owner, key, ids, { ...options, acceptOverrun: false }, before(3)),
    ).toEqual({ ok: false, error: 'overrun' });
    expect(matchesOf(late)).toEqual([]);
    expect(
      publishLateEntry(db, owner, key, ids, { ...options, acceptOverrun: true }, before(3)),
    ).toEqual({ ok: true });
  });
});

describe('drawing the untouched weeks again', () => {
  it('spreads the matches so no team plays twice a week, leaving a week under way as it is', () => {
    const { db, owner, key, stageRow, late, ids, matchesOf } = league(10);
    const weekOf = (week: number) =>
      db
        .select()
        .from(schema.match)
        .where(and(eq(schema.match.stageId, stageRow.id), eq(schema.match.week, week)))
        .all();
    // A time is agreed in week 4: it is under way and keeps its matches.
    const [agreed] = weekOf(4);
    if (!agreed) throw new Error('no week 4');
    db.update(schema.match)
      .set({ scheduledAt: agreed.windowStart + 1 })
      .where(eq(schema.match.id, agreed.id))
      .run();
    const week4 = weekOf(4).map((m) => m.id);
    const options = { addedWeeks: 1, seed: 2, reroll: true };
    const draft = lateEntryDraft(db, owner, key, ids, options, before(3));
    if (!draft.ok) throw new Error(draft.error);
    expect(draft.weeks.find((week) => week.week === 4)?.matches).toEqual([]);
    expect(draft.moves.length).toBeGreaterThan(0);
    expect(draft.moves.every((move) => move.from !== 4 && move.to !== 4)).toBe(true);

    expect(
      publishLateEntry(db, owner, key, ids, { ...options, acceptOverrun: false }, before(3)),
    ).toEqual({ ok: true });
    expect(matchesOf(late)).toHaveLength(10);
    expect(weekOf(4).map((m) => m.id)).toEqual(week4);
    const sides = db.select().from(schema.matchSlot).all();
    for (let week = 3; week <= 10; week += 1) {
      const ids = new Set(weekOf(week).map((m) => m.id));
      const refs = sides.filter((side) => ids.has(side.matchId)).map((side) => side.sourceRef);
      const counts = new Map<number, number>();
      for (const ref of refs) counts.set(ref, (counts.get(ref) ?? 0) + 1);
      const newcomer = Math.max(
        ...db
          .select()
          .from(schema.stageEntry)
          .all()
          .map((e) => e.id),
      );
      for (const [ref, n] of counts) expect(n).toBeLessThanOrEqual(ref === newcomer ? 2 : 1);
    }
    expect(
      db.select().from(schema.auditLog).where(eq(schema.auditLog.action, 'match.move')).all(),
    ).toHaveLength(draft.moves.length);
  });
});
