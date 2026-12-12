import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { Db } from '../client.ts';
import { parseMatchesCsv } from './matches-csv.ts';
import { parseTeamsCsv } from './parse-teams-csv.ts';
import { LFR_DIVISION_NAMES, seedLfr } from './seed-lfr.ts';
import { seedMatches } from './seed-matches.ts';

// LFR Season 3 from its fixtures, for tests in other packages that need the real season's
// tables: `fixtures/lfr-s3-matches.csv` is the only source of truth for its matches (maintainer,
// 19 November 2026).

const fixtureFile = (name: string) =>
  readFileSync(fileURLToPath(new URL(`../../../../fixtures/${name}`, import.meta.url)), 'utf8');

/** Seeds Season 3's teams, exclusions and matches into an empty database. */
export function seedSeason3(db: Db, now: number): void {
  const teams = parseTeamsCsv(fixtureFile('lfr-s3-teams.csv'), LFR_DIVISION_NAMES);
  if (!teams.ok) throw new Error(teams.errors.join('\n'));
  const record = parseMatchesCsv(fixtureFile('lfr-s3-matches.csv'), teams.teams);
  if (!record.ok) throw new Error(record.errors.join('\n'));
  seedLfr(db, teams.teams, now);
  seedMatches(db, record.matches, now + 1000);
}
