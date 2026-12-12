import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { loadStandingsInput } from '../queries/standings.ts';
import { auditLog, competition, game, match, season, slot, stage, team } from '../schema/index.ts';
import { openTestDatabase } from '../testing.ts';
import { parseMatchesCsv } from './matches-csv.ts';
import { parseTeamsCsv } from './parse-teams-csv.ts';
import { seedLfr } from './seed-lfr.ts';
import { LFV_DIVISION_NAMES, seedLfv } from './seed-lfv.ts';
import { seedMatches } from './seed-matches.ts';

// LFV's Season 2 loaded once into MLB Group (maintainer, 13 December 2026), from the committed
// files: eight teams, two of them gone, seven weeks, the results played before Ligo.

const read = (name: string) =>
  readFileSync(fileURLToPath(new URL(`../../../../fixtures/${name}`, import.meta.url)), 'utf8');

function load() {
  const db = openTestDatabase();
  // MLB Group exists first, as in production.
  seedLfr(db, [], 1);
  const teams = parseTeamsCsv(read('lfv-s2-teams.csv'), LFV_DIVISION_NAMES);
  if (!teams.ok) throw new Error(teams.errors.join('\n'));
  const matches = parseMatchesCsv(read('lfv-s2-matches.csv'), teams.teams);
  if (!matches.ok) throw new Error(matches.errors.join('\n'));
  const run = () => {
    const { created, target } = seedLfv(db, teams.teams, 2);
    return { created, matches: seedMatches(db, matches.matches, 2, target) };
  };
  return { db, run };
}

describe('LFV’s Season 2', () => {
  it('loads the league, its eight teams, two withdrawn, and its schedule with the results', () => {
    const { db, run } = load();
    const first = run();
    expect(first.created).toEqual({
      competitions: 1,
      seasons: 1,
      divisions: 1,
      clubs: 8,
      teams: 8,
      slots: 8,
      withdrawn: 2,
    });
    expect(first.matches).toMatchObject({
      created: { stages: 1, entries: 8, matches: 28 },
      results: { played: 3, forfeits: 4 },
      conflicts: [],
    });

    const lfv = db.select().from(competition).where(eq(competition.slug, 'lfv')).get();
    expect(lfv).toMatchObject({ title: 'valorant', name: 'LFV' });
    expect(lfv?.rulesetJson).toMatchObject({
      result_validation: 'opponent',
      game_score: { win_at: 13, overtime_rounds: 2 },
      moss: { required: true, players_from: 'lineup' },
      replays: { required: false },
    });
    expect(lfv?.rulesetJson.veto.formats.bo1?.overtime_side).toBe(false);
    const saison2 = db
      .select()
      .from(season)
      .where(eq(season.competitionId, lfv?.id ?? 0))
      .get();
    expect(saison2?.settingsJson).toMatchObject({
      forfeit_score: { winner: [13, 9], loser: [0, 13] },
      late_entry: { max_per_week: 3 },
      tiebreak: { unresolved_tie: 'tiebreak_match' },
    });
    expect(
      db
        .select({ tag: team.tag, status: slot.status })
        .from(slot)
        .innerJoin(team, eq(slot.teamId, team.id))
        .where(eq(team.title, 'valorant'))
        .all()
        .filter((row) => row.status === 'withdrawn')
        .map((row) => row.tag)
        .sort(),
    ).toEqual(['CRN', 'SNG']);
    // Every week holds four matches, each team once.
    const stageRow = db
      .select()
      .from(stage)
      .where(eq(stage.seasonId, saison2?.id ?? 0))
      .get();
    const weeks = db
      .select()
      .from(match)
      .where(eq(match.stageId, stageRow?.id ?? 0))
      .all()
      .map((row) => row.week);
    for (let week = 1; week <= 7; week += 1) {
      expect(weeks.filter((value) => value === week)).toHaveLength(4);
    }
    // Three maps were played, each won 13-x.
    expect(
      db
        .select()
        .from(game)
        .all()
        .filter((row) => row.scoreA === 13),
    ).toHaveLength(3);
    const standings = loadStandingsInput(db, stageRow?.id ?? 0);
    expect(standings?.input.entries).toHaveLength(8);
  });

  it('changes nothing when run again', () => {
    const { db, run } = load();
    run();
    const audits = db.select().from(auditLog).all().length;
    const again = run();
    expect(Object.values(again.created).every((n) => n === 0)).toBe(true);
    expect(again.matches.created).toEqual({ stages: 0, entries: 0, matches: 0 });
    expect(db.select().from(auditLog).all()).toHaveLength(audits);
  });
});
