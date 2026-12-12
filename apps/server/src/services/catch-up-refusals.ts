import { checkRefusalReason, OTHER_DISPUTE_REASON, type DisputeReason } from '@ligo/core';
import { listLeagueMatches, schema, type Db, type LeagueMatch } from '@ligo/db';
import { and, asc, desc, eq, gt, ne } from 'drizzle-orm';
import { actsFor, matchRolesOf, requireStaff, type Actor } from './permissions.ts';
import { setGamesStatus } from './series.ts';

// Refusing a catch-up match (design doc section 5, M-68; maintainer, 12 December 2026). The team
// asked to play one more match in a week because another team joined late may refuse it, for a
// reason from the league's near-closed list (`late_entry.cancel_reasons`) or "other" with
// details, saying whether it would play it another week. Staff postpone it to another week if
// the team agrees, cancel it otherwise (annulled: no points, out of the 50% rule and the forfeit
// counts, as every annulled match), or reject the refusal.

const { auditLog, catchUpRefusal, competition, match } = schema;
type Reader = Pick<Db, 'select'>;
type Side = 'a' | 'b';

const DETAILS_MAX = 500;

export type RefusalStatus = (typeof catchUpRefusal.$inferSelect)['status'];

export interface RefusalView {
  id: number;
  side: Side;
  reasonKey: string;
  details: string | null;
  anotherWeek: boolean;
  status: RefusalStatus;
  note: string | null;
}

export interface CatchUpView {
  matchId: number;
  /** The side asked to play one more match; null when both are. */
  side: Side | null;
  /** The league's reasons, "other" offered after them. */
  reasons: DisputeReason[];
  /** The latest refusal of the match, if any. */
  refusal: RefusalView | null;
  /** The weeks after the match's own a postponed match can go to. */
  laterWeeks: number[];
}

/** A catch-up match's refusal state, or null for any other match. */
export function catchUpView(db: Reader, matchId: number): CatchUpView | null {
  const row = db.select().from(match).where(eq(match.id, matchId)).get();
  if (!row?.catchUp) return null;
  const [found] = listLeagueMatches(db, { matchId });
  if (!found) return null;
  const rules = db
    .select({ ruleset: competition.rulesetJson })
    .from(competition)
    .where(eq(competition.id, found.competitionId))
    .get();
  const refusal = db
    .select()
    .from(catchUpRefusal)
    .where(eq(catchUpRefusal.matchId, matchId))
    .orderBy(desc(catchUpRefusal.id))
    .get();
  const later = [
    ...new Set(
      db
        .select({ week: match.week })
        .from(match)
        .where(
          and(eq(match.stageId, row.stageId), gt(match.week, row.week ?? 0), ne(match.id, row.id)),
        )
        .orderBy(asc(match.week))
        .all()
        .flatMap((entry) => (entry.week === null ? [] : [entry.week])),
    ),
  ];
  return {
    matchId,
    side: row.catchUpSide,
    reasons: rules?.ruleset.late_entry.cancel_reasons ?? [],
    refusal: refusal
      ? {
          id: refusal.id,
          side: refusal.side,
          reasonKey: refusal.reasonKey,
          details: refusal.details,
          anotherWeek: refusal.anotherWeek,
          status: refusal.status,
          note: refusal.note,
        }
      : null,
    laterWeeks: later,
  };
}

/** The sides the player may refuse the match for: those asked, that they act for. */
export function refusingSides(db: Reader, playerId: number, found: LeagueMatch): Side[] {
  const row = db.select().from(match).where(eq(match.id, found.id)).get();
  if (!row?.catchUp) return [];
  const asked: Side[] = row.catchUpSide === null ? ['a', 'b'] : [row.catchUpSide];
  const held = matchRolesOf(db, playerId, found.seasonId);
  return asked.filter((side) => actsFor(held, found, side));
}

export type RefusalError =
  | 'not_found'
  | 'not_catch_up'
  | 'not_scheduled'
  | 'not_your_match'
  | 'already_refused'
  | 'unknown_reason'
  | 'details_required';

/**
 * A team's refusal of a catch-up match, once per match, while it is still to play, by an
 * official or the captain of the side asked to play one more match. Audited.
 */
export function fileRefusal(
  db: Db,
  playerId: number,
  input: { matchId: number; reasonKey: string; details: string; anotherWeek: boolean },
  now: number,
): { ok: true } | { ok: false; error: RefusalError } {
  return db.transaction((tx) => {
    const [found] = listLeagueMatches(tx, { matchId: input.matchId });
    const view = found ? catchUpView(tx, found.id) : null;
    if (!found) return { ok: false, error: 'not_found' };
    if (!view) return { ok: false, error: 'not_catch_up' };
    if (found.status !== 'scheduled') return { ok: false, error: 'not_scheduled' };
    const [side] = refusingSides(tx, playerId, found);
    if (!side) return { ok: false, error: 'not_your_match' };
    if (view.refusal) return { ok: false, error: 'already_refused' };
    const details = input.details.trim().slice(0, DETAILS_MAX);
    const reason = checkRefusalReason(view.reasons, input.reasonKey, details);
    if (!reason.ok) return reason;
    const stored = tx
      .insert(catchUpRefusal)
      .values({
        matchId: found.id,
        side,
        reasonKey: input.reasonKey,
        details: details === '' ? null : details,
        anotherWeek: input.anotherWeek,
        filedBy: playerId,
        filedAt: now,
      })
      .returning({ id: catchUpRefusal.id })
      .get();
    tx.insert(auditLog)
      .values({
        actorPlayerId: playerId,
        actorKind: 'user',
        action: 'catch_up_refusal.file',
        entity: 'match',
        entityId: String(found.id),
        beforeJson: null,
        afterJson: {
          refusalId: stored.id,
          side,
          reasonKey: input.reasonKey,
          anotherWeek: input.anotherWeek,
        },
        at: now,
      })
      .run();
    return { ok: true };
  });
}

export type DecisionError =
  | 'not_found'
  | 'not_staff'
  | 'not_pending'
  | 'not_scheduled'
  /** Postponing needs the team's agreement to play another week, and a later week. */
  | 'no_other_week'
  | 'note_required';

export type RefusalDecision =
  { kind: 'postpone'; week: number } | { kind: 'cancel' } | { kind: 'reject'; note: string };

/**
 * Staff answer a pending refusal: the match moves to a later week of the division, is annulled,
 * or stays as it was. Audited, with the match's own change.
 */
export function decideRefusal(
  db: Db,
  actor: Actor,
  playerId: number,
  input: { matchId: number; refusalId: number; decision: RefusalDecision },
  now: number,
): { ok: true } | { ok: false; error: DecisionError } {
  if (!requireStaff(db, actor, { matchId: input.matchId }).ok) {
    return { ok: false, error: 'not_staff' };
  }
  return db.transaction((tx) => {
    const refusal = tx
      .select()
      .from(catchUpRefusal)
      .where(and(eq(catchUpRefusal.id, input.refusalId), eq(catchUpRefusal.matchId, input.matchId)))
      .get();
    const row = tx.select().from(match).where(eq(match.id, input.matchId)).get();
    if (!refusal || !row) return { ok: false, error: 'not_found' };
    if (refusal.status !== 'pending') return { ok: false, error: 'not_pending' };
    if (row.status !== 'scheduled') return { ok: false, error: 'not_scheduled' };
    const { decision } = input;
    const note = decision.kind === 'reject' ? decision.note.trim().slice(0, DETAILS_MAX) : null;
    if (decision.kind === 'reject' && note === '') return { ok: false, error: 'note_required' };
    const matchAudit = (action: string, after: Record<string, unknown>) =>
      tx
        .insert(auditLog)
        .values({
          actorPlayerId: playerId,
          actorKind: 'user',
          action,
          entity: 'match',
          entityId: String(row.id),
          beforeJson: {
            status: row.status,
            week: row.week,
            windowStart: row.windowStart,
            windowEnd: row.windowEnd,
          },
          afterJson: after,
          at: now,
        })
        .run();

    if (decision.kind === 'postpone') {
      const target = tx
        .select({ start: match.windowStart, end: match.windowEnd })
        .from(match)
        .where(
          and(eq(match.stageId, row.stageId), eq(match.week, decision.week), ne(match.id, row.id)),
        )
        .orderBy(asc(match.id))
        .get();
      if (!refusal.anotherWeek || !target || decision.week <= (row.week ?? 0)) {
        return { ok: false, error: 'no_other_week' };
      }
      tx.update(match)
        .set({
          week: decision.week,
          windowStart: target.start,
          windowEnd: target.end,
          scheduledAt: null,
          autoScheduled: false,
        })
        .where(eq(match.id, row.id))
        .run();
      matchAudit('match.move', {
        week: decision.week,
        windowStart: target.start,
        windowEnd: target.end,
        refusalId: refusal.id,
      });
    } else if (decision.kind === 'cancel') {
      setGamesStatus(tx, row.id, 'void');
      tx.update(match).set({ status: 'void', validatedAt: now }).where(eq(match.id, row.id)).run();
      matchAudit('match.void', {
        status: 'void',
        reason: 'catch_up_refusal',
        reasonKey: refusal.reasonKey,
        refusalId: refusal.id,
      });
    }
    const status: RefusalStatus =
      decision.kind === 'postpone'
        ? 'postponed'
        : decision.kind === 'cancel'
          ? 'cancelled'
          : 'rejected';
    tx.update(catchUpRefusal)
      .set({ status, decidedBy: playerId, decidedAt: now, note })
      .where(eq(catchUpRefusal.id, refusal.id))
      .run();
    tx.insert(auditLog)
      .values({
        actorPlayerId: playerId,
        actorKind: 'user',
        action: 'catch_up_refusal.decide',
        entity: 'match',
        entityId: String(row.id),
        beforeJson: { refusalId: refusal.id, status: 'pending' },
        afterJson: {
          refusalId: refusal.id,
          status,
          ...(decision.kind === 'postpone' ? { week: decision.week } : {}),
          ...(note === null ? {} : { note }),
        },
        at: now,
      })
      .run();
    return { ok: true };
  });
}

/** A reason's label in the league's language, "other" and a reason since removed included. */
export function reasonLabel(
  reasons: readonly DisputeReason[],
  key: string,
  locale: 'fr' | 'en',
): string | null {
  if (key === OTHER_DISPUTE_REASON) return null;
  const found = reasons.find((reason) => reason.key === key);
  return found ? (locale === 'en' ? (found.label.en ?? found.label.fr) : found.label.fr) : key;
}

/** A refusal waiting for staff, as `/staff` lists it. */
export interface PendingRefusal {
  matchId: number;
  team: string;
  opponent: string;
  reasonKey: string;
  reason: string | null;
  week: number | null;
}

/**
 * The refusals of a competition's catch-up matches waiting for staff, oldest first; a
 * division's staff see their divisions' only (M-05), null being every division.
 */
export function pendingRefusals(
  db: Reader,
  competitionId: number,
  divisions: readonly number[] | null,
  locale: 'fr' | 'en',
): PendingRefusal[] {
  const reasons =
    db
      .select({ ruleset: competition.rulesetJson })
      .from(competition)
      .where(eq(competition.id, competitionId))
      .get()?.ruleset.late_entry.cancel_reasons ?? [];
  return db
    .select()
    .from(catchUpRefusal)
    .where(eq(catchUpRefusal.status, 'pending'))
    .orderBy(asc(catchUpRefusal.filedAt))
    .all()
    .flatMap((refusal) => {
      const [found] = listLeagueMatches(db, { matchId: refusal.matchId });
      if (found?.competitionId !== competitionId) return [];
      if (divisions !== null && !divisions.includes(found.division?.id ?? -1)) return [];
      const other = refusal.side === 'a' ? 'b' : 'a';
      return [
        {
          matchId: found.id,
          team: found[refusal.side].name,
          opponent: found[other].name,
          reasonKey: refusal.reasonKey,
          reason: reasonLabel(reasons, refusal.reasonKey, locale),
          week: found.week,
        },
      ];
    });
}
