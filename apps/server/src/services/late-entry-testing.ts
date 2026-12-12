import { weekWindow } from '@ligo/core';
import { schema } from '@ligo/db';
import { and, eq, inArray } from 'drizzle-orm';
import { registrationDatabase } from '../testing.ts';
import { ensurePlayer } from './players.ts';
import { publishSchedule, saveScheduleDraft } from './schedule.ts';

// For the tests of late entry and takeovers (M-68): Season 4's Ligue 1 with `teams` teams, its
// schedule published, and one team more with a place but no matches yet. Season 4 runs from
// Monday 4 January to Sunday 14 March 2027.

export const OWNER_ID = '994597181476569170';
export const SEASON_4 = 2;
/** Just before play week `week` starts. */
export const before = (week: number) => weekWindow('2027-01-04', week, 'Europe/Paris').start - 1;

export function league(teams: number) {
  const db = registrationDatabase();
  const owner = {
    discordUserId: OWNER_ID,
    playerId: ensurePlayer(db, { orgId: 1, discordUserId: OWNER_ID, displayName: 'Owner' }, 1).id,
  };
  const ligue1 = db
    .select()
    .from(schema.division)
    .where(and(eq(schema.division.seasonId, SEASON_4), eq(schema.division.name, 'Ligue 1')))
    .get();
  if (!ligue1) throw new Error('Season 4 has no Ligue 1');
  const addTeam = (n: number) => {
    const clubRow = db
      .insert(schema.club)
      .values({
        orgId: 1,
        name: `Club ${String(n)}`,
        slug: `club-${String(n)}`,
        colorsJson: ['#112233', '#FFFFFF'],
        socialsJson: [],
      })
      .returning()
      .get();
    const teamRow = db
      .insert(schema.team)
      .values({
        orgId: 1,
        clubId: clubRow.id,
        title: 'r6',
        name: `Team ${String(n)}`,
        tag: `T${String(n)}`,
        slug: `team-${String(n)}`,
      })
      .returning()
      .get();
    return db
      .insert(schema.slot)
      .values({ divisionId: ligue1.id, teamId: teamRow.id })
      .returning()
      .get().id;
  };
  for (let n = 1; n <= teams; n += 1) addTeam(n);
  const key = { orgSlug: 'mlb-group', compSlug: 'lfr', seasonId: SEASON_4, staffIds: [] };
  const draft = saveScheduleDraft(
    db,
    owner,
    key,
    ligue1.id,
    { weeksOff: [], extraRoundWeeks: [], bestOf: '1' },
    () => 42,
    1,
  );
  if (!draft.ok) throw new Error(draft.error);
  const published = publishSchedule(db, owner, key, ligue1.id, { acceptOverrun: true }, 1);
  if (!published.ok) throw new Error(published.error);
  const stageRow = db
    .select()
    .from(schema.stage)
    .where(eq(schema.stage.divisionId, ligue1.id))
    .get();
  if (!stageRow) throw new Error('no stage');
  const late = addTeam(teams + 1);
  const ids = { divisionId: ligue1.id, slotId: late };
  const matchesOf = (slotId: number) => {
    const entry = db
      .select()
      .from(schema.stageEntry)
      .where(eq(schema.stageEntry.slotId, slotId))
      .get();
    if (!entry) return [];
    const mine = db
      .select({ matchId: schema.matchSlot.matchId })
      .from(schema.matchSlot)
      .where(
        and(eq(schema.matchSlot.sourceKind, 'entry'), eq(schema.matchSlot.sourceRef, entry.id)),
      )
      .all()
      .map((row) => row.matchId);
    return db.select().from(schema.match).where(inArray(schema.match.id, mine)).all();
  };
  return { db, owner, key, ligue1, stageRow, late, ids, matchesOf };
}
