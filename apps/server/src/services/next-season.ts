import {
  computeStandings,
  planSeasonMoves,
  SEASON_BARRAGES,
  type BarrageSkippedRule,
  type BarrageState,
  type MoveOutcome,
  type MovesDivision,
  type SeasonBarrages,
  type SeasonMovesPlan,
} from '@ligo/core';
import { loadStandingsInput, schema, type Db } from '@ligo/db';
import { and, asc, desc, eq, inArray, ne, notInArray } from 'drizzle-orm';
import { z } from 'zod';
import { draftSeason, insertSeason, openSeason, type Key } from './admin-seasons.ts';
import type { OrgUser } from './orgs.ts';
import type { SettingErrors } from './settings-form.ts';

// The next season's places, from this season's final tables (phase 6; design doc section 5,
// "Promotion, relegation and barrages"; O-43, maintainer, 12 December 2026). The plan is computed
// on every call from the regular season's results, like the standings, so it stays provisional
// until staff create the next season, which keeps each team's place (`reserved_place`). A team
// that left (excluded or withdrawn) ranks below every team that played to the end.

const { auditLog, division, match, reservedPlace, season, slot, stage, team } = schema;
type Reader = Pick<Db, 'select'>;
type SeasonKey = Key & { seasonId: number };

const REASON_MAX = 500;
/** A place whose team is no longer in the season. */
const GONE = ['withdrawn', 'excluded'] as const;
/** A match whose result no longer changes. */
const SETTLED = ['validated', 'forfeit', 'void'] as const;
/** A move that waits for staff or a barrage: the plan is not complete. */
const UNDECIDED: readonly MoveOutcome[] = ['barrage_pending', 'tie', 'staff'];
/** The moves that keep a place, as `reserved_place.outcome` stores them. */
const RESERVED_OUTCOMES = schema.RESERVED_PLACE_OUTCOMES;

export interface TeamRef {
  id: number;
  name: string;
  tag: string;
}

export interface NextSeasonRow {
  /** The place's team, which keeps the place: the one that took it over, if any. */
  team: TeamRef;
  /** Place in the final table, teams that left last. */
  place: number;
  shared: boolean;
  gone: boolean;
  outcome: MoveOutcome;
  /** The division whose place it takes next season; null: none yet, or none. */
  to: { id: number; name: string } | null;
}

export interface NextSeasonDivision {
  id: number;
  name: string;
  level: number;
  rows: NextSeasonRow[];
  next: {
    /** As many places as this season. */
    size: number;
    teams: TeamRef[];
    free: number;
    /**
     * Once every move is decided, the lower division's next teams for the free places (O-38):
     * a suggestion, which staff apply by hand.
     */
    suggested: TeamRef[];
  };
}

export interface NextSeasonBarrage {
  upper: { division: string; team: TeamRef | null };
  lower: { division: string; team: TeamRef | null };
  state: BarrageState;
}

export type NextSeasonView =
  | {
      ok: true;
      org: { name: string; slug: string };
      competition: { name: string; slug: string };
      season: {
        id: number;
        name: string;
        status: string;
        barrages: SeasonBarrages;
        /** Why staff skipped the barrages; null while they are played. */
        barragesReason: string | null;
      };
      barrageSkipped: BarrageSkippedRule;
      /** Regular-season matches whose result can still change. */
      unfinished: number;
      /** The next season, once created from this plan. */
      created: { id: number; name: string } | null;
      divisions: NextSeasonDivision[];
      barrages: NextSeasonBarrage[];
      ties: { division: string; teams: TeamRef[]; places: [number, number] }[];
      /** The next season's places, once created. */
      reserved: NextSeasonPlaces | null;
    }
  | { ok: false; error: 'not_found' | 'not_allowed' | 'shared_level' };

type CompetitionRow = typeof schema.competition.$inferSelect;
type ReservedOutcome = (typeof schema.RESERVED_PLACE_OUTCOMES)[number];
type ReservedStatus = (typeof schema.RESERVED_PLACE_STATUSES)[number];

export interface NextSeasonPlaces {
  season: { id: number; name: string; status: string };
  /** Staff change places only while the next season takes registrations. */
  editable: boolean;
  divisions: {
    id: number;
    name: string;
    places: {
      id: number;
      team: TeamRef;
      outcome: ReservedOutcome;
      status: ReservedStatus;
      releasedReason: string | null;
    }[];
  }[];
  /** The organisation's teams of the game with no place kept in the next season. */
  teams: TeamRef[];
}

/** A division's final table, as `planSeasonMoves` reads it, with each row's place. */
function finalTable(db: Reader, seasonId: number, divisionId: number) {
  const places = db
    .select({ id: slot.id, teamId: slot.teamId, status: slot.status })
    .from(slot)
    .where(eq(slot.divisionId, divisionId))
    .all();
  const regular = db
    .select({ id: stage.id })
    .from(stage)
    .where(
      and(
        eq(stage.seasonId, seasonId),
        eq(stage.divisionId, divisionId),
        eq(stage.kind, 'round_robin'),
      ),
    )
    .orderBy(asc(stage.ord))
    .get();
  const data = regular && loadStandingsInput(db, regular.id);
  const standings = data && computeStandings(data.input);
  if (standings && !standings.ok) {
    // As on the standings page: a setup fault staff must see, not a plan built on other rules.
    throw new Error(`Standings of division ${String(divisionId)} failed`);
  }
  const ranked = standings
    ? standings.rows.flatMap((row) => {
        const slotId = data.teams.find((entry) => entry.entry === row.entry)?.slotId;
        const place = places.find((candidate) => candidate.id === slotId);
        return place ? [{ place, rank: row.rank, shared: row.shared }] : [];
      })
    : // No schedule: every team level, so every place that matters waits for staff.
      places.map((place) => ({ place, rank: 1, shared: places.length > 1 }));
  const gone = (status: string) => (GONE as readonly string[]).includes(status);
  return [
    ...ranked.filter((row) => !gone(row.place.status)),
    ...ranked.filter((row) => gone(row.place.status)),
  ].map((row) => ({
    slotId: row.place.id,
    team: row.place.teamId,
    rank: row.rank,
    shared: row.shared,
    gone: gone(row.place.status),
  }));
}

/** The season created from this one's plan: the one its places are reserved in. */
export function nextSeasonOf(db: Reader, seasonId: number): { id: number; name: string } | null {
  return (
    db
      .select({ id: season.id, name: season.name })
      .from(reservedPlace)
      .innerJoin(slot, eq(reservedPlace.fromSlotId, slot.id))
      .innerJoin(division, eq(slot.divisionId, division.id))
      .innerJoin(season, eq(reservedPlace.seasonId, season.id))
      .where(eq(division.seasonId, seasonId))
      .get() ?? null
  );
}

/** The regular season's matches whose result can still change. */
function unfinishedMatches(db: Reader, seasonId: number): number {
  return db
    .select({ id: match.id })
    .from(match)
    .innerJoin(stage, eq(match.stageId, stage.id))
    .where(
      and(
        eq(stage.seasonId, seasonId),
        eq(stage.kind, 'round_robin'),
        notInArray(match.status, [...SETTLED]),
      ),
    )
    .all().length;
}

const reasonSchema = z.object({ reason: z.string() });

/** Why staff skipped the season's barrages, from the audit log. */
function barragesReason(db: Reader, seasonId: number): string | null {
  const latest = db
    .select({ after: auditLog.afterJson })
    .from(auditLog)
    .where(
      and(
        eq(auditLog.action, 'season.barrages'),
        eq(auditLog.entity, 'season'),
        eq(auditLog.entityId, String(seasonId)),
      ),
    )
    .orderBy(desc(auditLog.id))
    .get();
  const read = reasonSchema.safeParse(latest?.after);
  return read.success ? read.data.reason : null;
}

export interface SeasonPlan {
  /** The season's divisions, top level first, each with its final table. */
  divisions: (typeof division.$inferSelect & { table: ReturnType<typeof finalTable> })[];
  moves: SeasonMovesPlan;
}

/** The season's moves, computed from its final tables. */
export function seasonPlan(
  db: Reader,
  seasonRow: typeof season.$inferSelect,
  competitionRow: typeof schema.competition.$inferSelect,
): SeasonPlan | null {
  const divisions = db
    .select()
    .from(division)
    .where(eq(division.seasonId, seasonRow.id))
    .orderBy(asc(division.level), asc(division.name))
    .all()
    .map((row) => ({ ...row, table: finalTable(db, seasonRow.id, row.id) }));
  const plan = planSeasonMoves({
    divisions: divisions.map((row): MovesDivision => ({
      id: row.id,
      level: row.level,
      rows: row.table,
    })),
    rules: competitionRow.rulesetJson.promotion,
    barrages: seasonRow.settingsJson.barrages,
    // No barrage can be scheduled on Ligo yet (phase 6): a played barrage waits for staff, who
    // place its teams by hand once it is played.
    results: [],
  });
  return plan.ok ? { divisions, moves: plan } : null;
}

/** The season's "Saison suivante" page: the plan, and the next season once created. */
export function nextSeasonAdmin(db: Reader, user: OrgUser, key: SeasonKey): NextSeasonView {
  const access = openSeason(db, user, key);
  if (!access.ok) return access;
  const { orgRow, row: competitionRow, seasonRow } = access;
  const found = seasonPlan(db, seasonRow, competitionRow);
  if (!found) return { ok: false, error: 'shared_level' };
  const { divisions: tables, moves: plan } = found;

  const teamIds = tables.flatMap((row) => row.table.map((line) => line.team));
  const teams = new Map(
    (teamIds.length === 0
      ? []
      : db
          .select({ id: team.id, name: team.name, tag: team.tag })
          .from(team)
          .where(inArray(team.id, teamIds))
          .all()
    ).map((row) => [row.id, row]),
  );
  const ref = (id: number | null): TeamRef | null => (id === null ? null : (teams.get(id) ?? null));
  const refs = (ids: readonly number[]) => ids.flatMap((id) => ref(id) ?? []);
  const named = (id: number | null) => {
    const hit = tables.find((row) => row.id === id);
    return hit ? { id: hit.id, name: hit.name } : null;
  };
  const decided = !plan.moves.some((move) => UNDECIDED.includes(move.outcome));

  const divisions = tables.map((row, index): NextSeasonDivision => {
    const next = refs(plan.next.find((entry) => entry.division === row.id)?.teams ?? []);
    const free = Math.max(0, row.table.length - next.length);
    const lower = tables[index + 1];
    const suggested =
      decided && lower
        ? plan.moves
            .filter((move) => move.from === lower.id && move.to === lower.id)
            .slice(0, free)
            .map((move) => move.team)
        : [];
    return {
      id: row.id,
      name: row.name,
      level: row.level,
      rows: row.table.flatMap((line, place) => {
        const move = plan.moves.find((entry) => entry.team === line.team);
        const shown = ref(line.team);
        if (!move || !shown) return [];
        return [
          {
            team: shown,
            place: place + 1,
            shared: line.shared,
            gone: line.gone,
            outcome: move.outcome,
            to: named(move.to),
          },
        ];
      }),
      next: { size: row.table.length, teams: next, free, suggested: refs(suggested) },
    };
  });

  const nameOf = (id: number) => named(id)?.name ?? '';
  const created = nextSeasonOf(db, seasonRow.id);
  const barrages = seasonRow.settingsJson.barrages;
  return {
    ok: true,
    org: { name: orgRow.name, slug: orgRow.slug },
    competition: { name: competitionRow.name, slug: competitionRow.slug },
    season: {
      id: seasonRow.id,
      name: seasonRow.name,
      status: seasonRow.status,
      barrages,
      barragesReason: barrages === 'skipped' ? barragesReason(db, seasonRow.id) : null,
    },
    barrageSkipped: competitionRow.rulesetJson.promotion.barrage_skipped,
    unfinished: unfinishedMatches(db, seasonRow.id),
    created,
    divisions,
    barrages: plan.barrages.map((barrage) => ({
      upper: { division: nameOf(barrage.upper.division), team: ref(barrage.upper.team) },
      lower: { division: nameOf(barrage.lower.division), team: ref(barrage.lower.team) },
      state: barrage.state,
    })),
    ties: plan.ties.map((tie) => ({
      division: nameOf(tie.division),
      teams: refs(tie.teams),
      places: tie.places,
    })),
    reserved: created && nextSeasonPlaces(db, created.id, orgRow.id, competitionRow.title),
  };
}

/** The next season's places by division, and the teams that could take one. */
function nextSeasonPlaces(
  db: Reader,
  seasonId: number,
  orgId: number,
  title: CompetitionRow['title'],
): NextSeasonPlaces | null {
  const seasonRow = db.select().from(season).where(eq(season.id, seasonId)).get();
  if (!seasonRow) return null;
  const places = db
    .select({ place: reservedPlace, team: { id: team.id, name: team.name, tag: team.tag } })
    .from(reservedPlace)
    .innerJoin(team, eq(reservedPlace.teamId, team.id))
    .where(eq(reservedPlace.seasonId, seasonId))
    .orderBy(asc(reservedPlace.id))
    .all();
  const kept = new Set(
    places.filter((row) => row.place.status !== 'released').map((row) => row.team.id),
  );
  return {
    season: { id: seasonRow.id, name: seasonRow.name, status: seasonRow.status },
    editable: seasonRow.status === 'registration',
    divisions: db
      .select({ id: division.id, name: division.name })
      .from(division)
      .where(eq(division.seasonId, seasonId))
      .orderBy(asc(division.level), asc(division.name))
      .all()
      .map((row) => ({
        ...row,
        places: places
          .filter((entry) => entry.place.divisionId === row.id)
          .map(({ place, team: shown }) => ({
            id: place.id,
            team: shown,
            outcome: place.outcome,
            status: place.status,
            releasedReason: place.releasedReason,
          })),
      })),
    teams: db
      .select({ id: team.id, name: team.name, tag: team.tag })
      .from(team)
      .where(and(eq(team.orgId, orgId), eq(team.title, title)))
      .orderBy(asc(team.name))
      .all()
      .filter((row) => !kept.has(row.id)),
  };
}

export type SetBarragesReply =
  | { ok: true }
  | {
      ok: false;
      error: 'not_found' | 'not_allowed' | 'invalid' | 'reason_required' | 'already_created';
    };

/**
 * Staff skip the season's barrages, with a reason, or play them again (O-43). Audited in the same
 * transaction. Once the next season is created from the plan, its places are kept: it changes no
 * more.
 */
export function setSeasonBarrages(
  db: Db,
  user: OrgUser,
  key: SeasonKey,
  request: { barrages: string; reason: string },
  now: number,
): SetBarragesReply {
  const access = openSeason(db, user, key);
  if (!access.ok) return access;
  const { seasonRow } = access;
  const barrages = SEASON_BARRAGES.find((value) => value === request.barrages);
  if (!barrages) return { ok: false, error: 'invalid' };
  const reason = request.reason.trim().slice(0, REASON_MAX);
  if (barrages === 'skipped' && reason === '') return { ok: false, error: 'reason_required' };
  if (nextSeasonOf(db, seasonRow.id)) return { ok: false, error: 'already_created' };
  const before = seasonRow.settingsJson.barrages;
  if (before === barrages) return { ok: true };
  db.transaction((tx) => {
    tx.update(season)
      .set({ settingsJson: { ...seasonRow.settingsJson, barrages } })
      .where(eq(season.id, seasonRow.id))
      .run();
    tx.insert(auditLog)
      .values({
        actorPlayerId: user.playerId,
        actorKind: 'user',
        action: 'season.barrages',
        entity: 'season',
        entityId: String(seasonRow.id),
        beforeJson: { barrages: before },
        afterJson: reason === '' ? { barrages } : { barrages, reason },
        at: now,
      })
      .run();
  });
  return { ok: true };
}

export type CreateNextSeasonReply =
  | { ok: true; id: number }
  | {
      ok: false;
      error: 'not_found' | 'not_allowed' | 'shared_level' | 'already_created';
    }
  /** Regular-season matches are unplayed: staff confirm the tables as they stand. */
  | { ok: false; error: 'unfinished'; unfinished: number }
  | { ok: false; error: 'invalid'; errors: SettingErrors };

/**
 * Creates the next season from the plan. While regular-season matches are unplayed, it needs
 * `confirmed`: the tables count as they stand (Ligue 2's last rounds may never be played, O-43
 * question 5). The new season takes registrations, with this season's divisions (name, level, Discord category prefix,
 * results channel and staff role) and each decided team's place reserved in its division. A
 * team whose place waits for a barrage or for staff gets none: staff place it on the page. The
 * cup may still be under way (Season 3's final is on 20 December). Audited in the same
 * transaction.
 */
export function createNextSeason(
  db: Db,
  user: OrgUser,
  key: SeasonKey,
  form: Readonly<Record<string, string>>,
  now: number,
  options: { confirmed?: boolean } = {},
): CreateNextSeasonReply {
  const access = openSeason(db, user, key);
  if (!access.ok) return access;
  const { row: competitionRow, seasonRow } = access;
  if (nextSeasonOf(db, seasonRow.id)) return { ok: false, error: 'already_created' };
  const unfinished = unfinishedMatches(db, seasonRow.id);
  if (unfinished > 0 && options.confirmed !== true) {
    return { ok: false, error: 'unfinished', unfinished };
  }
  const found = seasonPlan(db, seasonRow, competitionRow);
  if (!found) return { ok: false, error: 'shared_level' };
  const draft = draftSeason(db, competitionRow, form);
  if (!draft.ok) return draft;

  const created = db.transaction((tx) => {
    const inserted = insertSeason(tx, user, competitionRow.id, draft, now);
    const divisionOf = new Map<number, number>();
    for (const old of found.divisions) {
      const copy = tx
        .insert(division)
        .values({
          seasonId: inserted.id,
          name: old.name,
          kind: old.kind,
          level: old.level,
          region: old.region,
          categoryPrefix: old.categoryPrefix,
          resultsChannelId: old.resultsChannelId,
          staffRoleId: old.staffRoleId,
        })
        .returning({ id: division.id })
        .get();
      divisionOf.set(old.id, copy.id);
    }
    const slotOf = new Map(
      found.divisions.flatMap((old) => old.table.map((line) => [line.team, line.slotId])),
    );
    const places = found.moves.moves.flatMap((move) => {
      const divisionId = move.to === null ? undefined : divisionOf.get(move.to);
      const outcome = RESERVED_OUTCOMES.find((entry) => entry === move.outcome);
      if (divisionId === undefined || !outcome) return [];
      return [
        {
          seasonId: inserted.id,
          divisionId,
          teamId: move.team,
          fromSlotId: slotOf.get(move.team) ?? null,
          outcome,
          createdAt: now,
        },
      ];
    });
    if (places.length > 0) tx.insert(reservedPlace).values(places).run();
    tx.insert(auditLog)
      .values({
        actorPlayerId: user.playerId,
        actorKind: 'user',
        action: 'season.next',
        entity: 'season',
        entityId: String(inserted.id),
        beforeJson: null,
        afterJson: {
          from: seasonRow.id,
          places: places.length,
          unfinished,
          barrages: seasonRow.settingsJson.barrages,
          moves: found.moves.moves,
        },
        at: now,
      })
      .run();
    return inserted;
  });
  return { ok: true, id: created.id };
}

/** A change staff make to the next season's places, always with a reason. */
export type PlaceChange =
  | { action: 'add'; teamId: number; divisionId: number; reason: string }
  | { action: 'move'; placeId: number; divisionId: number; reason: string }
  | { action: 'release'; placeId: number; reason: string };

export type PlaceChangeError =
  | 'not_found'
  | 'not_allowed'
  /** The next season is not created yet. */
  | 'not_created'
  /** It no longer takes registrations: its places are slots now. */
  | 'not_now'
  | 'unknown_place'
  | 'unknown_division'
  | 'unknown_team'
  /** Taken by a registration, or freed already. */
  | 'not_reserved'
  | 'same_division'
  | 'team_has_place'
  | 'reason_required';

export type PlaceChangeReply = { ok: true } | { ok: false; error: PlaceChangeError };

/**
 * Staff give a team a place in the next season, move a place to another division, or free it
 * (O-38, O-43): for a barrage played elsewhere, a tie, a free place, a team that does not come
 * back. A place they give or move is `staff`'s; a freed one stays on the page with its reason.
 * Audited in the same transaction.
 */
export function changeReservedPlace(
  db: Db,
  user: OrgUser,
  key: SeasonKey,
  request: PlaceChange,
  now: number,
): PlaceChangeReply {
  const access = openSeason(db, user, key);
  if (!access.ok) return access;
  const { orgRow, row: competitionRow, seasonRow } = access;
  const next = nextSeasonOf(db, seasonRow.id);
  if (!next) return { ok: false, error: 'not_created' };
  const nextRow = db.select().from(season).where(eq(season.id, next.id)).get();
  if (nextRow?.status !== 'registration') return { ok: false, error: 'not_now' };
  const reason = request.reason.trim().slice(0, REASON_MAX);

  return db.transaction((tx): PlaceChangeReply => {
    const divisionIn = (id: number) =>
      tx
        .select({ id: division.id })
        .from(division)
        .where(and(eq(division.id, id), eq(division.seasonId, next.id)))
        .get();
    const audit = (
      action: string,
      placeId: number,
      before: Record<string, unknown> | null,
      after: Record<string, unknown>,
    ) =>
      tx
        .insert(auditLog)
        .values({
          actorPlayerId: user.playerId,
          actorKind: 'user',
          action,
          entity: 'reserved_place',
          entityId: String(placeId),
          beforeJson: before,
          afterJson: { ...after, reason },
          at: now,
        })
        .run();

    if (request.action === 'add') {
      if (!divisionIn(request.divisionId)) return { ok: false, error: 'unknown_division' };
      const chosen = tx
        .select({ id: team.id })
        .from(team)
        .where(
          and(
            eq(team.id, request.teamId),
            eq(team.orgId, orgRow.id),
            eq(team.title, competitionRow.title),
          ),
        )
        .get();
      if (!chosen) return { ok: false, error: 'unknown_team' };
      const held = tx
        .select({ id: reservedPlace.id })
        .from(reservedPlace)
        .where(
          and(
            eq(reservedPlace.seasonId, next.id),
            eq(reservedPlace.teamId, chosen.id),
            ne(reservedPlace.status, 'released'),
          ),
        )
        .get();
      if (held) return { ok: false, error: 'team_has_place' };
      if (reason === '') return { ok: false, error: 'reason_required' };
      const fromSlot = tx
        .select({ id: slot.id })
        .from(slot)
        .innerJoin(division, eq(slot.divisionId, division.id))
        .where(and(eq(slot.teamId, chosen.id), eq(division.seasonId, seasonRow.id)))
        .get();
      const inserted = tx
        .insert(reservedPlace)
        .values({
          seasonId: next.id,
          divisionId: request.divisionId,
          teamId: chosen.id,
          fromSlotId: fromSlot?.id ?? null,
          outcome: 'staff',
          createdAt: now,
        })
        .returning({ id: reservedPlace.id })
        .get();
      audit('reserved_place.add', inserted.id, null, {
        teamId: chosen.id,
        divisionId: request.divisionId,
      });
      return { ok: true };
    }

    const place = tx
      .select()
      .from(reservedPlace)
      .where(and(eq(reservedPlace.id, request.placeId), eq(reservedPlace.seasonId, next.id)))
      .get();
    if (!place) return { ok: false, error: 'unknown_place' };
    if (place.status !== 'reserved') return { ok: false, error: 'not_reserved' };

    if (request.action === 'move') {
      if (!divisionIn(request.divisionId)) return { ok: false, error: 'unknown_division' };
      if (request.divisionId === place.divisionId) return { ok: false, error: 'same_division' };
      if (reason === '') return { ok: false, error: 'reason_required' };
      tx.update(reservedPlace)
        .set({ divisionId: request.divisionId, outcome: 'staff' })
        .where(eq(reservedPlace.id, place.id))
        .run();
      audit(
        'reserved_place.move',
        place.id,
        { divisionId: place.divisionId, outcome: place.outcome },
        { divisionId: request.divisionId, outcome: 'staff' },
      );
      return { ok: true };
    }

    if (reason === '') return { ok: false, error: 'reason_required' };
    tx.update(reservedPlace)
      .set({ status: 'released', releasedReason: reason })
      .where(eq(reservedPlace.id, place.id))
      .run();
    audit('reserved_place.release', place.id, { status: place.status }, { status: 'released' });
    return { ok: true };
  });
}
