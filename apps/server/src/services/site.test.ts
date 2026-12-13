import { schema } from '@ligo/db';
import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import {
  cupMatchDatabase,
  leagueDatabase,
  LFR_KEY,
  TEST_GUILD,
  TEST_STAFF_ROLE,
} from '../testing.ts';
import { listLeagues, matchPage, seasonPage, teamPage } from './site.ts';
import { ensurePlayer } from './players.ts';
import { setTeamOwner } from './team-staff.ts';

// What the public pages show (design doc section 7). In leagueDatabase(), LFR's Saison 3 has
// Ligue 1 (Alpha, Bravo, Charlie: Alpha beat Bravo 7–4 in week 1, Charlie forfeited against
// Alpha in week 2, Bravo v Charlie in week 3 is still to play) and Ligue 2 (Xray beat Yankee 8–6).

const STAFF = {
  guildId: TEST_GUILD,
  user: { id: '222222222222222222', displayName: 'Léa Staff' },
  memberRoleIds: [TEST_STAFF_ROLE],
};

describe('listLeagues', () => {
  it('lists each competition with its seasons and their URL slugs', () => {
    expect(listLeagues(leagueDatabase())).toEqual([
      {
        competition: { name: 'LFR', slug: 'lfr', path: '/mlb-group/lfr', title: 'r6' },
        seasons: [{ name: 'Saison 3', slug: 'saison-3', status: 'active' }],
      },
    ]);
  });
});

describe('seasonPage', () => {
  it('finds a season by the slugs of its competition and its name', () => {
    const page = seasonPage(leagueDatabase(), LFR_KEY, 'saison-3');
    if (!page.ok) throw new Error(page.error);
    expect(page.competition).toMatchObject({ name: 'LFR', slug: 'lfr' });
    expect(page.season).toEqual({ name: 'Saison 3', slug: 'saison-3', status: 'active' });
    expect(page.standings.map((table) => table.division)).toEqual(['Ligue 1', 'Ligue 2']);
    expect(page.standings[0]?.rows.map((row) => row.team.name)).toEqual([
      'Alpha Esport',
      'Charlie',
      'Bravo',
    ]);
  });

  it('groups the fixtures by division and week, with scores only for results that count', () => {
    const db = leagueDatabase();
    db.update(schema.match).set({ status: 'reported' }).where(eq(schema.match.id, 1)).run();
    const page = seasonPage(db, LFR_KEY, 'saison-3');
    if (!page.ok) throw new Error(page.error);
    const [ligue1] = page.fixtures;
    expect(ligue1?.division).toBe('Ligue 1');
    expect(ligue1?.weeks.map((week) => week.week)).toEqual([1, 2, 3]);
    expect(ligue1?.weeks[0]?.matches[0]).toMatchObject({
      id: 1,
      a: { name: 'Alpha Esport', slug: 'alpha-esport' },
      b: { name: 'Bravo', slug: 'bravo' },
      status: 'reported',
      // Reported but not validated yet: no score on the public page.
      result: null,
    });
    expect(ligue1?.weeks[1]?.matches[0]?.result).toEqual({ kind: 'forfeit', by: 'a' });
    expect(ligue1?.weeks[2]?.matches[0]).toMatchObject({ status: 'scheduled', result: null });
  });

  it('lists the latest results that count, by week when they came to count together', () => {
    const page = seasonPage(leagueDatabase(), LFR_KEY, 'saison-3');
    if (!page.ok) throw new Error(page.error);
    expect(page.latest.map((line) => [line.id, line.result])).toEqual([
      [2, { kind: 'forfeit', by: 'a' }],
      [1, { kind: 'score', a: 7, b: 4 }],
      [4, { kind: 'score', a: 8, b: 6 }],
    ]);
  });

  it('lists the cup’s results with the league’s, the latest to count first, each with its round', () => {
    const { db } = cupMatchDatabase();
    // The preliminary round (seeds 4 v 5), played after every league match.
    const preliminary = db
      .select()
      .from(schema.match)
      .all()
      .find((row) => row.bracketNode === 'r1-1');
    if (!preliminary) throw new Error('no preliminary match');
    db.update(schema.match)
      .set({
        status: 'validated',
        scheduledAt: Date.UTC(2026, 11, 3, 20),
        validatedAt: Date.UTC(2026, 11, 3, 22),
      })
      .where(eq(schema.match.id, preliminary.id))
      .run();
    db.insert(schema.game)
      .values({
        matchId: preliminary.id,
        n: 1,
        bansJson: [],
        scoreA: 7,
        scoreB: 2,
        status: 'final',
      })
      .run();
    const page = seasonPage(db, LFR_KEY, 'saison-3');
    if (!page.ok) throw new Error(page.error);
    expect(page.latest[0]).toMatchObject({
      id: preliminary.id,
      week: null,
      cupRound: { fromEnd: 2, partial: true },
      result: { kind: 'score', a: 7, b: 2 },
    });
    expect(page.latest.slice(1).map((line) => [line.id, line.cupRound])).toEqual([
      [2, null],
      [1, null],
      [4, null],
    ]);
    // The calendar stays the league's: the cup has its bracket.
    expect(
      page.fixtures.flatMap((group) => group.weeks.flatMap((week) => week.matches)),
    ).not.toContainEqual(expect.objectContaining({ id: preliminary.id }));
  });

  it('finds nothing for an unknown competition or season', () => {
    const db = leagueDatabase();
    expect(seasonPage(db, { ...LFR_KEY, competition: 'lfv' }, 'saison-3')).toEqual({
      ok: false,
      error: 'not_found',
    });
    expect(seasonPage(db, LFR_KEY, 'saison-9')).toEqual({ ok: false, error: 'not_found' });
  });
});

describe('teamPage', () => {
  it('shows the team, its officials by role, and its matches of the latest season', () => {
    const db = leagueDatabase();
    setTeamOwner(
      db,
      STAFF,
      { teamId: 1, member: { id: '700000000000000001', displayName: 'Ana' } },
      100,
    );
    const page = teamPage(db, 'alpha-esport');
    if (!page.ok) throw new Error(page.error);
    expect(page.team).toMatchObject({ name: 'Alpha Esport', tag: 'ALP', slug: 'alpha-esport' });
    expect(page.officials).toEqual([{ name: 'Ana', role: 'owner' }]);
    expect(page.season).toMatchObject({
      competition: { name: 'LFR', slug: 'lfr' },
      season: { name: 'Saison 3', slug: 'saison-3' },
      division: 'Ligue 1',
    });
    expect(page.matches.map((line) => line.id)).toEqual([1, 2]);
  });

  it('shows the team’s current members while it has no season roster, as a cup team may not', () => {
    const db = leagueDatabase();
    const join = (name: string, discordUserId: string, joinedAt: number, leftAt: number | null) => {
      const { id } = ensurePlayer(db, { orgId: 1, discordUserId, displayName: name }, 1);
      db.insert(schema.rosterPlayer).values({ teamId: 1, playerId: id, joinedAt, leftAt }).run();
    };
    join('Zed', '700000000000000011', 200, null);
    join('Bea', '700000000000000012', 100, null);
    join('Gone', '700000000000000013', 50, 80);
    const page = teamPage(db, 'alpha-esport');
    if (!page.ok) throw new Error(page.error);
    expect(page.players).toEqual([]);
    expect(page.members.map((member) => member.name)).toEqual(['Bea', 'Zed']);
    expect(page.members[0]?.slug).toMatch(/^bea/);

    // Once the team has a roster for a season, that roster is what the page shows.
    const bea = db.select().from(schema.player).where(eq(schema.player.displayName, 'Bea')).get();
    if (!bea) throw new Error('Bea exists');
    db.insert(schema.rosterEntry)
      .values({ teamId: 1, seasonId: 1, playerId: bea.id, role: 'player', validFrom: 100 })
      .run();
    const registered = teamPage(db, 'alpha-esport');
    if (!registered.ok) throw new Error(registered.error);
    expect(registered.players.map((entry) => entry.name)).toEqual(['Bea']);
    expect(registered.members).toEqual([]);
  });

  it('finds nothing for an unknown slug', () => {
    expect(teamPage(leagueDatabase(), 'zulu')).toEqual({ ok: false, error: 'not_found' });
  });
});

describe('matchPage', () => {
  it('shows the match, and each game with its map and bans once the result counts', () => {
    const db = leagueDatabase();
    db.update(schema.game)
      .set({
        map: 'Villa',
        bansJson: [
          { side: 'a', map: 'Bank' },
          { side: 'b', map: 'Lair' },
        ],
      })
      .where(eq(schema.game.matchId, 1))
      .run();
    const page = matchPage(db, 1);
    if (!page.ok) throw new Error(page.error);
    expect(page.match).toMatchObject({
      id: 1,
      division: 'Ligue 1',
      week: 1,
      result: { kind: 'score', a: 7, b: 4 },
    });
    expect(page.league).toMatchObject({
      competition: { slug: 'lfr' },
      season: { slug: 'saison-3' },
    });
    expect(page.games).toEqual([
      {
        n: 1,
        map: 'Villa',
        score: { a: 7, b: 4 },
        bans: [
          { team: 'Alpha Esport', map: 'Bank' },
          { team: 'Bravo', map: 'Lair' },
        ],
        // No replays stitched: no rounds to show.
        rounds: [],
      },
    ]);
  });

  it('hides a game score that does not count yet', () => {
    const db = leagueDatabase();
    db.update(schema.match).set({ status: 'disputed' }).where(eq(schema.match.id, 1)).run();
    const page = matchPage(db, 1);
    if (!page.ok) throw new Error(page.error);
    expect(page.games[0]?.score).toBeNull();
  });

  it('finds nothing for an unknown match', () => {
    expect(matchPage(leagueDatabase(), 999)).toEqual({ ok: false, error: 'not_found' });
  });
});
