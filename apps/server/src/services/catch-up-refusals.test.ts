import { schema } from '@ligo/db';
import { and, eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { TEST_GUILD, TEST_STAFF_ROLE } from '../testing.ts';
import { catchUpView, decideRefusal, fileRefusal } from './catch-up-refusals.ts';
import { before, league } from './late-entry-testing.ts';
import { publishLateEntry } from './late-entry.ts';
import type { Actor } from './permissions.ts';
import { ensurePlayer } from './players.ts';

// Refusing a catch-up match (M-68): the team asked to play one more match in a week refuses it
// for a reason of the league's list; staff postpone it if the team agrees to another week,
// cancel it, or reject the refusal.

const STAFF: Actor = {
  guildId: TEST_GUILD,
  user: { id: '222222222222222222', displayName: 'Léa Staff' },
  memberRoleIds: [TEST_STAFF_ROLE],
};

/** Ten teams and a late one, in; the manager of the first catch-up match's asked side. */
function refusing() {
  const context = league(10);
  const { db, owner, key, ids, matchesOf, late } = context;
  const entered = publishLateEntry(
    db,
    owner,
    key,
    ids,
    { addedWeeks: 0, seed: 1, reroll: false, acceptOverrun: false },
    before(3),
  );
  if (!entered.ok) throw new Error(entered.error);
  const target = matchesOf(late).find((m) => m.catchUp);
  if (!target?.catchUpSide) throw new Error('no catch-up match');
  const side = db
    .select()
    .from(schema.matchSlot)
    .where(
      and(eq(schema.matchSlot.matchId, target.id), eq(schema.matchSlot.side, target.catchUpSide)),
    )
    .get();
  const entry = db
    .select()
    .from(schema.stageEntry)
    .innerJoin(schema.slot, eq(schema.stageEntry.slotId, schema.slot.id))
    .where(eq(schema.stageEntry.id, side?.sourceRef ?? 0))
    .get();
  if (!entry) throw new Error('no opponent');
  const manager = ensurePlayer(
    db,
    { orgId: 1, discordUserId: '700000000000000077', displayName: 'Manager' },
    1,
  ).id;
  db.insert(schema.teamStaff)
    .values({ teamId: entry.slot.teamId, playerId: manager, role: 'manager', since: 0 })
    .run();
  const staffId = ensurePlayer(
    db,
    { orgId: 1, discordUserId: STAFF.user.id, displayName: 'Léa' },
    1,
  ).id;
  const file = (input: Partial<Parameters<typeof fileRefusal>[2]> = {}, by = manager) =>
    fileRefusal(
      db,
      by,
      {
        matchId: target.id,
        reasonKey: 'force_majeure',
        details: '',
        anotherWeek: true,
        ...input,
      },
      before(3),
    );
  const refusalId = () => catchUpView(db, target.id)?.refusal?.id ?? 0;
  return { ...context, target, manager, staffId, file, refusalId };
}

describe('filing a refusal', () => {
  it('is for the side asked, with a reason of the list, once', () => {
    const { db, target, file, owner } = refusing();
    expect(file({}, owner.playerId)).toEqual({ ok: false, error: 'not_your_match' });
    expect(file({ reasonKey: 'too_tired' })).toEqual({ ok: false, error: 'unknown_reason' });
    expect(file({ reasonKey: 'other' })).toEqual({ ok: false, error: 'details_required' });
    expect(file()).toEqual({ ok: true });
    expect(file()).toEqual({ ok: false, error: 'already_refused' });
    expect(catchUpView(db, target.id)?.refusal).toMatchObject({
      reasonKey: 'force_majeure',
      anotherWeek: true,
      status: 'pending',
    });
    expect(
      db
        .select()
        .from(schema.auditLog)
        .where(eq(schema.auditLog.action, 'catch_up_refusal.file'))
        .all(),
    ).toHaveLength(1);
  });

  it('is for catch-up matches only', () => {
    const { db, manager } = refusing();
    // Match 1 is a match of Season 3's regular draw.
    expect(
      fileRefusal(
        db,
        manager,
        { matchId: 1, reasonKey: 'technical', details: '', anotherWeek: false },
        1,
      ),
    ).toEqual({ ok: false, error: 'not_catch_up' });
  });
});

describe('staff’s decision', () => {
  it('cancels the match: annulled, out of the standings', () => {
    const { db, target, file, staffId, refusalId } = refusing();
    file();
    const decided = decideRefusal(
      db,
      STAFF,
      staffId,
      { matchId: target.id, refusalId: refusalId(), decision: { kind: 'cancel' } },
      before(3) + 1,
    );
    expect(decided).toEqual({ ok: true });
    expect(db.select().from(schema.match).where(eq(schema.match.id, target.id)).get()?.status).toBe(
      'void',
    );
    expect(catchUpView(db, target.id)?.refusal?.status).toBe('cancelled');
  });

  it('postpones it to a later week of the division, when the team agrees', () => {
    const { db, target, file, staffId, refusalId } = refusing();
    file();
    const later = catchUpView(db, target.id)?.laterWeeks ?? [];
    const week = later.at(-1) ?? 0;
    expect(
      decideRefusal(
        db,
        STAFF,
        staffId,
        { matchId: target.id, refusalId: refusalId(), decision: { kind: 'postpone', week } },
        before(3) + 1,
      ),
    ).toEqual({ ok: true });
    const moved = db.select().from(schema.match).where(eq(schema.match.id, target.id)).get();
    expect(moved).toMatchObject({ week, status: 'scheduled', scheduledAt: null });
    expect(catchUpView(db, target.id)?.refusal?.status).toBe('postponed');
  });

  it('does not postpone without the team’s agreement, and rejects only with a note', () => {
    const { db, target, file, staffId, refusalId } = refusing();
    file({ anotherWeek: false });
    const id = refusalId();
    const decide = (decision: Parameters<typeof decideRefusal>[3]['decision'], actor = STAFF) =>
      decideRefusal(db, actor, staffId, { matchId: target.id, refusalId: id, decision }, 1);
    expect(decide({ kind: 'postpone', week: 9 })).toEqual({ ok: false, error: 'no_other_week' });
    expect(decide({ kind: 'reject', note: ' ' })).toEqual({ ok: false, error: 'note_required' });
    expect(decide({ kind: 'cancel' }, { ...STAFF, memberRoleIds: [] })).toEqual({
      ok: false,
      error: 'not_staff',
    });
    expect(decide({ kind: 'reject', note: 'Raison insuffisante' })).toEqual({ ok: true });
    expect(db.select().from(schema.match).where(eq(schema.match.id, target.id)).get()?.status).toBe(
      'scheduled',
    );
    expect(decide({ kind: 'cancel' })).toEqual({ ok: false, error: 'not_pending' });
  });
});
