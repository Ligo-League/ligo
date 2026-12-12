import { loadStandingsInput, schema } from '@ligo/db';
import { and, eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { before, league, SEASON_4 } from './late-entry-testing.ts';
import { publishTakeover, takeoverDraft } from './slot-takeover.ts';

// A team taking over a place withdrawn or excluded before mid-season (M-68): the old team's
// results are annulled, the place's matches to come pass to the new team, which replays every
// opponent it no longer meets, and the old team's sanctions stay its own.

/** Ten teams; Team 1 played weeks 1 and 2, then was excluded with 3 points off. */
function excluded() {
  const context = league(10);
  const { db, ligue1, matchesOf } = context;
  const place = db
    .select()
    .from(schema.slot)
    .innerJoin(schema.team, eq(schema.slot.teamId, schema.team.id))
    .where(and(eq(schema.slot.divisionId, ligue1.id), eq(schema.team.name, 'Team 1')))
    .get();
  if (!place) throw new Error('no Team 1');
  const slotId = place.slot.id;
  const played = matchesOf(slotId).filter((m) => m.week === 1 || m.week === 2);
  for (const m of played) {
    db.update(schema.match).set({ status: 'validated' }).where(eq(schema.match.id, m.id)).run();
  }
  db.update(schema.slot)
    .set({ status: 'excluded', excludedAt: before(3), forfeits: 3 })
    .where(eq(schema.slot.id, slotId))
    .run();
  db.insert(schema.sanction)
    .values({
      seasonId: SEASON_4,
      targetKind: 'slot',
      targetId: slotId,
      kind: 'points',
      pointsDelta: -3,
      startsAt: before(3),
      reason: 'Forfaits',
      decidedBy: context.owner.playerId,
    })
    .run();
  const newTeam = db
    .insert(schema.team)
    .values({ ...place.team, id: undefined, name: 'Phoenix', tag: 'PHX', slug: 'phoenix' })
    .returning()
    .get();
  return { ...context, slotId, oldTeamId: place.team.id, newTeamId: newTeam.id, played };
}

describe('a takeover’s draft', () => {
  it('annuls the old team’s results, keeps the matches to come, and places the replays', () => {
    const { db, owner, key, slotId, newTeamId, played } = excluded();
    const draft = takeoverDraft(
      db,
      owner,
      key,
      slotId,
      { teamId: newTeamId, addedWeeks: 0, seed: 1 },
      before(4),
    );
    if (!draft.ok) throw new Error(draft.error);
    expect(draft.place).toEqual({ slotId, team: 'Team 1', status: 'excluded' });
    expect(draft.teams.map((team) => team.name)).toContain('Phoenix');
    expect(draft.voided.map((m) => m.matchId).sort()).toEqual(played.map((m) => m.id).sort());
    expect(draft.kept).toHaveLength(7);
    // The two opponents of weeks 1 and 2 again, from week 4, beside the place's own matches.
    const replays = draft.weeks.flatMap((week) => week.matches.map((m) => m.opponent.name));
    expect(replays.sort()).toEqual(draft.voided.map((m) => m.opponent).sort());
    expect(draft.weeks.every((week) => week.week >= 4 && week.matches.length <= 1)).toBe(true);
  });

  it('refuses a place still held, a team with a place, and after mid-season', () => {
    const { db, owner, key, slotId, newTeamId, late } = excluded();
    const options = { teamId: newTeamId, addedWeeks: 0, seed: 1 };
    expect(takeoverDraft(db, owner, key, late, options, before(4))).toEqual({
      ok: false,
      error: 'not_free',
    });
    const held = db.select().from(schema.slot).where(eq(schema.slot.id, late)).get();
    expect(
      takeoverDraft(db, owner, key, slotId, { ...options, teamId: held?.teamId ?? 0 }, before(4)),
    ).toEqual({ ok: false, error: 'team_has_place' });
    expect(takeoverDraft(db, owner, key, slotId, options, before(6))).toEqual({
      ok: false,
      error: 'too_late',
    });
  });
});

describe('a takeover', () => {
  it('gives the place to the new team, annuls the old results and moves the sanctions', () => {
    const { db, owner, key, slotId, oldTeamId, newTeamId, played, matchesOf, stageRow } =
      excluded();
    const options = { teamId: newTeamId, addedWeeks: 0, seed: 1, acceptOverrun: false };
    expect(
      publishTakeover(db, owner, key, slotId, { ...options, teamId: null }, before(4)),
    ).toEqual({ ok: false, error: 'unknown_team' });
    expect(publishTakeover(db, owner, key, slotId, options, before(4))).toEqual({ ok: true });

    expect(db.select().from(schema.slot).where(eq(schema.slot.id, slotId)).get()).toMatchObject({
      teamId: newTeamId,
      status: 'active',
      forfeits: 0,
      excludedAt: null,
    });
    const all = matchesOf(slotId);
    // The place's nine matches, two of them annulled, and two replays.
    expect(all).toHaveLength(11);
    for (const m of played) {
      expect(all.find((one) => one.id === m.id)?.status).toBe('void');
    }
    const sides = db.select().from(schema.matchSlot).all();
    for (const m of played) {
      const side = sides.find((one) => one.matchId === m.id && one.teamId !== null);
      expect(side?.teamId).toBe(oldTeamId);
    }
    expect(db.select().from(schema.sanction).get()).toMatchObject({
      targetKind: 'team',
      targetId: oldTeamId,
    });
    // In the standings, the place is no longer excluded and the 3 points off are gone.
    const standings = loadStandingsInput(db, stageRow.id);
    expect(standings?.input.excluded).toEqual([]);
    expect(standings?.input.pointDeltas).toEqual([]);
    const audits = db.select().from(schema.auditLog).all();
    expect(audits.filter((row) => row.action === 'match.void')).toHaveLength(2);
    expect(audits.find((row) => row.action === 'slot.takeover')?.afterJson).toMatchObject({
      teamId: newTeamId,
      voided: 2,
      kept: 7,
      replayed: 2,
    });
    // The place is held again: no second takeover.
    expect(publishTakeover(db, owner, key, slotId, options, before(4))).toEqual({
      ok: false,
      error: 'not_free',
    });
  });
});
