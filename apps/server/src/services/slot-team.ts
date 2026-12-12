import { canChangeSlotTeam } from '@ligo/core';
import { schema, type Db } from '@ligo/db';
import { and, asc, eq, inArray, isNull, ne } from 'drizzle-orm';
import { openSeason } from './admin-seasons.ts';
import type { OrgUser } from './orgs.ts';

// A place's team changed during the season (`ruleset.slot_team_change`; maintainer, 2 December
// 2026): the place's holder moved to another team, which takes the place for the matches to come,
// such as RCK Esport's place going to AR3SS ESPORT for the cup. The matches already played keep
// the team that played them (`match_slot.team_id`). Staff make the change, with a reason: Ligo
// does not know places' holders yet (rules 2.1 bis).

const { auditLog, division, match, matchSlot, slot, stageEntry, team } = schema;

type Key = { orgSlug: string; compSlug: string; staffIds: readonly number[]; seasonId: number };

const REASON_MAX = 500;

export type SlotTeamError =
  | 'not_found'
  | 'not_allowed'
  /** The league's setting does not allow it at this point of the season. */
  | 'not_now'
  | 'unknown_team'
  | 'same_team'
  /** The team already holds a place in the season. */
  | 'team_has_place'
  | 'reason_required';

export type SlotTeamReply =
  { ok: true; slotId: number; teamId: number; kept: number } | { ok: false; error: SlotTeamError };

/**
 * The organisation's owner or the competition's staff give a place of the season to another team
 * of the organisation, when the league's setting allows it now. Every match of the place already
 * played, reported or annulled keeps the team that played it; the matches still to play, cup ones
 * included, are the new team's. Audited in the same transaction.
 */
export function changeSlotTeam(
  db: Db,
  user: OrgUser,
  key: Key,
  request: { slotId: number; teamId: number; reason: string },
  now: number,
): SlotTeamReply {
  const access = openSeason(db, user, key);
  if (!access.ok) return access;
  const { orgRow, row: competitionRow, seasonRow } = access;
  const reason = request.reason.trim().slice(0, REASON_MAX);

  return db.transaction((tx): SlotTeamReply => {
    const place = tx
      .select({ slot })
      .from(slot)
      .innerJoin(division, eq(slot.divisionId, division.id))
      .where(and(eq(slot.id, request.slotId), eq(division.seasonId, seasonRow.id)))
      .get()?.slot;
    if (!place) return { ok: false, error: 'not_found' };
    if (!canChangeSlotTeam(competitionRow.rulesetJson.slot_team_change, seasonRow.status)) {
      return { ok: false, error: 'not_now' };
    }
    const next = tx
      .select()
      .from(team)
      .where(and(eq(team.id, request.teamId), eq(team.orgId, orgRow.id)))
      .get();
    if (next?.title !== competitionRow.title) return { ok: false, error: 'unknown_team' };
    if (next.id === place.teamId) return { ok: false, error: 'same_team' };
    const held = tx
      .select({ id: slot.id })
      .from(slot)
      .innerJoin(division, eq(slot.divisionId, division.id))
      .where(and(eq(slot.teamId, next.id), eq(division.seasonId, seasonRow.id)))
      .get();
    if (held) return { ok: false, error: 'team_has_place' };
    if (reason === '') return { ok: false, error: 'reason_required' };

    // The sides of the place's matches that are no longer to play, which keep their team.
    const entries = tx
      .select({ id: stageEntry.id })
      .from(stageEntry)
      .where(eq(stageEntry.slotId, place.id))
      .all()
      .map((row) => row.id);
    const sides =
      entries.length === 0
        ? []
        : tx
            .select({ matchId: matchSlot.matchId, side: matchSlot.side })
            .from(matchSlot)
            .innerJoin(match, eq(matchSlot.matchId, match.id))
            .where(
              and(
                eq(matchSlot.sourceKind, 'entry'),
                inArray(matchSlot.sourceRef, entries),
                isNull(matchSlot.teamId),
                ne(match.status, 'scheduled'),
              ),
            )
            .all();
    for (const side of sides) {
      tx.update(matchSlot)
        .set({ teamId: place.teamId })
        .where(and(eq(matchSlot.matchId, side.matchId), eq(matchSlot.side, side.side)))
        .run();
    }
    tx.update(slot).set({ teamId: next.id }).where(eq(slot.id, place.id)).run();
    tx.insert(auditLog)
      .values({
        actorPlayerId: user.playerId,
        actorKind: 'user',
        action: 'slot.team_change',
        entity: 'slot',
        entityId: String(place.id),
        beforeJson: { teamId: place.teamId },
        afterJson: { teamId: next.id, reason, kept: sides.length },
        at: now,
      })
      .run();
    return { ok: true, slotId: place.id, teamId: next.id, kept: sides.length };
  });
}

export interface PlaceView {
  slotId: number;
  team: { id: number; name: string; tag: string };
  excluded: boolean;
  /** Withdrawn or excluded: another team may take the place over before mid-season (M-68). */
  free: boolean;
}

export type PlacesAdminView =
  | {
      ok: true;
      org: { name: string; slug: string };
      competition: { name: string; slug: string };
      season: { id: number; name: string; status: string };
      setting: string;
      /** The setting allows a change at this point of the season. */
      allowedNow: boolean;
      divisions: { id: number; name: string; places: PlaceView[] }[];
      /** The organisation's teams of the competition's game with no place in the season. */
      teams: { id: number; name: string; tag: string }[];
    }
  | { ok: false; error: 'not_found' | 'not_allowed' };

/** The season's places page in the admin panel. */
export function placesAdmin(db: Pick<Db, 'select'>, user: OrgUser, key: Key): PlacesAdminView {
  const access = openSeason(db, user, key);
  if (!access.ok) return access;
  const { orgRow, row: competitionRow, seasonRow } = access;
  const divisions = db
    .select()
    .from(division)
    .where(eq(division.seasonId, seasonRow.id))
    .orderBy(asc(division.level), asc(division.name))
    .all();
  const placed = new Set<number>();
  const views = divisions.map((row) => {
    const places = db
      .select({ slotId: slot.id, status: slot.status, id: team.id, name: team.name, tag: team.tag })
      .from(slot)
      .innerJoin(team, eq(slot.teamId, team.id))
      .where(eq(slot.divisionId, row.id))
      .orderBy(asc(team.name))
      .all();
    for (const place of places) placed.add(place.id);
    return {
      id: row.id,
      name: row.name,
      places: places.map((place) => ({
        slotId: place.slotId,
        team: { id: place.id, name: place.name, tag: place.tag },
        excluded: place.status === 'excluded',
        free: place.status === 'excluded' || place.status === 'withdrawn',
      })),
    };
  });
  const teams = db
    .select({ id: team.id, name: team.name, tag: team.tag, title: team.title })
    .from(team)
    .where(eq(team.orgId, orgRow.id))
    .orderBy(asc(team.name))
    .all()
    .filter((row) => row.title === competitionRow.title && !placed.has(row.id))
    .map(({ id, name, tag }) => ({ id, name, tag }));
  const setting = competitionRow.rulesetJson.slot_team_change;
  return {
    ok: true,
    org: { name: orgRow.name, slug: orgRow.slug },
    competition: { name: competitionRow.name, slug: competitionRow.slug },
    season: { id: seasonRow.id, name: seasonRow.name, status: seasonRow.status },
    setting,
    allowedNow: canChangeSlotTeam(setting, seasonRow.status),
    divisions: views,
    teams,
  };
}
