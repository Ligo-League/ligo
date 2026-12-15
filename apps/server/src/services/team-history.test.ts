import { rulesetSchema } from '@ligo/core';
import { schema, type Db } from '@ligo/db';
import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { leagueDatabase, mercatoLineups, TEST_GUILD, TEST_STAFF_ROLE } from '../testing.ts';
import type { Actor } from './permissions.ts';
import { changeRole } from './roster-moves.ts';
import { removeFromRoster } from './rosters.ts';
import { teamHistoryPage, teamPage } from './site.ts';
import type { HistoryChange } from './team-history.ts';
import { addTeamMember, removeTeamMember, setTeamOwner } from './team-staff.ts';

// A team's public history (maintainer, 15 December 2026), from what Ligo already stores. Alpha
// (team 1) has P1 to P5 starting, P1 captain, and P6 a substitute, as `mercatoLineups` sets them.
// Its league has no mercato: no move is ever filed, so the lineup itself tells the changes.

const DAY = 86_400_000;
const NOW = 1_800_000_000_000;
const OWNER = { id: '700000000000000001', displayName: 'Owner' };
const COACH = { id: '700000000000000002', displayName: 'Coach' };
const STAFF: Actor = {
  guildId: TEST_GUILD,
  user: { id: '222222222222222222', displayName: 'Léa Staff' },
  memberRoleIds: [TEST_STAFF_ROLE],
};

function league() {
  const db = leagueDatabase();
  const ids = mercatoLineups(db);
  const row = db.select().from(schema.competition).get();
  if (!row) throw new Error('No competition in the test league');
  const ruleset = rulesetSchema.parse(row.rulesetJson);
  db.update(schema.competition)
    .set({ rulesetJson: { ...ruleset, mercato: { ...ruleset.mercato, mode: 'none' } } })
    .run();
  setTeamOwner(db, STAFF, { teamId: 1, member: OWNER }, 1);
  const owner =
    db.select().from(schema.player).where(eq(schema.player.discordUserId, OWNER.id)).get()?.id ?? 0;
  return { db, owner, p: (n: number) => ids[n - 1] ?? 0 };
}

/** Each change in short: "leave P6". */
function told(change: HistoryChange): string {
  if (change.kind === 'lineup') {
    const players = change.players.map((one) => `${one.name}${one.captain ? '*' : ''}`);
    return `lineup ${change.season} ${players.join(' ')}`;
  }
  // The team itself: team-changes.test.ts.
  if (!('person' in change)) return change.kind;
  const role = 'role' in change ? ` ${change.role}` : '';
  return `${change.kind} ${change.person.name}${role}`;
}
const lines = (db: Db) => {
  const page = teamHistoryPage(db, 'alpha-esport');
  if (!page.ok) throw new Error(page.error);
  return page.lines.map((line) => told(line.change));
};

describe('teamHistoryPage', () => {
  it('tells every change of a league without mercato, latest first', () => {
    const { db, owner, p } = league();
    // Its place dates from the season's start, long after the lineup in this test.
    const first = ['place', 'lineup Saison 3 P1* P2 P3 P4 P5 P6', 'staff_join Owner owner'];
    expect(lines(db)).toEqual(first);
    expect(removeFromRoster(db, { playerId: owner }, 1, p(6), NOW)).toMatchObject({ ok: true });
    expect(changeRole(db, STAFF, 1, { captainId: p(2) }, NOW + DAY)).toEqual({ ok: true });
    addTeamMember(db, STAFF, { teamId: 1, member: COACH, role: 'coach' }, NOW + 2 * DAY);
    removeTeamMember(db, STAFF, { teamId: 1, member: COACH }, NOW + 3 * DAY);
    expect(lines(db)).toEqual([
      'staff_leave Coach coach',
      'staff_join Coach coach',
      'captain P2',
      'leave P6',
      // The first captain, though P2 is the one now.
      ...first,
    ]);
  });

  it('keeps each team’s history its own', () => {
    const { db } = league();
    const bravo = teamHistoryPage(db, 'bravo');
    expect(bravo.ok && bravo.lines.map((line) => told(line.change))).toEqual([
      'place',
      'lineup Saison 3 P9*',
    ]);
  });

  it('shows the latest 10 on the team’s page, and all of them on their own', () => {
    const { db, p } = league();
    for (let n = 1; n <= 12; n += 1) {
      changeRole(db, STAFF, 1, { captainId: p((n % 2) + 1) }, NOW + n * DAY);
    }
    const page = teamPage(db, 'alpha-esport');
    expect(page.ok && page.history).toHaveLength(10);
    expect(page.ok && page.history[0] && told(page.history[0].change)).toBe('captain P1');
    expect(lines(db).length).toBeGreaterThan(10);
  });

  it('leaves out a role change it cannot read rather than failing the page', () => {
    const { db } = league();
    const before = lines(db);
    db.insert(schema.auditLog)
      .values({
        actorKind: 'system',
        action: 'lineup.role',
        entity: 'team',
        entityId: '1',
        beforeJson: null,
        afterJson: { odd: true },
        at: NOW,
      })
      .run();
    expect(lines(db)).toEqual(before);
  });
});
