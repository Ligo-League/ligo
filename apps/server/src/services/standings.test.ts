import { schema } from '@ligo/db';
import { openTestDatabase } from '@ligo/db/testing';
import { describe, expect, it } from 'vitest';
import { leagueDatabase, TEST_GUILD } from '../testing.ts';
import { getStandings } from './standings.ts';

describe('getStandings', () => {
  it('computes every division of the current season for the server', () => {
    const standings = getStandings(leagueDatabase(), { guildId: TEST_GUILD });
    expect(standings).toMatchObject({
      ok: true,
      competition: 'LFR',
      season: 'Saison 3',
      theme: {},
    });
    if (!standings.ok) return;
    expect(standings.tables.map((table) => table.division)).toEqual(['Ligue 1', 'Ligue 2']);
    expect(standings.tables[0]?.rows).toEqual([
      {
        rank: 1,
        shared: false,
        excluded: false,
        withdrawn: false,
        team: {
          name: 'Alpha Esport',
          tag: 'ALP',
          slug: 'alpha-esport',
          colors: ['#112233', '#FFFFFF'],
          logoKey: null,
        },
        played: 2,
        wins: 2,
        losses: 0,
        scoreFor: 7,
        scoreAgainst: 4,
        diff: 3,
        points: 6,
        form: ['W', 'W'],
        change: 0,
        zone: 'champion',
      },
      {
        rank: 2,
        shared: false,
        excluded: false,
        withdrawn: false,
        team: {
          name: 'Charlie',
          tag: 'CHA',
          slug: 'charlie',
          colors: ['#112233', '#FFFFFF'],
          logoKey: null,
        },
        played: 1,
        wins: 0,
        losses: 1,
        scoreFor: 0,
        scoreAgainst: 0,
        diff: 0,
        points: 0,
        form: ['L'],
        change: 0,
        zone: 'relegation',
      },
      {
        rank: 3,
        shared: false,
        excluded: false,
        withdrawn: false,
        team: {
          name: 'Bravo',
          tag: 'BRV',
          slug: 'bravo',
          colors: ['#112233', '#FFFFFF'],
          logoKey: null,
        },
        played: 1,
        wins: 0,
        losses: 1,
        scoreFor: 4,
        scoreAgainst: 7,
        diff: -3,
        points: 0,
        form: ['L'],
        change: 0,
        zone: 'relegation',
      },
    ]);
  });

  it("marks the places by the league's promotion rule: Ligue 2 goes up, with no league below it", () => {
    // Three teams in Ligue 1 with Ligue 2 below: champion, then the last 2 go down.
    // Two teams in Ligue 2, nothing below: the first 2 go up, nobody goes down.
    const standings = getStandings(leagueDatabase(), { guildId: TEST_GUILD });
    expect(
      standings.ok && standings.tables.map((table) => table.rows.map((row) => row.zone)),
    ).toEqual([
      ['champion', 'relegation', 'relegation'],
      ['promotion', 'promotion'],
    ]);
  });

  it.each(['Ligue 2', 'ligue 2', '  L2 ', 'l2'])('narrows to one division given %j', (division) => {
    const standings = getStandings(leagueDatabase(), { guildId: TEST_GUILD, division });
    expect(standings.ok && standings.tables.map((table) => table.division)).toEqual(['Ligue 2']);
  });

  it('lists the divisions when the one asked for does not exist', () => {
    expect(getStandings(leagueDatabase(), { guildId: TEST_GUILD, division: 'Ligue 3' })).toEqual({
      ok: false,
      error: 'unknown_division',
      divisions: ['Ligue 1', 'Ligue 2'],
    });
  });

  it('treats an empty division as no division', () => {
    const standings = getStandings(leagueDatabase(), { guildId: TEST_GUILD, division: '  ' });
    expect(standings.ok && standings.tables).toHaveLength(2);
  });

  it.each([null, '999999999999999999'])('knows no league for server %j', (guildId) => {
    expect(getStandings(leagueDatabase(), { guildId })).toEqual({ ok: false, error: 'not_linked' });
    expect(getStandings(openTestDatabase(), { guildId })).toEqual({
      ok: false,
      error: 'not_linked',
    });
  });

  it('says so when no season has left registration', () => {
    const db = leagueDatabase();
    db.update(schema.season).set({ status: 'registration' }).run();
    expect(getStandings(db, { guildId: TEST_GUILD })).toEqual({ ok: false, error: 'no_season' });
  });

  it('says so when the season has no league stage yet', () => {
    const db = leagueDatabase();
    db.update(schema.stage).set({ kind: 'single_elim' }).run();
    expect(getStandings(db, { guildId: TEST_GUILD })).toEqual({ ok: false, error: 'no_standings' });
  });

  it('throws when the settings ask for a criterion the engine cannot compute', () => {
    const db = leagueDatabase();
    const settings = db.select().from(schema.season).get()?.settingsJson;
    if (!settings) throw new Error('No season');
    db.update(schema.season)
      .set({
        settingsJson: {
          ...settings,
          tiebreak: { criteria: ['points', 'h2h_points'], unresolved_tie: 'shared' },
        },
      })
      .run();
    expect(() => getStandings(db, { guildId: TEST_GUILD })).toThrow(/unsupported_criterion/);
  });
});
