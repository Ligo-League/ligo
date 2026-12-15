import { valueHistory, zonedDate, type ValueEdit } from '@ligo/core';
import { schema, type Db } from '@ligo/db';
import { and, asc, eq, inArray } from 'drizzle-orm';
import { z } from 'zod';

// What changed about a team itself, for its public history (maintainer, 15 December 2026): its
// name, tag, logo, colours and page, its club's name, and its places in divisions. Read from the
// audit log, whose reasons and authors stay out. A description or a stream address is only said
// to have changed: the old one may have been removed for what it said.

const { auditLog, competition, division, request, season, slot, team } = schema;

type Reader = Pick<Db, 'select'>;

/** A place in a division: "Ligue 1", "LFR", "Saison 4". */
export interface PlaceName {
  division: string;
  competition: string;
  season: string;
}

export type TeamChange =
  | { kind: 'name' | 'tag' | 'club_name'; before: string; after: string }
  | { kind: 'logo' | 'colors' | 'description' | 'stream' }
  | { kind: 'place' | 'excluded' | 'reinstated'; place: PlaceName }
  /** The place went to, or came from, another team. */
  | { kind: 'place_given' | 'place_taken'; place: PlaceName; team: string };

export interface TeamChangeLine {
  day: string;
  /** The same for the same change each time the history is read. */
  key: string;
  change: TeamChange;
}

type ValueKind = 'name' | 'tag' | 'club_name' | 'logo' | 'colors' | 'description' | 'stream';

const identity = z.object({
  name: z.string(),
  tag: z.string(),
  colors: z.array(z.string()).nullable(),
});
const logo = z.object({ logoKey: z.string().nullable() });
const profile = z.object({
  description: z.string().nullable(),
  canStream: z.boolean(),
  streamUrl: z.string().nullable(),
});
const clubDetails = z.object({ name: z.string(), colors: z.array(z.string()) });
const holder = z.object({ teamId: z.number() });

/** An audited change, its two snapshots read with `shape`; those it cannot read are left out. */
function audited<T>(
  db: Reader,
  entity: 'team' | 'club',
  id: number,
  action: string,
  shape: z.ZodType<T>,
): { at: number; before: T; after: T }[] {
  return db
    .select({ at: auditLog.at, before: auditLog.beforeJson, after: auditLog.afterJson })
    .from(auditLog)
    .where(
      and(
        eq(auditLog.entity, entity),
        eq(auditLog.entityId, String(id)),
        eq(auditLog.action, action),
      ),
    )
    .orderBy(asc(auditLog.at), asc(auditLog.id))
    .all()
    .flatMap((row) => {
      const before = shape.safeParse(row.before);
      const after = shape.safeParse(row.after);
      return before.success && after.success
        ? [{ at: row.at, before: before.data, after: after.data }]
        : [];
    });
}

const colorsText = (colors: readonly string[] | null) =>
  colors === null ? null : colors.join(' ');

/** The edits of what the team shows; its club's logo and colours count while it has none. */
function valueEdits(db: Reader, teamId: number, clubId: number): ValueEdit<ValueKind>[] {
  const edits: ValueEdit<ValueKind>[] = [];
  const add = (key: ValueKind, at: number, before: string | null, after: string | null) => {
    if (before !== after) edits.push({ key, at, before, after });
  };
  const own = db
    .select({ logoKey: team.logoKey, colors: team.colorsJson })
    .from(team)
    .where(eq(team.id, teamId))
    .get();
  const identities = audited(db, 'team', teamId, 'team.identity', identity);
  for (const { at, before, after } of identities) {
    add('name', at, before.name, after.name);
    add('tag', at, before.tag, after.tag);
    add('colors', at, colorsText(before.colors), colorsText(after.colors));
  }
  const logos = audited(db, 'team', teamId, 'team.logo', logo);
  for (const { at, before, after } of logos) add('logo', at, before.logoKey, after.logoKey);
  for (const { at, before, after } of audited(db, 'team', teamId, 'team.profile', profile)) {
    add('description', at, before.description, after.description);
    // Its page shows the address only while it streams.
    const shown = (one: typeof before) => (one.canStream ? one.streamUrl : null);
    add('stream', at, shown(before), shown(after));
  }
  /** Whether the team had none of its own then: what its next edit changed, else what it has. */
  const clubsOwn = (at: number, kind: 'logo' | 'colors') =>
    kind === 'logo'
      ? (logos.find((edit) => edit.at > at)?.before ?? own)?.logoKey === null
      : (identities.find((edit) => edit.at > at)?.before ?? own)?.colors === null;
  for (const { at, before, after } of audited(db, 'club', clubId, 'club.details', clubDetails)) {
    add('club_name', at, before.name, after.name);
    if (clubsOwn(at, 'colors')) {
      add('colors', at, colorsText(before.colors), colorsText(after.colors));
    }
  }
  for (const { at, before, after } of audited(db, 'club', clubId, 'club.logo', logo)) {
    if (clubsOwn(at, 'logo')) add('logo', at, before.logoKey, after.logoKey);
  }
  return edits;
}

/** The team's places: when it got each, gave it up or lost it. */
function placeLines(db: Reader, teamId: number, timeZone: string): TeamChangeLine[] {
  const dayOf = (at: number) => zonedDate(at, timeZone).date;
  // Every place that changed hands, whole: who held it when tells whose exclusion it was.
  const handed = new Map<string, { at: number; from: number; to: number }[]>();
  const transfers = db
    .select()
    .from(auditLog)
    .where(
      and(
        eq(auditLog.entity, 'slot'),
        inArray(auditLog.action, ['slot.team_change', 'slot.takeover']),
      ),
    )
    .orderBy(asc(auditLog.at), asc(auditLog.id))
    .all();
  for (const row of transfers) {
    const before = holder.safeParse(row.beforeJson);
    const after = holder.safeParse(row.afterJson);
    if (!before.success || !after.success) continue;
    const change = { at: row.at, from: before.data.teamId, to: after.data.teamId };
    handed.set(row.entityId, [...(handed.get(row.entityId) ?? []), change]);
  }
  const held = [...handed]
    .filter(([, changes]) => changes.some((one) => one.from === teamId || one.to === teamId))
    .map(([id]) => Number(id));
  const columns = {
    id: slot.id,
    teamId: slot.teamId,
    division: division.name,
    seasonId: season.id,
    season: season.name,
    status: season.status,
    startsOn: season.startsOn,
    competition: competition.name,
  };
  const places = db
    .select(columns)
    .from(slot)
    .innerJoin(division, eq(slot.divisionId, division.id))
    .innerJoin(season, eq(division.seasonId, season.id))
    .innerJoin(competition, eq(season.competitionId, competition.id))
    .all()
    .filter((row) => row.teamId === teamId || held.includes(row.id));
  if (places.length === 0) return [];

  const names = new Map(
    db
      .select({ id: team.id, name: team.name })
      .from(team)
      .where(
        inArray(team.id, [
          ...new Set([...handed.values()].flat().flatMap((one) => [one.from, one.to])),
        ]),
      )
      .all()
      .map((row) => [row.id, row.name]),
  );
  const approvals = new Map(
    db
      .select({ seasonId: request.seasonId, at: request.decidedAt })
      .from(request)
      .where(
        and(
          eq(request.teamId, teamId),
          eq(request.kind, 'registration'),
          eq(request.status, 'approved'),
        ),
      )
      .all()
      .map((row) => [row.seasonId, row.at]),
  );
  const exclusions = db
    .select({ slotId: auditLog.entityId, action: auditLog.action, at: auditLog.at })
    .from(auditLog)
    .where(
      and(
        eq(auditLog.entity, 'slot'),
        inArray(
          auditLog.entityId,
          places.map((row) => String(row.id)),
        ),
        inArray(auditLog.action, ['slot.exclude', 'slot.exclude_auto', 'slot.reinstate']),
      ),
    )
    .orderBy(asc(auditLog.at), asc(auditLog.id))
    .all();

  return places.flatMap((row) => {
    const place = { division: row.division, competition: row.competition, season: row.season };
    const lines: TeamChangeLine[] = [];
    const add = (day: string, change: TeamChange) =>
      lines.push({ day, key: `${day}:${change.kind}:${String(row.id)}`, change });
    const changes = handed.get(String(row.id)) ?? [];
    if ((changes[0]?.from ?? row.teamId) === teamId) {
      // A team placed without registering on Ligo is dated by its season, once that has begun.
      const approvedAt = approvals.get(row.seasonId) ?? null;
      if (approvedAt !== null) add(dayOf(approvedAt), { kind: 'place', place });
      else if (row.status !== 'registration') add(row.startsOn, { kind: 'place', place });
    }
    for (const { at, from, to } of changes) {
      const other = names.get(from === teamId ? to : from) ?? '?';
      if (from === teamId) add(dayOf(at), { kind: 'place_given', place, team: other });
      else if (to === teamId) add(dayOf(at), { kind: 'place_taken', place, team: other });
    }
    const holderAt = (at: number) => changes.find((one) => one.at > at)?.from ?? row.teamId;
    const status = exclusions
      .filter((one) => one.slotId === String(row.id) && holderAt(one.at) === teamId)
      .map(({ action, at }) =>
        action === 'slot.reinstate'
          ? { key: 'status' as const, at, before: 'excluded', after: 'active' }
          : { key: 'status' as const, at, before: 'active', after: 'excluded' },
      );
    for (const { day, changes: net } of valueHistory(status, timeZone)) {
      for (const one of net) {
        add(day, { kind: one.after === 'excluded' ? 'excluded' : 'reinstated', place });
      }
    }
    return lines;
  });
}

/** Every change of the team itself, in no order. */
export function teamChanges(
  db: Reader,
  found: { teamId: number; clubId: number },
  timeZone: string,
): TeamChangeLine[] {
  const values = valueHistory(valueEdits(db, found.teamId, found.clubId), timeZone).flatMap(
    ({ day, changes }) =>
      changes.map(({ key, before, after }): TeamChangeLine => {
        const change: TeamChange =
          key === 'name' || key === 'tag' || key === 'club_name'
            ? { kind: key, before: before ?? '', after: after ?? '' }
            : { kind: key };
        return { day, key: `${day}:${key}`, change };
      }),
  );
  return [...placeLines(db, found.teamId, timeZone), ...values];
}
