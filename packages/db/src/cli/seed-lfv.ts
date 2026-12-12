import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { openDatabase } from '../client.ts';
import { applyMigrations, backupFolder } from '../migrate.ts';
import { parseMatchesCsv } from '../seed/matches-csv.ts';
import { parseTeamsCsv } from '../seed/parse-teams-csv.ts';
import { LFV_DIVISION_NAMES, seedLfv } from '../seed/seed-lfv.ts';
import { matchSeedHasChanges, seedMatches } from '../seed/seed-matches.ts';

// `pnpm seed:lfv`: loads LFV's Season 2 into MLB Group, once (maintainer, 13 December 2026): the
// competition, its season and division, the teams of the first file, and the schedule and
// results of the second. Running it again changes nothing. On the server:
// `docker compose exec server node packages/db/src/cli/seed-lfv.ts`.
const TEAMS_FILE = 'fixtures/lfv-s2-teams.csv';
const MATCHES_FILE = 'fixtures/lfv-s2-matches.csv';

const teams = parseTeamsCsv(readFileSync(resolve(TEAMS_FILE), 'utf8'), LFV_DIVISION_NAMES);
const matches = teams.ok
  ? parseMatchesCsv(readFileSync(resolve(MATCHES_FILE), 'utf8'), teams.teams)
  : undefined;
for (const [file, parsed] of [
  [TEAMS_FILE, teams],
  [MATCHES_FILE, matches],
] as const) {
  if (parsed && !parsed.ok) {
    console.error(`${file} has problems; nothing was changed:`);
    for (const error of parsed.errors) console.error(`  ${error}`);
    process.exit(1);
  }
}
// Both files were checked just above; this only narrows the types.
if (!teams.ok || !matches?.ok) process.exit(1);

const path = resolve(process.env.DATABASE_PATH ?? './data/ligo.db');
const db = openDatabase(path);
try {
  const now = Date.now();
  const { backup } = applyMigrations(db, { backup: { dir: backupFolder(path), now } });
  if (backup) console.log(`Copied the database before migrating: ${backup}`);

  const { created, target } = seedLfv(db, teams.teams, now);
  console.log(
    `LFV: created ${created.competitions} competition, ${created.seasons} season, ` +
      `${created.divisions} division, ${created.clubs} clubs, ${created.teams} teams, ` +
      `${created.slots} places; ${created.withdrawn} places withdrawn.`,
  );
  const summary = seedMatches(db, matches.matches, now, target);
  if (matchSeedHasChanges(summary)) {
    const { created: made, results } = summary;
    console.log(
      `Created ${made.stages} stage, ${made.entries} entries, ${made.matches} matches; ` +
        `recorded ${results.played} played results and ${results.forfeits} forfeits.`,
    );
  } else {
    console.log(`No changes: ${path} already matches ${MATCHES_FILE}.`);
  }
  if (summary.conflicts.length > 0) {
    console.error('Stored results that differ from the file were left as stored:');
    for (const conflict of summary.conflicts) console.error(`  ${conflict}`);
    process.exitCode = 1;
  }
} finally {
  db.$client.close();
}
