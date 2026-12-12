import { listLeagueMatches, schema, type Db } from '@ligo/db';
import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { leagueDatabase, requireMoss } from '../testing.ts';
import { leagueChecklist, meChecklist, teamChecklist } from './checklist.ts';
import { ensurePlayer } from './players.ts';

// What a team or a player still has to do (M-58), read from the database each time. Match 3 is
// Bravo (side A) v Charlie (side B), week 3 of Season 3 (2 to 8 November 2026), with no time.

const NOW = Date.parse('2026-11-03T12:00:00Z');

function teamId(db: Db, tag: string): number {
  const row = db
    .select({ id: schema.team.id })
    .from(schema.team)
    .where(eq(schema.team.tag, tag))
    .get();
  if (!row) throw new Error(`no team ${tag}`);
  return row.id;
}

function setup() {
  const db = leagueDatabase();
  const [match] = listLeagueMatches(db, { matchId: 3 });
  if (!match) throw new Error('no match 3');
  const bravo = teamId(db, 'BRV');
  let n = 0;
  const person = () => {
    n += 1;
    return ensurePlayer(
      db,
      { orgId: 1, discordUserId: `70000000000000000${String(n)}`, displayName: `P${String(n)}` },
      100,
    );
  };
  const inLineup = (team: number, role: 'player' | 'sub', captain = false) => {
    const player = person();
    db.insert(schema.rosterEntry)
      .values({
        seasonId: match.seasonId,
        teamId: team,
        playerId: player.id,
        role,
        captain,
        validFrom: 100,
      })
      .run();
    return player;
  };
  const official = (team: number, role: 'manager' | 'coach') => {
    const player = person();
    db.insert(schema.teamStaff)
      .values({ teamId: team, playerId: player.id, role, since: 100 })
      .run();
    return player;
  };
  const propose = (side: 'a' | 'b', by: number) =>
    db
      .insert(schema.matchProposal)
      .values({ matchId: 3, side, proposedBy: by, at: NOW + 86_400_000, createdAt: NOW })
      .run();
  return { db, match, bravo, charlie: teamId(db, 'CHA'), person, inLineup, official, propose };
}

const kinds = (items: { todo: { kind: string } }[]) => items.map((item) => item.todo.kind);

describe('teamChecklist', () => {
  it('asks a roster with no lineup and no manager for players, its match time and a manager', () => {
    const { db, bravo } = setup();
    expect(teamChecklist(db, bravo, NOW)).toEqual([
      { todo: { kind: 'lineup_short', level: 'needed', count: 0, needed: 5 }, opponent: null },
      { todo: { kind: 'match_time_missing', level: 'needed', matchId: 3 }, opponent: 'Charlie' },
      { todo: { kind: 'no_manager', level: 'advised' }, opponent: null },
    ]);
  });

  it('reads the lineup, its captain and the managers', () => {
    const { db, bravo, inLineup, official } = setup();
    for (let i = 0; i < 4; i += 1) inLineup(bravo, 'player');
    inLineup(bravo, 'sub');
    expect(kinds(teamChecklist(db, bravo, NOW))).toEqual([
      'no_captain',
      'match_time_missing',
      'no_manager',
    ]);
    official(bravo, 'coach');
    expect(kinds(teamChecklist(db, bravo, NOW))).toContain('no_manager');
    official(bravo, 'manager');
    inLineup(bravo, 'player', true);
    expect(kinds(teamChecklist(db, bravo, NOW))).toEqual(['match_time_missing']);
  });

  it('asks the side that received a proposal to answer it, and nothing of the side that made it', () => {
    const { db, bravo, charlie, person, propose } = setup();
    propose('b', person().id);
    expect(kinds(teamChecklist(db, bravo, NOW))).toContain('match_time_answer');
    expect(kinds(teamChecklist(db, charlie, NOW))).not.toContain('match_time_answer');
    expect(kinds(teamChecklist(db, charlie, NOW))).not.toContain('match_time_missing');
  });

  it('asks nothing of a match with a time', () => {
    const { db, bravo } = setup();
    db.update(schema.match)
      .set({ scheduledAt: NOW + 3_600_000 })
      .where(eq(schema.match.id, 3))
      .run();
    expect(kinds(teamChecklist(db, bravo, NOW))).not.toContain('match_time_missing');
  });
});

describe('meChecklist', () => {
  it('asks a captain for their game account, and shows their roster’s match items only', () => {
    const { db, bravo, inLineup } = setup();
    const captain = inLineup(bravo, 'player', true);
    expect(meChecklist(db, captain, NOW)).toEqual({
      // LFR's rules require stats consent (O-20).
      player: [
        { kind: 'game_account', level: 'needed', title: 'r6' },
        { kind: 'stats_consent', level: 'needed' },
      ],
      teams: [
        {
          name: 'Bravo',
          slug: 'bravo',
          items: [
            {
              todo: { kind: 'match_time_missing', level: 'needed', matchId: 3 },
              opponent: 'Charlie',
            },
          ],
        },
      ],
    });
  });

  it('shows a manager every item of their roster', () => {
    const { db, bravo, official } = setup();
    const manager = official(bravo, 'manager');
    const [team] = meChecklist(db, manager, NOW).teams;
    expect(kinds(team?.items ?? [])).toEqual(['lineup_short', 'match_time_missing']);
  });

  it('asks for stats consent only where the league requires it, and for invitations to answer', () => {
    const { db, match, bravo, inLineup } = setup();
    const player = inLineup(bravo, 'sub');
    db.insert(schema.gameAccount)
      .values({ playerId: player.id, title: 'r6', displayName: 'P1' })
      .run();
    // LFR's rules require it (O-20).
    expect(meChecklist(db, player, NOW).player).toEqual([
      { kind: 'stats_consent', level: 'needed' },
    ]);
    const competition = db.select().from(schema.competition).get();
    if (!competition) throw new Error('no competition');
    const ruleset = competition.rulesetJson;
    db.update(schema.competition)
      .set({
        rulesetJson: {
          ...ruleset,
          registration: { ...ruleset.registration, stats_consent_required: false },
        },
      })
      .run();
    expect(meChecklist(db, player, NOW).player).toEqual([]);
    db.insert(schema.roleInvite)
      .values({
        seasonId: match.seasonId,
        teamId: teamId(db, 'ALP'),
        discordUserId: player.discordUserId ?? '',
        displayName: 'P1',
        createdAt: NOW,
        expiresAt: NOW + 86_400_000,
      })
      .run();
    expect(meChecklist(db, player, NOW).player).toEqual([
      { kind: 'role_invite', level: 'needed', count: 1 },
    ]);
  });

  it('asks nothing of a player who consented', () => {
    const { db, bravo, inLineup } = setup();
    const player = inLineup(bravo, 'sub');
    db.insert(schema.gameAccount)
      .values({ playerId: player.id, title: 'r6', displayName: 'P1' })
      .run();
    expect(meChecklist(db, { ...player, statsConsentAt: NOW }, NOW).player).toEqual([]);
  });

  it('asks nothing of someone in no lineup and no team', () => {
    const { db, person } = setup();
    expect(meChecklist(db, person(), NOW)).toEqual({ player: [], teams: [] });
  });
});

describe('MOSS files a reported result waits for (M-66)', () => {
  it('asks each player for their own file, and the roster for those missing', () => {
    const { db, bravo, charlie, inLineup } = setup();
    requireMoss(db);
    for (const row of db.select().from(schema.competition).all()) {
      db.update(schema.competition)
        .set({
          rulesetJson: {
            ...row.rulesetJson,
            moss: { ...row.rulesetJson.moss, players_from: 'lineup' },
          },
        })
        .where(eq(schema.competition.id, row.id))
        .run();
    }
    const bravos = [1, 2, 3, 4, 5].map(() => inLineup(bravo, 'player'));
    for (let n = 0; n < 5; n += 1) inLineup(charlie, 'player');
    const first = bravos[0];
    if (!first) throw new Error('no player');
    // Nothing before the result is reported.
    expect(meChecklist(db, first, NOW).player.map((todo) => todo.kind)).not.toContain('moss_file');
    db.update(schema.match).set({ status: 'reported' }).where(eq(schema.match.id, 3)).run();
    expect(meChecklist(db, first, NOW).player).toContainEqual({
      kind: 'moss_file',
      level: 'needed',
      matchId: 3,
      opponent: 'Charlie',
    });
    expect(teamChecklist(db, bravo, NOW).map((item) => item.todo)).toContainEqual({
      kind: 'moss_files',
      level: 'needed',
      matchId: 3,
      missing: 5,
    });
    // Once validated, nothing waits.
    db.update(schema.match).set({ status: 'validated' }).where(eq(schema.match.id, 3)).run();
    expect(kinds(teamChecklist(db, bravo, NOW))).not.toContain('moss_files');
  });
});

describe('leagueChecklist', () => {
  it('gathers the season’s rosters by what they still have to do, in the divisions asked', () => {
    const { db, bravo, inLineup, official } = setup();
    for (let i = 0; i < 5; i += 1) inLineup(bravo, 'player', i === 0);
    official(bravo, 'manager');
    const competitionId = db.select().from(schema.competition).get()?.id ?? 0;
    const summary = leagueChecklist(db, competitionId, null, NOW);
    const teamsFor = (kind: string) =>
      summary.find((entry) => entry.kind === kind)?.teams.map((team) => team.name) ?? [];
    // Every roster but Bravo has no lineup and no manager; Bravo and Charlie still have to set
    // match 3's time.
    expect(summary.map((entry) => entry.kind)).toEqual([
      'lineup_short',
      'match_time_missing',
      'no_manager',
    ]);
    expect(teamsFor('lineup_short')).toEqual(['Alpha Esport', 'Charlie', 'Xray', 'Yankee']);
    expect(teamsFor('match_time_missing')).toEqual(['Bravo', 'Charlie']);
    expect(teamsFor('no_manager')).toEqual(['Alpha Esport', 'Charlie', 'Xray', 'Yankee']);
    // A division's staff see their division's rosters only (M-05).
    const ligue2 = db
      .select({ id: schema.division.id })
      .from(schema.division)
      .where(eq(schema.division.name, 'Ligue 2'))
      .get()?.id;
    const own = leagueChecklist(db, competitionId, [ligue2 ?? 0], NOW);
    expect(own.flatMap((entry) => entry.teams.map((team) => team.name))).toEqual([
      'Xray',
      'Yankee',
      'Xray',
      'Yankee',
    ]);
  });

  it('leaves out a roster that withdrew or was excluded', () => {
    const { db } = setup();
    db.update(schema.slot).set({ status: 'withdrawn' }).run();
    const competitionId = db.select().from(schema.competition).get()?.id ?? 0;
    expect(leagueChecklist(db, competitionId, null, NOW)).toEqual([]);
  });
});
