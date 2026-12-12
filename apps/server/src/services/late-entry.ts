import {
  isUntouchedWeek,
  latestStartWeek,
  placeLateMatches,
  rerollUntouched,
  schedulingSchema,
  seasonSettingsSchema,
  stageConfigSchema,
  weekWindow,
  zonedDate,
  type WeekMatches,
} from '@ligo/core';
import { schema, type Db } from '@ligo/db';
import { and, asc, eq, inArray, ne } from 'drizzle-orm';
import { openSeason } from './admin-seasons.ts';
import type { OrgUser } from './orgs.ts';

// A team that joins a division after its schedule is published (design doc section 5, M-68): it
// plays every team of the division once, from the first week not started, at the latest in
// mid-season, at most `late_entry.max_per_week` matches a week; staff may add weeks after the
// last. The weeks already drawn stay as they are; a match that gives its opponent one more than
// its week holds is a catch-up match, which the opponent may ask staff to move or cancel.

const { auditLog, division, match, matchSlot, slot, stage, stageEntry, team } = schema;
type Reader = Pick<Db, 'select'>;
type Key = { orgSlug: string; compSlug: string; staffIds: readonly number[]; seasonId: number };

/** A team of the division, by its stage entry; the late team has none yet (null). */
export interface EntryTeam {
  entryId: number | null;
  slotId: number;
  name: string;
  tag: string;
}

export interface LateWeek {
  week: number;
  /** The week's first day, in the league's time zone. */
  firstDay: string;
  /** A week added after the last for this team. */
  added: boolean;
  matches: { opponent: EntryTeam; catchUp: boolean }[];
}

export type LateEntryError =
  | 'not_found'
  | 'not_allowed'
  | 'not_published'
  | 'already_entered'
  | 'too_late'
  | 'too_many_weeks'
  | 'does_not_fit'
  | 'overrun';

export type LateEntryDraft =
  | {
      ok: true;
      team: EntryTeam;
      division: { id: number; name: string };
      firstWeek: number;
      latestWeek: number;
      addedWeeks: number;
      /** Weeks staff may still add, after those added for earlier late teams. */
      maxAddedWeeks: number;
      seed: number;
      weeks: LateWeek[];
      /** The untouched weeks drawn again (M-68): the matches moved to another week. */
      reroll: boolean;
      moves: { a: string; b: string; from: number; to: number; catchUp: boolean }[];
      lastDay: string;
      /** Its last week ends after the season: staff confirm first. */
      overrun: boolean;
    }
  | { ok: false; error: LateEntryError };

/** The weeks staff add, the draw, and whether the untouched weeks are drawn again with it. */
export interface LateOptions {
  addedWeeks: number;
  seed: number;
  reroll: boolean;
}

/** The division's active slots that have a team and no entry in its published round robin. */
export function lateSlots(db: Reader, stageId: number, divisionId: number): EntryTeam[] {
  const entered = new Set(
    db
      .select({ slotId: stageEntry.slotId })
      .from(stageEntry)
      .where(eq(stageEntry.stageId, stageId))
      .all()
      .map((row) => row.slotId),
  );
  return db
    .select({ slotId: slot.id, name: team.name, tag: team.tag })
    .from(slot)
    .innerJoin(team, eq(slot.teamId, team.id))
    .where(and(eq(slot.divisionId, divisionId), eq(slot.status, 'active')))
    .orderBy(asc(slot.id))
    .all()
    .filter((row) => !entered.has(row.slotId))
    .map((row) => ({ ...row, entryId: null }));
}

/** A published division of the season, for its staff, with its round robin stage. */
export function publishedDivision(db: Reader, user: OrgUser, key: Key, divisionId: number) {
  const access = openSeason(db, user, key);
  if (!access.ok) return { ok: false as const, error: access.error };
  const { row, seasonRow } = access;
  const divisionRow = db
    .select()
    .from(division)
    .where(and(eq(division.id, divisionId), eq(division.seasonId, seasonRow.id)))
    .get();
  if (!divisionRow) return { ok: false as const, error: 'not_found' as const };
  const stageRow = db
    .select()
    .from(stage)
    .where(and(eq(stage.divisionId, divisionRow.id), eq(stage.kind, 'round_robin')))
    .orderBy(asc(stage.id))
    .get();
  if (!stageRow || stageRow.status === 'draft')
    return { ok: false as const, error: 'not_published' as const };
  return { ok: true as const, row, seasonRow, divisionRow, stageRow };
}

type Published = Extract<ReturnType<typeof publishedDivision>, { ok: true }>;

/**
 * A published division's weeks as a late team or a takeover sees them: its active teams, its
 * matches not annulled, each week's window (the weeks added included), the weeks not started
 * yet, and mid-season, the latest week such a team may start in.
 */
export function divisionWeeks(
  db: Reader,
  { row, seasonRow, stageRow }: Published,
  addedWeeks: number,
  now: number,
) {
  const scheduling = schedulingSchema.parse(row.schedulingJson);
  const config = stageConfigSchema.parse(stageRow.configJson);
  const settings = seasonSettingsSchema.parse(seasonRow.settingsJson).late_entry;
  const entries = db
    .select({ entryId: stageEntry.id, slotId: slot.id, name: team.name, tag: team.tag })
    .from(stageEntry)
    .innerJoin(slot, eq(stageEntry.slotId, slot.id))
    .innerJoin(team, eq(slot.teamId, team.id))
    .where(and(eq(stageEntry.stageId, stageRow.id), eq(slot.status, 'active')))
    .orderBy(asc(stageEntry.seed))
    .all();
  const matches = db
    .select()
    .from(match)
    .where(and(eq(match.stageId, stageRow.id), ne(match.status, 'void')))
    .orderBy(asc(match.id))
    .all();
  const sides = matches.length
    ? db
        .select()
        .from(matchSlot)
        .where(
          and(
            inArray(
              matchSlot.matchId,
              matches.map((m) => m.id),
            ),
            eq(matchSlot.sourceKind, 'entry'),
          ),
        )
        .all()
    : [];
  const entriesOf = (matchId: number) =>
    sides.filter((side) => side.matchId === matchId).map((side) => side.sourceRef);

  // The weeks drawn at publishing, without those added later, set mid-season.
  const lastWeek = Math.max(0, ...matches.map((m) => m.week ?? 0));
  const drawnWeeks = lastWeek - config.added_weeks;
  const regular = matches.filter((m) => !m.catchUp && m.week !== null);
  const firstLegWeeks =
    scheduling.legs === 2
      ? (regular.map((m) => m.week ?? 0).sort((x, y) => x - y)[Math.ceil(regular.length / 2) - 1] ??
        null)
      : null;
  const latestWeek = latestStartWeek({
    weeks: drawnWeeks,
    firstLegWeeks,
    setting: settings.latest_start_week,
  });

  // Each week's window, from its first match; then the weeks added, a week apart.
  const windows = new Map<number, { start: number; end: number }>();
  for (const m of matches) {
    if (m.week !== null && !windows.has(m.week)) {
      windows.set(m.week, { start: m.windowStart, end: m.windowEnd });
    }
  }
  const maxAddedWeeks = Math.max(0, settings.max_added_weeks - config.added_weeks);
  if (!Number.isInteger(addedWeeks) || addedWeeks < 0)
    return { ok: false as const, error: 'too_many_weeks' as const };
  if (addedWeeks > maxAddedWeeks) return { ok: false as const, error: 'too_many_weeks' as const };
  const last = windows.get(lastWeek);
  if (!last) return { ok: false as const, error: 'not_published' as const };
  const lastFirstDay = zonedDate(last.start, scheduling.time_zone).date;
  for (let k = 1; k <= addedWeeks; k += 1) {
    windows.set(lastWeek + k, weekWindow(lastFirstDay, k + 1, scheduling.time_zone));
  }

  // From the first week not started yet.
  const open = [...windows.entries()]
    .filter(([, window]) => window.start > now)
    .map(([week]) => week)
    .sort((x, y) => x - y);
  const firstWeek = open[0] ?? lastWeek + 1;
  if (firstWeek > latestWeek) return { ok: false as const, error: 'too_late' as const };
  const pairOf = (m: (typeof matches)[number]) => {
    const [a, b] = entriesOf(m.id);
    return a !== undefined && b !== undefined ? { a, b } : null;
  };
  return {
    ok: true as const,
    scheduling,
    config,
    settings,
    entries,
    matches,
    pairOf,
    lastWeek,
    latestWeek,
    windows,
    maxAddedWeeks,
    last,
    open,
    firstWeek,
  };
}

interface LatePlan {
  draft: Extract<LateEntryDraft, { ok: true }>;
  stageId: number;
  /** The untouched weeks' matches a redraw moves. */
  moved: { matchId: number; to: number; catchUp: boolean; overloaded: number[] }[];
  bestOf: number;
  addedBefore: number;
  windows: Map<number, { start: number; end: number }>;
  nextSeed: number;
  scheduling: ReturnType<typeof schedulingSchema.parse>;
}

/** The late team's matches as publishing will create them, or why it cannot enter. */
function planLateEntry(
  db: Reader,
  user: OrgUser,
  key: Key,
  ids: { divisionId: number; slotId: number },
  options: LateOptions,
  now: number,
): LatePlan | { error: LateEntryError } {
  const found = publishedDivision(db, user, key, ids.divisionId);
  if (!found.ok) return { error: found.error };
  const { seasonRow, divisionRow, stageRow } = found;
  const late = lateSlots(db, stageRow.id, divisionRow.id).find((s) => s.slotId === ids.slotId);
  if (!late) {
    const known = db.select().from(slot).where(eq(slot.id, ids.slotId)).get();
    return { error: known?.divisionId === divisionRow.id ? 'already_entered' : 'not_found' };
  }
  const weeksOf = divisionWeeks(db, found, options.addedWeeks, now);
  if (!weeksOf.ok) return { error: weeksOf.error };
  const {
    scheduling,
    config,
    settings,
    entries,
    matches,
    pairOf,
    lastWeek,
    latestWeek,
    windows,
    maxAddedWeeks,
    last,
    open,
    firstWeek,
  } = weeksOf;

  const NEWCOMER = -1;
  const perWeek = scheduling.rounds_per_week;
  const limits = {
    perWeek,
    maxPerWeek: settings.max_per_week,
    opponentExtraPerWeek: settings.opponent_extra_per_week,
    seed: options.seed,
  };
  const opponents = entries.map((entry) => entry.entryId);
  // Each week's matches once placed, for the loads that say which ones are catch-up matches.
  const final = new Map<number, { a: number; b: number }[]>(
    open.map((week) => [
      week,
      matches.flatMap((m) => {
        const pair = m.week === week ? pairOf(m) : null;
        return pair ? [pair] : [];
      }),
    ]),
  );
  let placed: { opponent: number; week: number }[];
  const moves: { matchId: number; pair: { a: number; b: number }; from: number; to: number }[] = [];
  if (!options.reroll) {
    const weeks: WeekMatches<number>[] = open.map((week) => ({
      week,
      matches: final.get(week) ?? [],
    }));
    const reply = placeLateMatches({ newcomer: NEWCOMER, opponents, weeks, ...limits });
    if (!reply.ok) return { error: reply.error };
    placed = reply.matches;
  } else {
    // The weeks nothing has started in, those added, and the matches they hold, drawn again.
    const untouched = open.filter(
      (week) =>
        week > lastWeek ||
        (!config.opened_weeks.includes(week) &&
          isUntouchedWeek(
            matches
              .filter((m) => m.week === week)
              .map((m) => ({
                status: m.status,
                timeAgreed: m.scheduledAt !== null,
                vetoStarted: m.vetoStartedAt !== null,
                channelOpen: m.channelId !== null,
              })),
          )),
    );
    const held = matches.flatMap((m) => {
      const pair = m.week !== null && untouched.includes(m.week) ? pairOf(m) : null;
      return pair && m.week !== null ? [{ ...pair, week: m.week, matchId: m.id }] : [];
    });
    const reply = rerollUntouched({
      newcomer: NEWCOMER,
      pairs: [...held, ...opponents.map((a) => ({ a, b: NEWCOMER, week: null }))],
      weeks: untouched,
      ...limits,
    });
    if (!reply.ok) return { error: reply.error };
    for (const week of untouched) final.set(week, []);
    placed = [];
    for (const [i, pair] of reply.pairs.entries()) {
      const was = held[i];
      if (was) {
        final.get(pair.week)?.push({ a: pair.a, b: pair.b });
        if (was.week !== pair.week) {
          moves.push({ matchId: was.matchId, pair, from: was.week, to: pair.week });
        }
      } else placed.push({ opponent: pair.a, week: pair.week });
    }
    placed.sort((x, y) => x.week - y.week);
  }
  for (const m of placed) final.get(m.week)?.push({ a: m.opponent, b: NEWCOMER });
  const load = (entryId: number, week: number) =>
    (final.get(week) ?? []).filter((m) => m.a === entryId || m.b === entryId).length;
  /** One more match than its week holds for a team of the division. */
  const extra = (pair: { a: number; b: number }, week: number) =>
    [pair.a, pair.b].some((side) => side !== NEWCOMER && load(side, week) > perWeek);
  const nameOf = (entryId: number) =>
    entries.find((entry) => entry.entryId === entryId)?.name ?? late.name;

  const lastUsed = lastWeek + options.addedWeeks;
  const lastWindow = windows.get(lastUsed) ?? last;
  // The last day is the day before the next week's first: the window's end is exclusive.
  const lastDay = zonedDate(lastWindow.end - 1, scheduling.time_zone).date;
  return {
    stageId: stageRow.id,
    moved: moves.map((move) => ({
      matchId: move.matchId,
      to: move.to,
      catchUp: extra(move.pair, move.to),
      overloaded: [move.pair.a, move.pair.b].filter(
        (side) => side !== NEWCOMER && load(side, move.to) > perWeek,
      ),
    })),
    bestOf: config.best_of,
    addedBefore: config.added_weeks,
    windows,
    scheduling,
    nextSeed:
      Math.max(
        0,
        ...db
          .select({ seed: stageEntry.seed })
          .from(stageEntry)
          .where(eq(stageEntry.stageId, stageRow.id))
          .all()
          .map((entry) => entry.seed),
      ) + 1,
    draft: {
      ok: true,
      team: late,
      division: { id: divisionRow.id, name: divisionRow.name },
      firstWeek,
      latestWeek,
      addedWeeks: options.addedWeeks,
      maxAddedWeeks,
      seed: options.seed,
      weeks: open.map((week) => ({
        week,
        firstDay: zonedDate(windows.get(week)?.start ?? 0, scheduling.time_zone).date,
        added: week > lastWeek,
        matches: placed
          .filter((m) => m.week === week)
          .map((m) => ({
            opponent: entries.find((entry) => entry.entryId === m.opponent) ?? late,
            catchUp: extra({ a: m.opponent, b: NEWCOMER }, week),
          })),
      })),
      reroll: options.reroll,
      moves: moves.map((move) => ({
        a: nameOf(move.pair.a),
        b: nameOf(move.pair.b),
        from: move.from,
        to: move.to,
        catchUp: extra(move.pair, move.to),
      })),
      lastDay,
      overrun: options.addedWeeks > 0 && lastDay > seasonRow.endsOn,
    },
  };
}

/** The draft of a late team's matches, for staff to check before it enters. */
export function lateEntryDraft(
  db: Reader,
  user: OrgUser,
  key: Key,
  ids: { divisionId: number; slotId: number },
  options: LateOptions,
  now: number,
): LateEntryDraft {
  const plan = planLateEntry(db, user, key, ids, options, now);
  return 'error' in plan ? { ok: false, error: plan.error } : plan.draft;
}

/**
 * The late team enters: its stage entry, then its matches in their weeks' windows, the weeks
 * added counted on the stage. Drawn again inside the transaction, so a draft gone stale since
 * staff saw it is never published. Audited.
 */
export function publishLateEntry(
  db: Db,
  user: OrgUser,
  key: Key,
  ids: { divisionId: number; slotId: number },
  options: LateOptions & { acceptOverrun: boolean },
  now: number,
): { ok: true } | { ok: false; error: LateEntryError } {
  return db.transaction((tx) => {
    const plan = planLateEntry(tx, user, key, ids, options, now);
    if ('error' in plan) return { ok: false, error: plan.error };
    const { draft } = plan;
    if (draft.overrun && !options.acceptOverrun) return { ok: false, error: 'overrun' };
    const entryId = tx
      .insert(stageEntry)
      .values({ stageId: plan.stageId, slotId: draft.team.slotId, seed: plan.nextSeed })
      .returning({ id: stageEntry.id })
      .get().id;
    let count = 0;
    for (const week of draft.weeks) {
      const window = plan.windows.get(week.week);
      // Every week of the draft has its window: drawn ones from their matches, added ones made.
      if (!window) throw new Error(`No window for week ${String(week.week)}`);
      for (const { opponent, catchUp } of week.matches) {
        if (opponent.entryId === null) throw new Error('An opponent without a stage entry');
        // Sides come from the ranks at match time (section 5): the order only alternates.
        const late = count % 2 === 0 ? 'a' : 'b';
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
            catchUpSide: catchUp ? (late === 'a' ? 'b' : 'a') : null,
          })
          .returning({ id: match.id })
          .get();
        tx.insert(matchSlot)
          .values([
            { matchId: created.id, side: late, sourceKind: 'entry', sourceRef: entryId },
            {
              matchId: created.id,
              side: late === 'a' ? 'b' : 'a',
              sourceKind: 'entry',
              sourceRef: opponent.entryId,
            },
          ])
          .run();
        count += 1;
      }
    }
    for (const move of plan.moved) {
      const window = plan.windows.get(move.to);
      const before = tx.select().from(match).where(eq(match.id, move.matchId)).get();
      // Drawn again just above from the stored matches, in weeks that all have a window.
      if (!window || !before) throw new Error(`Match ${String(move.matchId)} cannot move`);
      // The side playing one match more that week; null when both are.
      const [only] = move.overloaded.length === 1 ? move.overloaded : [];
      const side =
        only === undefined
          ? null
          : (tx
              .select({ side: matchSlot.side })
              .from(matchSlot)
              .where(
                and(
                  eq(matchSlot.matchId, move.matchId),
                  eq(matchSlot.sourceKind, 'entry'),
                  eq(matchSlot.sourceRef, only),
                ),
              )
              .get()?.side ?? null);
      tx.update(match)
        .set({
          week: move.to,
          windowStart: window.start,
          windowEnd: window.end,
          catchUp: move.catchUp,
          catchUpSide: move.catchUp ? side : null,
        })
        .where(eq(match.id, move.matchId))
        .run();
      tx.insert(auditLog)
        .values({
          actorPlayerId: user.playerId,
          actorKind: 'user',
          action: 'match.move',
          entity: 'match',
          entityId: String(move.matchId),
          beforeJson: {
            week: before.week,
            windowStart: before.windowStart,
            windowEnd: before.windowEnd,
          },
          afterJson: {
            week: move.to,
            windowStart: window.start,
            windowEnd: window.end,
            lateEntry: draft.team.slotId,
          },
          at: now,
        })
        .run();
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
        action: 'schedule.late_entry',
        entity: 'stage',
        entityId: String(plan.stageId),
        beforeJson: null,
        afterJson: {
          slotId: draft.team.slotId,
          team: draft.team.name,
          seed: draft.seed,
          firstWeek: draft.firstWeek,
          addedWeeks: draft.addedWeeks,
          reroll: draft.reroll,
          moved: plan.moved.length,
          matches: count,
          catchUp: draft.weeks.flatMap((w) => w.matches).filter((m) => m.catchUp).length,
          lastDay: draft.lastDay,
          overrun: draft.overrun,
        },
        at: now,
      })
      .run();
    return { ok: true };
  });
}
