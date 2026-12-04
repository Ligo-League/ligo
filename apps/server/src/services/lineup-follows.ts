import { alignLineup, joinLineup, leaveLineup, lineupFollowsRoster } from '@ligo/core';
import { schema, type Db } from '@ligo/db';
import { and, eq, inArray, isNull, ne } from 'drizzle-orm';
import { lineupOf, seasonOf, type MoveSeason, type Tx } from './roster-move-data.ts';

// A league without mercato (`mercato.mode: 'none'`, maintainer, 4 December 2026): while a roster
// plays a season under way, its own list of players is that season's lineup. Joining the list by
// its invitation link brings a player in as a substitute; leaving it, or being removed, takes them
// out, the captain last. Starters and the captain change on the players' tab, as before.

const { auditLog, division, rosterEntry, rosterPlayer, season, slot } = schema;

type Reader = Pick<Db, 'select'>;

/** The season under way whose lineup follows the roster's list, if its league has no mercato. */
export function followedSeason(db: Reader, teamId: number): MoveSeason | null {
  const found = seasonOf(db, teamId);
  return found && lineupFollowsRoster(found.competition.rulesetJson.mercato) ? found : null;
}

/** Whether the player is in another roster's lineup of the season: one lineup a season. */
export function inOtherLineup(
  db: Reader,
  seasonId: number,
  teamId: number,
  playerId: number,
): boolean {
  return (
    db
      .select({ id: rosterEntry.id })
      .from(rosterEntry)
      .where(
        and(
          eq(rosterEntry.seasonId, seasonId),
          eq(rosterEntry.playerId, playerId),
          ne(rosterEntry.teamId, teamId),
          ne(rosterEntry.role, 'coach'),
          isNull(rosterEntry.validTo),
        ),
      )
      .get() !== undefined
  );
}

/** Whether a player joining the roster's list may enter its lineup now. */
export function mayEnterLineup(
  db: Reader,
  found: MoveSeason,
  teamId: number,
  playerId: number,
  now: number,
) {
  return joinLineup(lineupOf(db, found.season.id, teamId, now), playerId, {
    inOtherLineup: inOtherLineup(db, found.season.id, teamId, playerId),
  });
}

/** A player who joined the list enters the lineup, in the caller's transaction, audited. */
export function enterLineup(
  tx: Tx,
  found: MoveSeason,
  teamId: number,
  playerId: number,
  now: number,
): { ok: true } | { ok: false; error: 'in_other_lineup' } {
  const verdict = mayEnterLineup(tx, found, teamId, playerId, now);
  if (!verdict.ok) return verdict;
  if (verdict.place === null) return { ok: true };
  const { place } = verdict;
  tx.insert(rosterEntry)
    .values({ seasonId: found.season.id, teamId, ...place, validFrom: now })
    .run();
  tx.insert(auditLog)
    .values({
      actorPlayerId: playerId,
      actorKind: 'user',
      action: 'lineup.join',
      entity: 'team',
      entityId: String(teamId),
      afterJson: { seasonId: found.season.id, playerId, role: place.role },
      at: now,
    })
    .run();
  return { ok: true };
}

/** Whether a player may leave the list now: the captain stays until the team names another. */
export function mayExitLineup(
  db: Reader,
  found: MoveSeason,
  teamId: number,
  playerId: number,
  now: number,
) {
  return leaveLineup(lineupOf(db, found.season.id, teamId, now), playerId);
}

/**
 * A player leaving the list, or removed from it, leaves the lineup, in the caller's transaction;
 * the captain stays until the team names another.
 */
export function exitLineup(
  tx: Tx,
  found: MoveSeason,
  by: number,
  teamId: number,
  playerId: number,
  now: number,
): { ok: true } | { ok: false; error: 'captain_leaving' } {
  const lineup = lineupOf(tx, found.season.id, teamId, now);
  const verdict = leaveLineup(lineup, playerId);
  if (!verdict.ok) return verdict;
  if (!verdict.leaves) return { ok: true };
  const place = lineup.find((entry) => entry.playerId === playerId);
  tx.update(rosterEntry)
    .set({ validTo: now })
    .where(
      and(
        eq(rosterEntry.seasonId, found.season.id),
        eq(rosterEntry.teamId, teamId),
        eq(rosterEntry.playerId, playerId),
        isNull(rosterEntry.validTo),
      ),
    )
    .run();
  tx.insert(auditLog)
    .values({
      actorPlayerId: by,
      actorKind: 'user',
      action: 'lineup.leave',
      entity: 'team',
      entityId: String(teamId),
      beforeJson: { seasonId: found.season.id, playerId, role: place?.role ?? null },
      at: now,
    })
    .run();
  return { ok: true };
}

/**
 * When a league turns its mercato off: in each season under way, every roster's list and lineup
 * are lined up, so that nobody loses their place. A listed player in another roster's lineup
 * stays there. One audit row per roster changed.
 */
export function alignCompetition(tx: Tx, competitionId: number, by: number, now: number): void {
  const rosters = tx
    .select({ seasonId: season.id, teamId: slot.teamId })
    .from(slot)
    .innerJoin(division, eq(slot.divisionId, division.id))
    .innerJoin(season, eq(division.seasonId, season.id))
    .where(and(eq(season.competitionId, competitionId), inArray(season.status, ['active', 'cup'])))
    .all();
  for (const { seasonId, teamId } of rosters) {
    const listed = tx
      .select({ playerId: rosterPlayer.playerId })
      .from(rosterPlayer)
      .where(and(eq(rosterPlayer.teamId, teamId), isNull(rosterPlayer.leftAt)))
      .all()
      .map((row) => row.playerId);
    const { toLineup, toRoster } = alignLineup(listed, lineupOf(tx, seasonId, teamId, now));
    const entering = toLineup.filter((id) => !inOtherLineup(tx, seasonId, teamId, id));
    if (entering.length === 0 && toRoster.length === 0) continue;
    for (const playerId of entering) {
      tx.insert(rosterEntry)
        .values({ seasonId, teamId, playerId, role: 'sub', captain: false, validFrom: now })
        .run();
    }
    for (const playerId of toRoster) {
      tx.insert(rosterPlayer).values({ teamId, playerId, joinedAt: now }).run();
    }
    tx.insert(auditLog)
      .values({
        actorPlayerId: by,
        actorKind: 'user',
        action: 'lineup.align',
        entity: 'team',
        entityId: String(teamId),
        afterJson: { seasonId, toLineup: entering, toRoster },
        at: now,
      })
      .run();
  }
}
