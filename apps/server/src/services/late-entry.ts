import {
  latestStartWeek,
  placeLateMatches,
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
      lastDay: string;
      /** Its last week ends after the season: staff confirm first. */
      overrun: boolean;
    }
  | { ok: false; error: LateEntryError };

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

interface LatePlan {
  draft: Extract<LateEntryDraft, { ok: true }>;
  stageId: number;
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
  options: { addedWeeks: number; seed: number },
  now: number,
): LatePlan | { error: LateEntryError } {
  const access = openSeason(db, user, key);
  if (!access.ok) return access;
  const { row, seasonRow } = access;
  const divisionRow = db
    .select()
    .from(division)
    .where(and(eq(division.id, ids.divisionId), eq(division.seasonId, seasonRow.id)))
    .get();
  if (!divisionRow) return { error: 'not_found' };
  const stageRow = db
    .select()
    .from(stage)
    .where(and(eq(stage.divisionId, divisionRow.id), eq(stage.kind, 'round_robin')))
    .orderBy(asc(stage.id))
    .get();
  if (!stageRow || stageRow.status === 'draft') return { error: 'not_published' };
  const late = lateSlots(db, stageRow.id, divisionRow.id).find((s) => s.slotId === ids.slotId);
  if (!late) {
    const known = db.select().from(slot).where(eq(slot.id, ids.slotId)).get();
    return { error: known?.divisionId === divisionRow.id ? 'already_entered' : 'not_found' };
  }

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
  if (!Number.isInteger(options.addedWeeks) || options.addedWeeks < 0)
    return { error: 'too_many_weeks' };
  if (options.addedWeeks > maxAddedWeeks) return { error: 'too_many_weeks' };
  const last = windows.get(lastWeek);
  if (!last) return { error: 'not_published' };
  const lastFirstDay = zonedDate(last.start, scheduling.time_zone).date;
  for (let k = 1; k <= options.addedWeeks; k += 1) {
    windows.set(lastWeek + k, weekWindow(lastFirstDay, k + 1, scheduling.time_zone));
  }

  // From the first week not started yet.
  const open = [...windows.entries()]
    .filter(([, window]) => window.start > now)
    .map(([week]) => week)
    .sort((x, y) => x - y);
  const firstWeek = open[0] ?? lastWeek + 1;
  if (firstWeek > latestWeek) return { error: 'too_late' };

  const NEWCOMER = -1;
  const weeks: WeekMatches<number>[] = open.map((week) => ({
    week,
    matches: matches
      .filter((m) => m.week === week)
      .flatMap((m) => {
        const [a, b] = entriesOf(m.id);
        return a !== undefined && b !== undefined ? [{ a, b }] : [];
      }),
  }));
  const placed = placeLateMatches({
    newcomer: NEWCOMER,
    opponents: entries.map((entry) => entry.entryId),
    weeks,
    perWeek: scheduling.rounds_per_week,
    maxPerWeek: settings.max_per_week,
    opponentExtraPerWeek: settings.opponent_extra_per_week,
    seed: options.seed,
  });
  if (!placed.ok) return { error: placed.error };

  const lastUsed = lastWeek + options.addedWeeks;
  const lastWindow = windows.get(lastUsed) ?? last;
  // The last day is the day before the next week's first: the window's end is exclusive.
  const lastDay = zonedDate(lastWindow.end - 1, scheduling.time_zone).date;
  const load = (entryId: number, week: number) =>
    weeks.find((w) => w.week === week)?.matches.filter((m) => m.a === entryId || m.b === entryId)
      .length ?? 0;
  return {
    stageId: stageRow.id,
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
        matches: placed.matches
          .filter((m) => m.week === week)
          .map((m) => ({
            opponent: entries.find((entry) => entry.entryId === m.opponent) ?? late,
            catchUp: load(m.opponent, week) + 1 > scheduling.rounds_per_week,
          })),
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
  options: { addedWeeks: number; seed: number },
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
  options: { addedWeeks: number; seed: number; acceptOverrun: boolean },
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
        const created = tx
          .insert(match)
          .values({
            stageId: plan.stageId,
            week: week.week,
            bestOf: plan.bestOf,
            windowStart: window.start,
            windowEnd: window.end,
            catchUp,
          })
          .returning({ id: match.id })
          .get();
        // Sides come from the ranks at match time (section 5): the order only alternates.
        const late = count % 2 === 0 ? 'a' : 'b';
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
