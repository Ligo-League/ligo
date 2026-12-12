import { placeLateMatches, stageConfigSchema, takeoverPlan, zonedDate } from '@ligo/core';
import { schema, type Db } from '@ligo/db';
import { and, asc, eq, inArray, isNull } from 'drizzle-orm';
import { divisionWeeks, publishedDivision, type LateWeek } from './late-entry.ts';
import type { OrgUser } from './orgs.ts';
import { setGamesStatus } from './series.ts';

// A team taking over a place withdrawn or excluded before mid-season (design doc section 5,
// M-68; the fairest rule, maintainer, 12 December 2026): every result of the old team is
// annulled, the place's matches to come pass to the new team as they are, and the new team plays
// again each opponent it no longer has a match to come against, placed as a late team's matches.
// The old team keeps its annulled matches and its sanctions, which count no more.

const { auditLog, division, match, matchSlot, sanction, slot, stage, stageEntry, team } = schema;
type Reader = Pick<Db, 'select'>;
type Key = { orgSlug: string; compSlug: string; staffIds: readonly number[]; seasonId: number };

export type TakeoverError =
  | 'not_found'
  | 'not_allowed'
  | 'not_published'
  /** The place is still held: only a place withdrawn or excluded can be taken over. */
  | 'not_free'
  | 'unknown_team'
  /** The team already holds a place in the season. */
  | 'team_has_place'
  | 'too_late'
  | 'too_many_weeks'
  | 'does_not_fit'
  | 'overrun';

export interface TakeoverOptions {
  /** The team taking the place; null to see the draft before choosing it. */
  teamId: number | null;
  addedWeeks: number;
  seed: number;
}

export type TakeoverDraft =
  | {
      ok: true;
      place: { slotId: number; team: string; status: 'withdrawn' | 'excluded' };
      division: { id: number; name: string };
      /** The organisation's teams of the game with no place in the season, to choose from. */
      teams: { id: number; name: string }[];
      team: { id: number; name: string } | null;
      /** The old team's matches annulled, those passed on, and the new team's replays. */
      voided: { matchId: number; opponent: string; week: number | null }[];
      kept: { matchId: number; opponent: string; week: number | null }[];
      weeks: LateWeek[];
      firstWeek: number;
      latestWeek: number;
      addedWeeks: number;
      maxAddedWeeks: number;
      seed: number;
      lastDay: string;
      overrun: boolean;
    }
  | { ok: false; error: TakeoverError };

interface TakeoverPlan {
  draft: Extract<TakeoverDraft, { ok: true }>;
  stageId: number;
  entryId: number;
  oldTeamId: number;
  bestOf: number;
  addedBefore: number;
  windows: Map<number, { start: number; end: number }>;
  /** The place's annulled matches, already annulled ones included: they keep the old team. */
  played: number[];
}

function planTakeover(
  db: Reader,
  user: OrgUser,
  key: Key,
  slotId: number,
  options: TakeoverOptions,
  now: number,
): TakeoverPlan | { error: TakeoverError } {
  const place = db
    .select({ slot, team, divisionId: division.id })
    .from(slot)
    .innerJoin(division, eq(slot.divisionId, division.id))
    .innerJoin(team, eq(slot.teamId, team.id))
    .where(and(eq(slot.id, slotId), eq(division.seasonId, key.seasonId)))
    .get();
  if (!place) return { error: 'not_found' };
  const found = publishedDivision(db, user, key, place.divisionId);
  if (!found.ok) return { error: found.error };
  const status = place.slot.status;
  if (status !== 'withdrawn' && status !== 'excluded') return { error: 'not_free' };
  const entry = db
    .select()
    .from(stageEntry)
    .where(and(eq(stageEntry.stageId, found.stageRow.id), eq(stageEntry.slotId, slotId)))
    .get();
  if (!entry) return { error: 'not_free' };
  const weeksOf = divisionWeeks(db, found, options.addedWeeks, now);
  if (!weeksOf.ok) return { error: weeksOf.error };
  const { scheduling, settings, entries, matches, pairOf, open, windows, lastWeek } = weeksOf;

  // The teams it may go to: the organisation's of the game, with no place in the season.
  const placed = new Set(
    db
      .select({ teamId: slot.teamId })
      .from(slot)
      .innerJoin(division, eq(slot.divisionId, division.id))
      .where(eq(division.seasonId, key.seasonId))
      .all()
      .map((row) => row.teamId),
  );
  const teams = db
    .select({ id: team.id, name: team.name, title: team.title })
    .from(team)
    .where(eq(team.orgId, found.row.orgId))
    .orderBy(asc(team.name))
    .all()
    .filter((row) => row.title === found.row.title && !placed.has(row.id))
    .map(({ id, name }) => ({ id, name }));
  let chosen: { id: number; name: string } | null = null;
  if (options.teamId !== null) {
    const asked = db.select().from(team).where(eq(team.id, options.teamId)).get();
    if (asked?.orgId !== found.row.orgId || asked.title !== found.row.title) {
      return { error: 'unknown_team' };
    }
    if (placed.has(asked.id)) return { error: 'team_has_place' };
    chosen = { id: asked.id, name: asked.name };
  }

  // Every match of the place, annulled ones included, with its opponent.
  const mine = db
    .select({ matchId: matchSlot.matchId, side: matchSlot.side })
    .from(matchSlot)
    .innerJoin(match, eq(matchSlot.matchId, match.id))
    .where(
      and(
        eq(match.stageId, found.stageRow.id),
        eq(matchSlot.sourceKind, 'entry'),
        eq(matchSlot.sourceRef, entry.id),
      ),
    )
    .all();
  const ids = mine.map((row) => row.matchId);
  const rows = ids.length ? db.select().from(match).where(inArray(match.id, ids)).all() : [];
  const others = ids.length
    ? db
        .select()
        .from(matchSlot)
        .where(and(inArray(matchSlot.matchId, ids), eq(matchSlot.sourceKind, 'entry')))
        .all()
        .filter((side) => side.sourceRef !== entry.id)
    : [];
  const slotMatches = rows.flatMap((row) => {
    const opponent = others.find((side) => side.matchId === row.id)?.sourceRef;
    return opponent === undefined ? [] : [{ id: row.id, opponent, status: row.status }];
  });
  const plan = takeoverPlan(slotMatches);
  const nameOf = (entryId: number) =>
    entries.find((one) => one.entryId === entryId)?.name ??
    db
      .select({ name: team.name })
      .from(stageEntry)
      .innerJoin(slot, eq(stageEntry.slotId, slot.id))
      .innerJoin(team, eq(slot.teamId, team.id))
      .where(eq(stageEntry.id, entryId))
      .get()?.name ??
    '?';
  const line = (matchId: number) => {
    const row = rows.find((one) => one.id === matchId);
    const opponent = slotMatches.find((one) => one.id === matchId)?.opponent ?? 0;
    return { matchId, opponent: nameOf(opponent), week: row?.week ?? null };
  };

  // The replays, against the teams still playing, placed around the place's matches to come.
  const active = new Set(entries.map((one) => one.entryId));
  const replay = plan.replay.filter((opponent) => active.has(opponent));
  const voided = new Set(plan.voided);
  const weeks = open.map((week) => ({
    week,
    matches: matches.flatMap((m) => {
      const pair = m.week === week && !voided.has(m.id) ? pairOf(m) : null;
      return pair ? [pair] : [];
    }),
  }));
  const placedMatches = placeLateMatches({
    newcomer: entry.id,
    opponents: replay,
    weeks,
    perWeek: scheduling.rounds_per_week,
    maxPerWeek: settings.max_per_week,
    opponentExtraPerWeek: settings.opponent_extra_per_week,
    seed: options.seed,
  });
  if (!placedMatches.ok) return { error: placedMatches.error };
  const load = (entryId: number, week: number) =>
    weeks
      .find((one) => one.week === week)
      ?.matches.filter((m) => m.a === entryId || m.b === entryId).length ?? 0;

  const lastWindow = windows.get(lastWeek + options.addedWeeks) ?? weeksOf.last;
  const lastDay = zonedDate(lastWindow.end - 1, scheduling.time_zone).date;
  const lateTeam = {
    entryId: entry.id,
    slotId,
    name: chosen?.name ?? place.team.name,
    tag: '',
  };
  return {
    stageId: found.stageRow.id,
    entryId: entry.id,
    oldTeamId: place.team.id,
    bestOf: weeksOf.config.best_of,
    addedBefore: weeksOf.config.added_weeks,
    windows,
    played: slotMatches.filter((one) => one.status !== 'scheduled').map((one) => one.id),
    draft: {
      ok: true,
      place: { slotId, team: place.team.name, status },
      division: { id: found.divisionRow.id, name: found.divisionRow.name },
      teams,
      team: chosen,
      voided: plan.voided.map(line),
      kept: plan.kept.map(line),
      weeks: open.map((week) => ({
        week,
        firstDay: zonedDate(windows.get(week)?.start ?? 0, scheduling.time_zone).date,
        added: week > lastWeek,
        matches: placedMatches.matches
          .filter((m) => m.week === week)
          .map((m) => ({
            opponent: entries.find((one) => one.entryId === m.opponent) ?? lateTeam,
            catchUp: load(m.opponent, week) + 1 > scheduling.rounds_per_week,
          })),
      })),
      firstWeek: weeksOf.firstWeek,
      latestWeek: weeksOf.latestWeek,
      addedWeeks: options.addedWeeks,
      maxAddedWeeks: weeksOf.maxAddedWeeks,
      seed: options.seed,
      lastDay,
      overrun: options.addedWeeks > 0 && lastDay > found.seasonRow.endsOn,
    },
  };
}

/** What a takeover of the place would do, for staff to check before confirming. */
export function takeoverDraft(
  db: Reader,
  user: OrgUser,
  key: Key,
  slotId: number,
  options: TakeoverOptions,
  now: number,
): TakeoverDraft {
  const plan = planTakeover(db, user, key, slotId, options, now);
  return 'error' in plan ? { ok: false, error: plan.error } : plan.draft;
}

/**
 * The new team takes the place, in one transaction, drawn again inside it: the old team's results
 * annulled, each keeping the old team on its side; the place's sanctions moved to the old team,
 * where they count no more; the place active again with no forfeit, under the new team; then the
 * replays in their weeks. Audited: each match annulled or moved, and the takeover.
 */
export function publishTakeover(
  db: Db,
  user: OrgUser,
  key: Key,
  slotId: number,
  options: TakeoverOptions & { acceptOverrun: boolean },
  now: number,
): { ok: true } | { ok: false; error: TakeoverError } {
  return db.transaction((tx) => {
    const plan = planTakeover(tx, user, key, slotId, options, now);
    if ('error' in plan) return { ok: false, error: plan.error };
    const { draft } = plan;
    if (!draft.team) return { ok: false, error: 'unknown_team' };
    if (draft.overrun && !options.acceptOverrun) return { ok: false, error: 'overrun' };
    const reason = `Reprise de la place par ${draft.team.name}`;

    for (const matchId of plan.played) {
      tx.update(matchSlot)
        .set({ teamId: plan.oldTeamId })
        .where(
          and(
            eq(matchSlot.matchId, matchId),
            eq(matchSlot.sourceKind, 'entry'),
            eq(matchSlot.sourceRef, plan.entryId),
            isNull(matchSlot.teamId),
          ),
        )
        .run();
    }
    for (const { matchId } of draft.voided) {
      const before = tx.select().from(match).where(eq(match.id, matchId)).get();
      setGamesStatus(tx, matchId, 'void');
      tx.update(match).set({ status: 'void', validatedAt: now }).where(eq(match.id, matchId)).run();
      tx.insert(auditLog)
        .values({
          actorPlayerId: user.playerId,
          actorKind: 'user',
          action: 'match.void',
          entity: 'match',
          entityId: String(matchId),
          beforeJson: { status: before?.status ?? null },
          afterJson: { status: 'void', reason },
          at: now,
        })
        .run();
    }
    const sanctions = tx
      .select({ id: sanction.id })
      .from(sanction)
      .where(
        and(
          eq(sanction.seasonId, key.seasonId),
          eq(sanction.targetKind, 'slot'),
          eq(sanction.targetId, slotId),
        ),
      )
      .all()
      .map((row) => row.id);
    if (sanctions.length > 0) {
      tx.update(sanction)
        .set({ targetKind: 'team', targetId: plan.oldTeamId })
        .where(inArray(sanction.id, sanctions))
        .run();
    }
    const before = tx.select().from(slot).where(eq(slot.id, slotId)).get();
    tx.update(slot)
      .set({
        teamId: draft.team.id,
        status: 'active',
        forfeits: 0,
        excludedAt: null,
        autoExclusionOffReason: null,
        autoExclusionOffBy: null,
        autoExclusionOffAt: null,
      })
      .where(eq(slot.id, slotId))
      .run();

    let count = 0;
    for (const week of draft.weeks) {
      const window = plan.windows.get(week.week);
      // Every week of the draft has its window: drawn ones from their matches, added ones made.
      if (!window) throw new Error(`No window for week ${String(week.week)}`);
      for (const { opponent, catchUp } of week.matches) {
        if (opponent.entryId === null) throw new Error('An opponent without a stage entry');
        const mine = count % 2 === 0 ? 'a' : 'b';
        const created = tx
          .insert(match)
          .values({
            stageId: plan.stageId,
            week: week.week,
            bestOf: plan.bestOf,
            windowStart: window.start,
            windowEnd: window.end,
            catchUp,
            // The opponent plays one match more that week: its side may refuse it (M-68).
            catchUpSide: catchUp ? (mine === 'a' ? 'b' : 'a') : null,
          })
          .returning({ id: match.id })
          .get();
        tx.insert(matchSlot)
          .values([
            { matchId: created.id, side: mine, sourceKind: 'entry', sourceRef: plan.entryId },
            {
              matchId: created.id,
              side: mine === 'a' ? 'b' : 'a',
              sourceKind: 'entry',
              sourceRef: opponent.entryId,
            },
          ])
          .run();
        count += 1;
      }
    }
    if (draft.addedWeeks > 0) {
      const stageRow = tx.select().from(stage).where(eq(stage.id, plan.stageId)).get();
      const config = stageConfigSchema.parse(stageRow?.configJson ?? {});
      tx.update(stage)
        .set({ configJson: { ...config, added_weeks: plan.addedBefore + draft.addedWeeks } })
        .where(eq(stage.id, plan.stageId))
        .run();
    }
    tx.insert(auditLog)
      .values({
        actorPlayerId: user.playerId,
        actorKind: 'user',
        action: 'slot.takeover',
        entity: 'slot',
        entityId: String(slotId),
        beforeJson: {
          teamId: before?.teamId ?? null,
          status: before?.status ?? null,
          forfeits: before?.forfeits ?? null,
        },
        afterJson: {
          teamId: draft.team.id,
          voided: draft.voided.length,
          kept: draft.kept.length,
          replayed: count,
          sanctions,
          addedWeeks: draft.addedWeeks,
          seed: draft.seed,
          lastDay: draft.lastDay,
          overrun: draft.overrun,
        },
        at: now,
      })
      .run();
    return { ok: true };
  });
}
