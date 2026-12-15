import type { TeamRole } from './team-roles.ts';
import { zonedDate } from './time.ts';

// The public history of a team's people (maintainer, 15 December 2026): who joined and left its
// lineup and its staff, who became a starter or a substitute, and each new captain. Pure: the
// service reads the stays and the role changes. Each day is told by what it changed, comparing
// how it ended with how the day before did, so a slip put right the same day never shows.

export interface HistoryPlace {
  role: 'player' | 'sub';
  captain: boolean;
}

/** One stay in a season's lineup, with the player's role now, or when they left. */
export interface LineupStint extends HistoryPlace {
  seasonId: number;
  playerId: number;
  from: number;
  /** Null while they are in it. */
  to: number | null;
}

/** A role changed during a stay. */
export interface RoleEdit {
  playerId: number;
  at: number;
  before: HistoryPlace;
  after: HistoryPlace;
}

/** One stay on the team's staff, or its club's. */
export interface StaffStint {
  playerId: number;
  role: TeamRole;
  from: number;
  to: number | null;
}

export interface PeopleHistoryInput {
  lineup: readonly LineupStint[];
  edits: readonly RoleEdit[];
  staff: readonly StaffStint[];
}

export type PeopleChange =
  /** The season's first lineup. */
  | { kind: 'lineup'; seasonId: number; players: ({ playerId: number } & HistoryPlace)[] }
  /** One in and one out at the same instant, as an approved move does. */
  | {
      kind: 'swap';
      seasonId: number;
      inId: number;
      outId: number;
      role: HistoryPlace['role'];
    }
  | { kind: 'join'; seasonId: number; playerId: number; role: HistoryPlace['role'] }
  | { kind: 'leave'; seasonId: number; playerId: number }
  | { kind: 'role'; seasonId: number; playerId: number; role: HistoryPlace['role'] }
  | { kind: 'captain'; seasonId: number; playerId: number }
  | { kind: 'staff_join' | 'staff_leave' | 'staff_role'; playerId: number; role: TeamRole };

export interface HistoryDay {
  /** `YYYY-MM-DD` in the league's time zone. */
  day: string;
  changes: PeopleChange[];
}

interface Stay<T> {
  playerId: number;
  from: number;
  to: number | null;
  fromDay: string;
  toDay: string | null;
  stint: T;
}

/** What each day changed, latest day first; only days that changed something. */
export function peopleHistory(input: PeopleHistoryInput, timeZone: string): HistoryDay[] {
  const dayOf = (at: number) => zonedDate(at, timeZone).date;
  const stayOf = <T extends { playerId: number; from: number; to: number | null }>(
    stint: T,
  ): Stay<T> => ({
    playerId: stint.playerId,
    from: stint.from,
    to: stint.to,
    fromDay: dayOf(stint.from),
    toDay: stint.to === null ? null : dayOf(stint.to),
    stint,
  });

  const lineup = input.lineup.map(stayOf);
  const editsOf = assignEdits(input.lineup, input.edits);
  const found = new Map<string, PeopleChange[]>();
  const add = (day: string, changes: PeopleChange[]) => {
    if (changes.length > 0) found.set(day, [...(found.get(day) ?? []), ...changes]);
  };

  for (const seasonId of new Set(input.lineup.map((stint) => stint.seasonId))) {
    const stays = lineup.filter((stay) => stay.stint.seasonId === seasonId);
    const edits = new Map(
      stays.map((stay) => [
        stay.stint,
        (editsOf.get(stay.stint) ?? []).map((one) => ({ ...one, day: dayOf(one.at) })),
      ]),
    );
    const days = daysOf(stays, [...edits.values()].flat());
    let before = new Map<number, { stay: Stay<LineupStint>; place: HistoryPlace }>();
    let started = false;
    for (const day of days) {
      const after = new Map(
        [...presentAt(stays, day)].map(([playerId, stay]) => {
          const place = placeOf(stay.stint, edits.get(stay.stint) ?? [], (one) => one.day <= day);
          return [playerId, { stay, place }];
        }),
      );
      if (started) add(day, lineupChanges(seasonId, before, after));
      else if (after.size > 0) {
        const players = [...after].map(([playerId, { place }]) => ({
          playerId,
          role: place.role,
          captain: place.captain,
        }));
        add(day, [{ kind: 'lineup', seasonId, players: players.sort(byPlace) }]);
        started = true;
      }
      before = after;
    }
  }

  const staff = input.staff.map(stayOf);
  let before = new Map<number, Stay<StaffStint>>();
  for (const day of daysOf(staff, [])) {
    const after = presentAt(staff, day);
    add(day, staffChanges(before, after));
    before = after;
  }

  return [...found]
    .map(([day, changes]) => ({ day, changes }))
    .sort((a, b) => (a.day < b.day ? 1 : -1));
}

export type LineupPlayer = { playerId: number } & HistoryPlace;

/**
 * One season's lineup as it was at an instant, its captain first, each with the role they had
 * then. `team`: the team's stays and role changes of every season, as a role change does not say
 * which season it was made in.
 */
export function lineupAt(
  team: Pick<PeopleHistoryInput, 'lineup' | 'edits'>,
  seasonId: number,
  at: number,
): LineupPlayer[] {
  const editsOf = assignEdits(team.lineup, team.edits);
  const present = new Map<number, LineupStint>();
  const stints = team.lineup.filter((stint) => stint.seasonId === seasonId);
  for (const stint of stints.sort((a, b) => a.from - b.from)) {
    if (stint.from <= at && (stint.to === null || stint.to > at)) {
      present.set(stint.playerId, stint);
    }
  }
  return [...present]
    .map(([playerId, stint]) => {
      const place = placeOf(stint, editsOf.get(stint) ?? [], (one) => one.at <= at);
      return { playerId, role: place.role, captain: place.captain };
    })
    .sort(byPlace);
}

/** Which of a past lineup's starters are in the team now, out of how many. */
export function startersLeft(
  lineup: readonly LineupPlayer[],
  present: ReadonlySet<number>,
): { left: number[]; of: number } {
  const starters = lineup.filter((one) => one.role === 'player').map((one) => one.playerId);
  return { left: starters.filter((playerId) => present.has(playerId)), of: starters.length };
}

/** One of a team's values edited, such as its name; `null` for none. */
export interface ValueEdit<K extends string> {
  key: K;
  at: number;
  before: string | null;
  after: string | null;
}

/** What each day changed in those values, told the same way: how it started and how it ended. */
export function valueHistory<K extends string>(
  edits: readonly ValueEdit<K>[],
  timeZone: string,
): { day: string; changes: Omit<ValueEdit<K>, 'at'>[] }[] {
  const days = new Map<string, Map<K, Omit<ValueEdit<K>, 'at'>>>();
  for (const { key, at, before, after } of [...edits].sort((a, b) => a.at - b.at)) {
    const day = zonedDate(at, timeZone).date;
    const values = days.get(day) ?? new Map<K, Omit<ValueEdit<K>, 'at'>>();
    const first = values.get(key);
    values.set(key, { key, before: first ? first.before : before, after });
    days.set(day, values);
  }
  return [...days]
    .map(([day, values]) => ({
      day,
      changes: [...values.values()].filter((value) => value.before !== value.after),
    }))
    .filter(({ changes }) => changes.length > 0)
    .sort((a, b) => (a.day < b.day ? 1 : -1));
}

/** Every day something starts, ends or changes, earliest first. */
function daysOf(
  stays: readonly Pick<Stay<unknown>, 'fromDay' | 'toDay'>[],
  edits: readonly { day: string }[],
): string[] {
  const days = stays.flatMap((stay) =>
    stay.toDay === null ? [stay.fromDay] : [stay.fromDay, stay.toDay],
  );
  return [...new Set([...days, ...edits.map((one) => one.day)])].sort();
}

/** Who is there as the day ends, each with their latest stay. */
function presentAt<T>(stays: readonly Stay<T>[], day: string): Map<number, Stay<T>> {
  const present = new Map<number, Stay<T>>();
  for (const stay of stays) {
    if (stay.fromDay > day || (stay.toDay !== null && stay.toDay <= day)) continue;
    const held = present.get(stay.playerId);
    if (!held || held.from <= stay.from) present.set(stay.playerId, stay);
  }
  return present;
}

/**
 * Each role change goes to the stay it was made in: the player's latest one begun by then. An
 * earlier season's lineup is never closed, so a stay still open may be an old one. A change made
 * before the first stay begins is for a player approved, who may play only later.
 */
function assignEdits(
  stints: readonly LineupStint[],
  edits: readonly RoleEdit[],
): Map<LineupStint, RoleEdit[]> {
  const assigned = new Map<LineupStint, RoleEdit[]>();
  for (const edit of [...edits].sort((a, b) => a.at - b.at)) {
    const theirs = stints
      .filter((stint) => stint.playerId === edit.playerId)
      .sort((a, b) => a.from - b.from);
    const stint = theirs.findLast((one) => one.from <= edit.at) ?? theirs[0];
    if (stint) assigned.set(stint, [...(assigned.get(stint) ?? []), edit]);
  }
  return assigned;
}

/** The place held in a stay after its changes made by then, `edits` earliest first. */
function placeOf<T extends RoleEdit>(
  stint: LineupStint,
  edits: readonly T[],
  madeByThen: (edit: T) => boolean,
): HistoryPlace {
  // The stay itself only holds the latest place: before any change, it is the first one's.
  return edits.findLast(madeByThen)?.after ?? edits[0]?.before ?? stint;
}

/** Starters first, the captain at their head. */
function byPlace(a: LineupPlayer, b: LineupPlayer): number {
  const order = (one: HistoryPlace) => (one.captain ? 0 : one.role === 'player' ? 1 : 2);
  return order(a) - order(b) || a.playerId - b.playerId;
}

type Lineup = ReadonlyMap<number, { stay: Stay<LineupStint>; place: HistoryPlace }>;

function lineupChanges(seasonId: number, before: Lineup, after: Lineup): PeopleChange[] {
  const left = [...before].filter(([playerId]) => !after.has(playerId));
  const moves: PeopleChange[] = [];
  const roles: PeopleChange[] = [];
  const captains: PeopleChange[] = [];
  for (const [playerId, { stay, place }] of after) {
    const was = before.get(playerId);
    if (!was) {
      const index = left.findIndex(([, gone]) => gone.stay.to === stay.from);
      const out = index < 0 ? undefined : left.splice(index, 1)[0];
      moves.push(
        out
          ? { kind: 'swap', seasonId, inId: playerId, outId: out[0], role: place.role }
          : { kind: 'join', seasonId, playerId, role: place.role },
      );
    } else if (was.place.role !== place.role) {
      roles.push({ kind: 'role', seasonId, playerId, role: place.role });
    }
    if (place.captain && !was?.place.captain) {
      captains.push({ kind: 'captain', seasonId, playerId });
    }
  }
  const leaves = left.map(([playerId]) => ({ kind: 'leave' as const, seasonId, playerId }));
  return [...moves, ...leaves, ...roles, ...captains];
}

function staffChanges(
  before: ReadonlyMap<number, Stay<StaffStint>>,
  after: ReadonlyMap<number, Stay<StaffStint>>,
): PeopleChange[] {
  const joined = [...after].flatMap(([playerId, { stint }]): PeopleChange[] => {
    const was = before.get(playerId)?.stint.role;
    if (was === stint.role) return [];
    return [{ kind: was ? 'staff_role' : 'staff_join', playerId, role: stint.role }];
  });
  const left = [...before]
    .filter(([playerId]) => !after.has(playerId))
    .map(([playerId, { stint }]) => ({
      kind: 'staff_leave' as const,
      playerId,
      role: stint.role,
    }));
  return [...joined, ...left];
}
