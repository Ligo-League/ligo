import {
  peopleHistory,
  zonedDate,
  type HistoryPlace,
  type LineupStint,
  type PeopleChange,
  type RoleEdit,
  type TeamRole,
} from '@ligo/core';
import { schema, type Db } from '@ligo/db';
import { and, asc, eq, inArray, isNotNull, ne } from 'drizzle-orm';
import { z } from 'zod';
import { teamChanges, type TeamChange } from './team-changes.ts';

// A team's public history (maintainer, 15 December 2026): every change of its people, from its
// season lineups and its staff's stays, so it is complete in a league without mercato too, and
// every change of the team itself (team-changes.ts). Who made a change, and why, stays out of
// it: a reason can accuse a player.

const { auditLog, clubStaff, player, rosterEntry, season, team, teamStaff } = schema;

type Reader = Pick<Db, 'select'>;
type Role = HistoryPlace['role'];

/** A player the history names; `slug` leads to their page. */
export interface HistoryPerson {
  name: string;
  slug: string;
}

export type HistoryChange =
  | TeamChange
  | { kind: 'lineup'; season: string; players: (HistoryPerson & HistoryPlace)[] }
  /** `from`: the team they left in the same season, if any. */
  | { kind: 'join'; person: HistoryPerson; role: Role; from: string | null }
  | { kind: 'swap'; person: HistoryPerson; out: HistoryPerson; from: string | null }
  | { kind: 'leave' | 'captain'; person: HistoryPerson }
  | { kind: 'role'; person: HistoryPerson; role: Role }
  | {
      kind: 'staff_join' | 'staff_leave' | 'staff_role';
      person: HistoryPerson;
      role: TeamRole;
    };

export interface HistoryLine {
  /** `YYYY-MM-DD` in the league's time zone. */
  day: string;
  /** Which line it is, the same each time the history is read. */
  key: string;
  change: HistoryChange;
  /** Taken off the public history by staff, who alone are given the line. */
  hidden: boolean;
}

type ShownLine = Omit<HistoryLine, 'hidden'>;

const place = z.object({
  playerId: z.number(),
  role: z.enum(['player', 'sub']),
  captain: z.boolean(),
});

/** The role changes of a team's lineups: kept only in the audit log, as each is done in place. */
export function roleEdits(db: Reader, teamId: number): RoleEdit[] {
  return db
    .select({ at: auditLog.at, before: auditLog.beforeJson, after: auditLog.afterJson })
    .from(auditLog)
    .where(
      and(
        eq(auditLog.entity, 'team'),
        eq(auditLog.entityId, String(teamId)),
        eq(auditLog.action, 'lineup.role'),
      ),
    )
    .orderBy(asc(auditLog.at), asc(auditLog.id))
    .all()
    .flatMap((row) => {
      const before = place.safeParse(row.before);
      const after = place.safeParse(row.after);
      if (!before.success || !after.success) return [];
      return [
        { playerId: after.data.playerId, at: row.at, before: before.data, after: after.data },
      ];
    });
}

/** Every stay in the team's season lineups, the earliest first; a coach is staff, not in it. */
export function lineupStays(db: Reader, teamId: number): { season: string; stint: LineupStint }[] {
  return db
    .select({ entry: rosterEntry, season: season.name })
    .from(rosterEntry)
    .innerJoin(season, eq(rosterEntry.seasonId, season.id))
    .where(eq(rosterEntry.teamId, teamId))
    .orderBy(asc(rosterEntry.validFrom), asc(rosterEntry.id))
    .all()
    .flatMap(({ entry, season: name }) => {
      const { seasonId, playerId, role, captain, validFrom: from, validTo: to } = entry;
      if (role === 'coach') return [];
      return [{ season: name, stint: { seasonId, playerId, role, captain, from, to } }];
    });
}

/** The stays on the team's staff and on its club's, whose owner and managers act for it. */
function staffStays(db: Reader, teamId: number, clubId: number) {
  const club = db
    .select()
    .from(clubStaff)
    .where(eq(clubStaff.clubId, clubId))
    .all()
    .map((row) => ({
      playerId: row.playerId,
      role: row.role === 'owner' ? ('owner' as const) : ('club_manager' as const),
      from: row.since,
      to: row.until,
    }));
  const own = db
    .select()
    .from(teamStaff)
    .where(eq(teamStaff.teamId, teamId))
    .all()
    // 'owner' rows are from before clubs: the owner is the club's now.
    .flatMap((row) =>
      row.role === 'owner'
        ? []
        : [{ playerId: row.playerId, role: row.role, from: row.since, to: row.until }],
    );
  return [...club, ...own];
}

/** Every change of the team's people, latest first. */
function peopleLines(
  db: Reader,
  found: { teamId: number; clubId: number },
  timeZone: string,
): ShownLine[] {
  const entries = lineupStays(db, found.teamId);
  const seasons = new Map(entries.map((row) => [row.stint.seasonId, row.season]));
  const staff = staffStays(db, found.teamId, found.clubId);
  const days = peopleHistory(
    {
      lineup: entries.map((row) => row.stint),
      edits: roleEdits(db, found.teamId),
      staff,
    },
    timeZone,
  );

  const ids = [
    ...new Set([...entries.map((row) => row.stint.playerId), ...staff.map((s) => s.playerId)]),
  ];
  if (ids.length === 0) return [];
  const people = new Map(
    db
      .select({ id: player.id, name: player.displayName, slug: player.slug })
      .from(player)
      .where(inArray(player.id, ids))
      .all()
      .map(({ id, ...person }) => [id, person]),
  );
  const personOf = (id: number): HistoryPerson => {
    const person = people.get(id);
    // Every stay references a player, and players are never deleted.
    if (!person) throw new Error(`Player ${String(id)} not found`);
    return person;
  };
  const elsewhere = db
    .select({
      seasonId: rosterEntry.seasonId,
      playerId: rosterEntry.playerId,
      to: rosterEntry.validTo,
      team: team.name,
    })
    .from(rosterEntry)
    .innerJoin(team, eq(rosterEntry.teamId, team.id))
    .where(
      and(
        ne(rosterEntry.teamId, found.teamId),
        ne(rosterEntry.role, 'coach'),
        isNotNull(rosterEntry.validTo),
        inArray(rosterEntry.playerId, ids),
      ),
    )
    .orderBy(asc(rosterEntry.validTo))
    .all();
  /** The team a newcomer last left that season, before they joined this one. */
  const cameFrom = (seasonId: number, playerId: number, day: string): string | null => {
    const joined = entries.findLast(
      ({ stint }) =>
        stint.seasonId === seasonId &&
        stint.playerId === playerId &&
        zonedDate(stint.from, timeZone).date === day,
    )?.stint.from;
    if (joined === undefined) return null;
    const last = elsewhere.findLast(
      (row) => row.seasonId === seasonId && row.playerId === playerId && (row.to ?? 0) <= joined,
    );
    return last?.team ?? null;
  };

  const shown = (day: string, change: PeopleChange): HistoryChange => {
    switch (change.kind) {
      case 'lineup':
        return {
          kind: 'lineup',
          season: seasons.get(change.seasonId) ?? '',
          players: change.players.map(({ playerId, role, captain }) => ({
            ...personOf(playerId),
            role,
            captain,
          })),
        };
      case 'join':
        return {
          kind: 'join',
          person: personOf(change.playerId),
          role: change.role,
          from: cameFrom(change.seasonId, change.playerId, day),
        };
      case 'swap':
        return {
          kind: 'swap',
          person: personOf(change.inId),
          out: personOf(change.outId),
          from: cameFrom(change.seasonId, change.inId, day),
        };
      case 'leave':
      case 'captain':
        return { kind: change.kind, person: personOf(change.playerId) };
      case 'role':
        return { kind: 'role', person: personOf(change.playerId), role: change.role };
      default:
        return { kind: change.kind, person: personOf(change.playerId), role: change.role };
    }
  };
  return days.flatMap(({ day, changes }) =>
    changes.map((change) => ({ day, key: keyOf(day, change), change: shown(day, change) })),
  );
}

/** A day never tells two changes of one kind about the same people. */
function keyOf(day: string, change: PeopleChange): string {
  const about =
    change.kind === 'lineup'
      ? [change.seasonId]
      : change.kind === 'swap'
        ? [change.seasonId, change.inId, change.outId]
        : 'seasonId' in change
          ? [change.seasonId, change.playerId]
          : [change.playerId];
  return [day, change.kind, ...about].join(':');
}

/**
 * Every change of the team, latest day first: of the team itself, then of its people. Without
 * the lines staff have hidden, unless `withHidden`: for staff only.
 */
export function teamHistory(
  db: Reader,
  found: { teamId: number; clubId: number },
  timeZone: string,
  withHidden = false,
): HistoryLine[] {
  const { teamHistoryHidden } = schema;
  const hidden = new Set(
    db
      .select({ key: teamHistoryHidden.lineKey })
      .from(teamHistoryHidden)
      .where(eq(teamHistoryHidden.teamId, found.teamId))
      .all()
      .map((row) => row.key),
  );
  return (
    [...teamChanges(db, found, timeZone), ...peopleLines(db, found, timeZone)]
      .map((line) => ({ ...line, hidden: hidden.has(line.key) }))
      .filter((line) => withHidden || !line.hidden)
      // A stable sort: the lines of one day stay in the order above.
      .sort((a, b) => (a.day === b.day ? 0 : a.day < b.day ? 1 : -1))
  );
}

/**
 * League staff take a line off the team's public history, such as an offensive old name, or put
 * it back. Nothing else changes: the audit log keeps both what happened and who hid it.
 */
export function setLineHidden(
  db: Db,
  by: { playerId: number; staff: boolean },
  found: { teamId: number; clubId: number },
  request: { key: string; hidden: boolean; timeZone: string },
  now: number,
): { ok: true } | { ok: false; error: 'not_allowed' | 'not_found' } {
  if (!by.staff) return { ok: false, error: 'not_allowed' };
  const { teamHistoryHidden } = schema;
  return db.transaction((tx) => {
    const line = teamHistory(tx, found, request.timeZone, true).find(
      (one) => one.key === request.key,
    );
    if (!line) return { ok: false as const, error: 'not_found' as const };
    // Sent twice, or by two of the staff: done already.
    if (line.hidden === request.hidden) return { ok: true as const };
    if (request.hidden) {
      tx.insert(teamHistoryHidden).values({ teamId: found.teamId, lineKey: line.key }).run();
    } else {
      tx.delete(teamHistoryHidden)
        .where(
          and(eq(teamHistoryHidden.teamId, found.teamId), eq(teamHistoryHidden.lineKey, line.key)),
        )
        .run();
    }
    tx.insert(auditLog)
      .values({
        actorPlayerId: by.playerId,
        actorKind: 'user',
        action: request.hidden ? 'team.history_hide' : 'team.history_show',
        entity: 'team',
        entityId: String(found.teamId),
        beforeJson: { hidden: line.hidden },
        afterJson: { hidden: request.hidden, line: line.key },
        at: now,
      })
      .run();
    return { ok: true as const };
  });
}
