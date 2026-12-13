import { stageConfigSchema, weekWindow } from '@ligo/core';
import { describe, expect, it } from 'vitest';
import { and, eq } from 'drizzle-orm';
import {
  evidence,
  game,
  match,
  matchSlot,
  player,
  slot,
  stage,
  stageEntry,
} from '../schema/index.ts';
import type { MatchRow } from '../seed/matches-csv.ts';
import type { TeamRow } from '../seed/parse-teams-csv.ts';
import { seedLfr } from '../seed/seed-lfr.ts';
import { seedMatches } from '../seed/seed-matches.ts';
import { openTestDatabase } from '../testing.ts';
import {
  latestScoreEvidence,
  listLeagueMatches,
  listMatchesWithoutTime,
  matchScreenshots,
  reportScreenshots,
} from './matches.ts';
import { loadStandingsInput } from './standings.ts';

const teamRow = (division: string, tag: string, name: string): TeamRow => ({
  division,
  name,
  tag,
  slug: name.toLowerCase(),
  city: null,
  colors: [],
});
const TEAMS = [
  teamRow('Ligue 2', 'XRA', 'Xray'),
  teamRow('Ligue 2', 'YAN', 'Yankee'),
  teamRow('Ligue 1', 'ALP', 'Alpha'),
  teamRow('Ligue 1', 'BRV', 'Bravo'),
];
const fixture = (
  division: string,
  week: number,
  teamA: string,
  teamB: string,
  result: MatchRow['result'] = { kind: 'none' },
): MatchRow => ({ division, week, teamA, teamB, result });

function seeded() {
  const db = openTestDatabase();
  seedLfr(db, TEAMS, 1000);
  seedMatches(
    db,
    [
      fixture('Ligue 2', 1, 'XRA', 'YAN', { kind: 'forfeit', forfeitBy: 'b' }),
      fixture('Ligue 1', 2, 'BRV', 'ALP'),
      fixture('Ligue 1', 1, 'ALP', 'BRV', { kind: 'played', scoreA: 7, scoreB: 4 }),
    ],
    2000,
  );
  return db;
}

describe('listMatchesWithoutTime', () => {
  it('lists the matches still to play, with no time, whose week has ended', () => {
    const db = seeded();
    const week2End = weekWindow('2026-10-19', 2, 'Europe/Paris').end;
    // Match 2 (week 2) is the only one still to play.
    expect(listMatchesWithoutTime(db, week2End - 1)).toEqual([]);
    expect(listMatchesWithoutTime(db, week2End)).toMatchObject([
      {
        matchId: 2,
        competitionId: 1,
        scheduling: { time_zone: 'Europe/Paris', extension_weeks: 1 },
      },
    ]);
    db.update(match)
      .set({ scheduledAt: week2End - 1 })
      .run();
    expect(listMatchesWithoutTime(db, week2End)).toEqual([]);
  });
});

describe('listLeagueMatches', () => {
  it('lists a season by division level, then week, with teams and the first game', () => {
    expect(listLeagueMatches(seeded(), { seasonId: 1 })).toEqual([
      {
        id: 3,
        competitionId: 1,
        seasonId: 1,
        stageId: 1,
        stageKind: 'round_robin',
        bracketNode: null,
        division: { id: 1, name: 'Ligue 1', categoryPrefix: 'L1', resultsChannelId: null },
        week: 1,
        bestOf: 1,
        status: 'validated',
        a: { teamId: 3, name: 'Alpha', tag: 'ALP' },
        b: { teamId: 4, name: 'Bravo', tag: 'BRV' },
        window: weekWindow('2026-10-19', 1, 'Europe/Paris'),
        scheduledAt: null,
        autoScheduled: false,
        validatedAt: 2000,
        reportedBy: null,
        confirmedBy: null,
        game: { id: 2, scoreA: 7, scoreB: 4, forfeitSide: null, status: 'final' },
        games: [
          { id: 2, n: 1, map: null, scoreA: 7, scoreB: 4, forfeitSide: null, status: 'final' },
        ],
        series: null,
      },
      {
        id: 2,
        competitionId: 1,
        seasonId: 1,
        stageId: 1,
        stageKind: 'round_robin',
        bracketNode: null,
        division: { id: 1, name: 'Ligue 1', categoryPrefix: 'L1', resultsChannelId: null },
        week: 2,
        bestOf: 1,
        status: 'scheduled',
        a: { teamId: 4, name: 'Bravo', tag: 'BRV' },
        b: { teamId: 3, name: 'Alpha', tag: 'ALP' },
        window: weekWindow('2026-10-19', 2, 'Europe/Paris'),
        scheduledAt: null,
        autoScheduled: false,
        validatedAt: null,
        reportedBy: null,
        confirmedBy: null,
        game: null,
        games: [],
        series: null,
      },
      {
        id: 1,
        competitionId: 1,
        seasonId: 1,
        stageId: 2,
        stageKind: 'round_robin',
        bracketNode: null,
        division: { id: 2, name: 'Ligue 2', categoryPrefix: 'L2', resultsChannelId: null },
        week: 1,
        bestOf: 1,
        status: 'forfeit',
        a: { teamId: 1, name: 'Xray', tag: 'XRA' },
        b: { teamId: 2, name: 'Yankee', tag: 'YAN' },
        window: weekWindow('2026-10-19', 1, 'Europe/Paris'),
        scheduledAt: null,
        autoScheduled: false,
        validatedAt: 2000,
        reportedBy: null,
        confirmedBy: null,
        game: { id: 1, scoreA: 0, scoreB: 0, forfeitSide: 'b', status: 'final' },
        games: [
          { id: 1, n: 1, map: null, scoreA: 0, scoreB: 0, forfeitSide: 'b', status: 'final' },
        ],
        series: null,
      },
    ]);
  });

  it('finds one match by its ID, and nothing for an unknown ID or season', () => {
    const db = seeded();
    expect(listLeagueMatches(db, { matchId: 2 })).toMatchObject([{ id: 2, week: 2 }]);
    expect(listLeagueMatches(db, { matchId: 99 })).toEqual([]);
    expect(listLeagueMatches(db, { seasonId: 99 })).toEqual([]);
  });

  it('leaves out a match that still waits for a team', () => {
    const db = seeded();
    db.update(matchSlot).set({ sourceKind: 'winner_of' }).run();
    expect(listLeagueMatches(db, { seasonId: 1 })).toEqual([]);
  });

  it('finds a cup match against a team invited without a place in the divisions', () => {
    const db = seeded();
    const cupMatch = cup(db, 0);
    expect(listLeagueMatches(db, { matchId: cupMatch })).toMatchObject([
      {
        id: cupMatch,
        division: null,
        week: null,
        bestOf: 3,
        a: { name: 'Alpha', tag: 'ALP' },
        b: { name: 'Xray', tag: 'XRA' },
        series: { a: 0, b: 0 },
      },
    ]);
  });

  it('counts the maps each side won in a series, leaving out void and undecided games', () => {
    const db = seeded();
    const cupMatch = cup(db, 0);
    db.insert(game)
      .values([
        { matchId: cupMatch, n: 1, map: 'Bank', bansJson: [], scoreA: 7, scoreB: 3 },
        { matchId: cupMatch, n: 2, map: 'Villa', bansJson: [], scoreA: 4, scoreB: 7 },
        { matchId: cupMatch, n: 3, map: 'Lair', bansJson: [], scoreA: 0, scoreB: 0 },
        {
          matchId: cupMatch,
          n: 4,
          map: 'Border',
          bansJson: [],
          scoreA: 7,
          scoreB: 0,
          status: 'void',
        },
      ])
      .run();
    const [found] = listLeagueMatches(db, { matchId: cupMatch });
    expect(found?.series).toEqual({ a: 1, b: 1 });
    expect(found?.games.map((one) => one.map)).toEqual(['Bank', 'Villa', 'Lair']);
  });
});

/**
 * A cup stage of season 1: Alpha by its Ligue 1 slot, and Xray invited by its team alone, in one
 * BO3 whose window ends at `windowEnd`. Returns the match's ID.
 */
function cup(db: ReturnType<typeof seeded>, windowEnd: number): number {
  const cupStage = db
    .insert(stage)
    .values({
      seasonId: 1,
      ord: 2,
      kind: 'single_elim',
      configJson: stageConfigSchema.parse({}),
      status: 'published',
    })
    .returning()
    .get();
  const alpha = db.select().from(slot).where(eq(slot.teamId, 3)).get();
  if (!alpha) throw new Error('no slot for Alpha');
  const [entryA, entryB] = [
    { stageId: cupStage.id, slotId: alpha.id, seed: 1 },
    { stageId: cupStage.id, teamId: 1, seed: 2 },
  ].map((values) => db.insert(stageEntry).values(values).returning().get().id);
  const created = db
    .insert(match)
    .values({
      stageId: cupStage.id,
      bracketNode: 'r1-1',
      bestOf: 3,
      windowStart: 0,
      windowEnd,
    })
    .returning()
    .get();
  db.insert(matchSlot)
    .values([
      { matchId: created.id, side: 'a', sourceKind: 'entry', sourceRef: entryA ?? 0 },
      { matchId: created.id, side: 'b', sourceKind: 'entry', sourceRef: entryB ?? 0 },
    ])
    .run();
  return created.id;
}

describe('listMatchesWithoutTime, in a cup', () => {
  it('leaves cup matches to staff: no automatic time', () => {
    const db = seeded();
    cup(db, 1);
    const ids = listMatchesWithoutTime(db, 10 ** 13).map((row) => row.matchId);
    expect(ids).toEqual([2]);
  });
});

describe('a side that kept its team after its place moved to another', () => {
  it('lists the match with the team that played it, the others with the place’s team', () => {
    const db = seeded();
    // Alpha's place now holds Xray (team 1); match 3 (week 1) was played by Alpha (team 3).
    db.update(slot).set({ teamId: 1 }).where(eq(slot.teamId, 3)).run();
    db.update(matchSlot)
      .set({ teamId: 3 })
      .where(and(eq(matchSlot.matchId, 3), eq(matchSlot.side, 'a')))
      .run();
    expect(listLeagueMatches(db, { matchId: 3 })[0]?.a.name).toBe('Alpha');
    expect(listLeagueMatches(db, { matchId: 2 })[0]?.b.name).toBe('Xray');
    // The table shows the team of the place's latest counted match.
    expect(loadStandingsInput(db, 1)?.teams.map((row) => row.name)).toEqual(['Alpha', 'Bravo']);
  });
});

describe('latestScoreEvidence', () => {
  it('returns the newest score screenshot of the match, ignoring other evidence', () => {
    const db = seeded();
    const uploader = db
      .insert(player)
      .values({ orgId: 1, slug: 'uploader', displayName: 'Uploader', createdAt: 1 })
      .returning()
      .get();
    const base = { matchId: 2, uploadedBy: uploader.id, at: 1 };
    db.insert(evidence)
      .values([
        { ...base, kind: 'score_screenshot', url: 'https://example.invalid/first' },
        { ...base, kind: 'score_screenshot', url: 'https://example.invalid/second' },
        { ...base, kind: 'moss', playerId: uploader.id, url: 'https://example.invalid/moss' },
        { ...base, matchId: 3, kind: 'score_screenshot', url: 'https://example.invalid/other' },
      ])
      .run();
    expect(latestScoreEvidence(db, 2)).toMatchObject({
      id: 2,
      url: 'https://example.invalid/second',
    });
    expect(latestScoreEvidence(db, 1)).toBeUndefined();
  });
});

// A series' report has one screenshot per map played, written together (BO3, BO5): map 1's row
// names the report, the others hang off their own map's game.
describe('the screenshots of a series', () => {
  function series() {
    const db = seeded();
    const uploader = (slug: string) =>
      db
        .insert(player)
        .values({ orgId: 1, slug, displayName: slug, createdAt: 1 })
        .returning()
        .get().id;
    const ana = uploader('ana');
    const ben = uploader('ben');
    const games = ['Bank', 'Villa', 'Lair'].map(
      (map, index) =>
        db
          .insert(game)
          .values({ matchId: 2, n: index + 1, map, bansJson: [] })
          .returning()
          .get().id,
    );
    const shot = (gameIndex: number, uploadedBy: number, at: number) => ({
      matchId: 2,
      gameId: games[gameIndex] ?? null,
      kind: 'score_screenshot' as const,
      objectKey: `evidence/2/${String(at)}-${String(gameIndex)}.png`,
      uploadedBy,
      at,
    });
    // A first report (3 maps), refused; then a second one (2 maps), written map 1 first.
    db.insert(evidence)
      .values([shot(0, ana, 10), shot(1, ana, 10), shot(2, ana, 10)])
      .run();
    db.insert(evidence)
      .values([shot(0, ben, 20), shot(1, ben, 20)])
      .run();
    return db;
  }

  it('names the report by its first map’s screenshot, whatever was written after it', () => {
    expect(latestScoreEvidence(series(), 2)).toMatchObject({ id: 4, at: 20 });
  });

  it('gives the current report’s screenshots in map order, not an earlier report’s', () => {
    const shots = reportScreenshots(series(), 2);
    expect(shots.map((row) => [row.evidence.id, row.n, row.map])).toEqual([
      [4, 1, 'Bank'],
      [5, 2, 'Villa'],
    ]);
    expect(reportScreenshots(series(), 3)).toEqual([]);
  });

  it('lists every screenshot of the match for staff, the newest report first', () => {
    const shots = matchScreenshots(series(), 2);
    expect(shots.map((row) => [row.evidence.id, row.n, row.uploadedBy])).toEqual([
      [4, 1, 'ben'],
      [5, 2, 'ben'],
      [1, 1, 'ana'],
      [2, 2, 'ana'],
      [3, 3, 'ana'],
    ]);
  });
});
