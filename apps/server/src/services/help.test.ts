import { schema } from '@ligo/db';
import { describe, expect, it } from 'vitest';
import { leagueDatabase, requireReplays, TEST_GUILD, TEST_STAFF_ROLE } from '../testing.ts';
import { helpFacts, helpLeagues } from './help.ts';

const MEMBER = {
  guildId: TEST_GUILD,
  user: { id: '700000000000000001', displayName: 'Member' },
  memberRoleIds: [],
};
const STAFF = { ...MEMBER, memberRoleIds: [TEST_STAFF_ROLE] };

describe('helpFacts', () => {
  it('reads how the league validates results', () => {
    expect(helpFacts(leagueDatabase(), MEMBER)).toEqual({ staff: false, validation: 'opponent' });
  });

  it('knows staff from the stored staff role', () => {
    expect(helpFacts(leagueDatabase(), STAFF).staff).toBe(true);
  });

  it('has no rules on a server linked to no league, nor a staff member', () => {
    const none = { staff: false, validation: null };
    expect(helpFacts(leagueDatabase(), { ...STAFF, guildId: '999999999999999999' })).toEqual(none);
    expect(helpFacts(leagueDatabase(), { ...STAFF, guildId: null })).toEqual(none);
  });
});

describe('helpLeagues', () => {
  it('reads each league’s rules as its season under way plays them', () => {
    expect(helpLeagues(leagueDatabase())).toEqual([
      {
        name: 'LFR',
        title: 'r6',
        path: '/mlb-group/lfr',
        season: 'Saison 3',
        cup: false,
        inviteUrl: null,
        validation: 'opponent',
        starters: 5,
        subsMax: 2,
        managersMax: 3,
        coachesMax: 1,
        officialsApproved: 'staff',
        mercato: 'windows',
        timeZone: 'Europe/Paris',
        extensionWeeks: 1,
        autoSlot: { weekday: 7, time: '21:00' },
        pointsPerWin: 3,
        // The test league scores a forfeit 0-0 (`leagueDatabase`).
        forfeit: [0, 0],
        statsConsent: true,
        moss: false,
        replays: null,
        vetoTimerMinutes: 60,
      },
    ]);
  });

  it('says when replays are due, and leaves out a league whose seasons are all closed', () => {
    const db = leagueDatabase();
    requireReplays(db);
    expect(helpLeagues(db)[0]?.replays).toEqual({ deadlineHours: 24 });
    db.update(schema.season).set({ status: 'closed' }).run();
    expect(helpLeagues(db)).toEqual([]);
  });
});
