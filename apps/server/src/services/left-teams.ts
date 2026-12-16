import type { ForfeitSide } from '@ligo/core';
import { schema, type Db, type LeagueMatch } from '@ligo/db';
import { and, inArray } from 'drizzle-orm';

// Teams that left the season: excluded by staff or the forfeit rule, or withdrawn (design doc
// section 5). Both play no more, and the 50% rule decides their league matches. A cup match is
// not concerned: it has no division.

const { slot } = schema;

export const LEFT_STATUSES = ['excluded', 'withdrawn'] as const;

/** Which sides of a league match left its division: one, both, or null when none did. */
export function leftSideReader(
  db: Pick<Db, 'select'>,
  matches: readonly LeagueMatch[],
): (found: LeagueMatch) => ForfeitSide | null {
  const divisionIds = [...new Set(matches.flatMap((found) => found.division?.id ?? []))];
  const left = new Set(
    divisionIds.length === 0
      ? []
      : db
          .select({ divisionId: slot.divisionId, teamId: slot.teamId })
          .from(slot)
          .where(
            and(inArray(slot.divisionId, divisionIds), inArray(slot.status, [...LEFT_STATUSES])),
          )
          .all()
          .map((row) => `${String(row.divisionId)}:${String(row.teamId)}`),
  );
  return (found) => {
    if (!found.division) return null;
    const place = `${String(found.division.id)}:`;
    const a = left.has(`${place}${String(found.a.teamId)}`);
    const b = left.has(`${place}${String(found.b.teamId)}`);
    return a && b ? 'both' : a ? 'a' : b ? 'b' : null;
  };
}

/** True when a team of the match left its division: nothing more is played. */
export const hasExcludedTeam = (db: Pick<Db, 'select'>, found: LeagueMatch): boolean =>
  leftSideReader(db, [found])(found) !== null;
