import { schema } from '@ligo/db';
import { and, eq, isNull } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { leagueDatabase, TEST_GUILD, TEST_STAFF_ROLE } from '../testing.ts';
import { addSeasonPlayer } from './handover.ts';
import { setTeamOwner } from './team-staff.ts';

// Season 3's handover, temporary (maintainer, 1 December 2026): staff give each team and its club
// to its real owner from Discord, and the owner adds the players to the team's Season 3 roster
// with one command, without the invitation link or the mercato. Removed for Season 4, when teams
// make their own rosters on the website.

const { auditLog, rosterEntry, rosterPlayer } = schema;
const STAFF = {
  guildId: TEST_GUILD,
  user: { id: '222222222222222222', displayName: 'Léa Staff' },
  memberRoleIds: [TEST_STAFF_ROLE],
};
const OWNER = { id: '700000000000000001', displayName: 'Ana' };
const asOwner = { guildId: TEST_GUILD, user: OWNER, memberRoleIds: [] };
const player = (n: number) => ({
  id: `71000000000000000${String(n)}`,
  displayName: `P${String(n)}`,
});

/** The test league, with Ana as Alpha Esport's owner (team 1). */
function league() {
  const db = leagueDatabase();
  const handed = setTeamOwner(db, STAFF, { teamId: 1, member: OWNER }, 1000);
  if (!handed.ok) throw new Error(handed.error);
  const entries = (teamId: number) =>
    db
      .select()
      .from(rosterEntry)
      .where(and(eq(rosterEntry.teamId, teamId), isNull(rosterEntry.validTo)))
      .all();
  return { db, entries };
}

describe('addSeasonPlayer', () => {
  it("lets the team's owner add a player to its roster of the season, audited", () => {
    const { db, entries } = league();
    const before = entries(1).length;
    const reply = addSeasonPlayer(db, asOwner, { teamId: 1, member: player(1), role: 'sub' }, 2000);
    expect(reply).toMatchObject({ ok: true, team: { teamId: 1 } });
    const added = entries(1).at(-1);
    expect(entries(1)).toHaveLength(before + 1);
    expect(added).toMatchObject({ role: 'sub', captain: false, validFrom: 2000 });
    // On the team's own list of players too.
    expect(
      db
        .select()
        .from(rosterPlayer)
        .where(eq(rosterPlayer.playerId, added?.playerId ?? 0))
        .get(),
    ).toMatchObject({ teamId: 1, leftAt: null });
    expect(db.select().from(auditLog).all().at(-1)).toMatchObject({
      action: 'roster.add_direct',
      entity: 'team',
      entityId: '1',
    });
  });

  it('lets league staff add a player to any team', () => {
    const { db } = league();
    expect(
      addSeasonPlayer(db, STAFF, { teamId: 2, member: player(2), role: 'player' }, 2000),
    ).toMatchObject({ ok: true });
  });

  it("refuses who is neither the team's official nor staff", () => {
    const { db } = league();
    expect(
      addSeasonPlayer(db, asOwner, { teamId: 2, member: player(1), role: 'player' }, 2000),
    ).toEqual({ ok: false, error: 'not_allowed' });
  });

  it('refuses a player already on this roster or on another team of the season', () => {
    const { db } = league();
    addSeasonPlayer(db, asOwner, { teamId: 1, member: player(1), role: 'player' }, 2000);
    expect(
      addSeasonPlayer(db, asOwner, { teamId: 1, member: player(1), role: 'sub' }, 3000),
    ).toEqual({ ok: false, error: 'already_on_roster' });
    expect(
      addSeasonPlayer(db, STAFF, { teamId: 2, member: player(1), role: 'player' }, 3000),
    ).toEqual({ ok: false, error: 'on_other_team' });
  });

  it("refuses a roster already full (the league's starters and substitutes)", () => {
    const { db, entries } = league();
    let n = 1;
    while (entries(1).length < 7) {
      addSeasonPlayer(db, asOwner, { teamId: 1, member: player(n), role: 'sub' }, 2000);
      n += 1;
    }
    expect(
      addSeasonPlayer(db, asOwner, { teamId: 1, member: player(n), role: 'sub' }, 2000),
    ).toEqual({ ok: false, error: 'roster_full', max: 7 });
  });
});
