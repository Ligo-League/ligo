import { listLeagueMatches, schema } from '@ligo/db';
import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { leagueDatabase, TEST_GUILD } from '../testing.ts';
import { getStandings } from './standings.ts';
import { changeSlotTeam, placesAdmin } from './slot-team.ts';
import { ensurePlayer } from './players.ts';

// A place's team changed during the season (maintainer, 2 December 2026): RCK Esport's place,
// held by Nivalem, goes to AR3SS ESPORT once the regular season is over. The matches already
// played keep the team that played them; the matches to come are the new team's.

const { auditLog, competition, season, slot, team } = schema;

const OWNER_ID = '994597181476569170';
const KEY = { orgSlug: 'mlb-group', compSlug: 'lfr', seasonId: 1, staffIds: [] };

/**
 * The test league with the setting and season status given, and a new team, Zulu, that has no
 * place. In Ligue 1, Bravo (team 2) played match 1 and match 3 is still to play.
 */
function league(
  setting: 'never' | 'after_regular_season' | 'any_time' = 'after_regular_season',
  status: 'active' | 'cup' = 'cup',
) {
  const db = leagueDatabase();
  const row = db.select().from(competition).get();
  if (!row) throw new Error('no competition');
  db.update(competition)
    .set({ rulesetJson: { ...row.rulesetJson, slot_team_change: setting } })
    .run();
  db.update(season).set({ status }).run();
  const user = (discordUserId: string) => ({
    discordUserId,
    playerId: ensurePlayer(db, { orgId: 1, discordUserId, displayName: 'X' }, 1).id,
  });
  const owner = user(OWNER_ID);
  const club = db
    .insert(schema.club)
    .values({
      orgId: 1,
      name: 'Zulu Club',
      slug: 'zulu-club',
      colorsJson: ['#112233'],
      socialsJson: [],
    })
    .returning()
    .get();
  const zulu = db
    .insert(team)
    .values({ orgId: 1, clubId: club.id, title: 'r6', name: 'Zulu', tag: 'ZUL', slug: 'zulu' })
    .returning()
    .get();
  const bravoSlot = db.select().from(slot).where(eq(slot.teamId, 2)).get();
  if (!bravoSlot) throw new Error('no slot for Bravo');
  const change = (teamId = zulu.id, reason = 'Le titulaire passe à Zulu', who = owner) =>
    changeSlotTeam(db, who, KEY, { slotId: bravoSlot.id, teamId, reason }, 5000);
  return { db, owner, stranger: user('333333333333333333'), zulu, bravoSlot, change };
}

describe('changeSlotTeam', () => {
  it('moves the place to the new team, the matches played keeping theirs', () => {
    const { db, change, zulu, bravoSlot } = league();
    expect(change()).toMatchObject({ ok: true, kept: 1 });
    expect(db.select().from(slot).where(eq(slot.id, bravoSlot.id)).get()?.teamId).toBe(zulu.id);
    // Match 1 (Alpha 7-4 Bravo) stays Bravo's; match 3 (Bravo v Charlie, to play) is Zulu's.
    expect(listLeagueMatches(db, { matchId: 1 })[0]?.b.name).toBe('Bravo');
    expect(listLeagueMatches(db, { matchId: 3 })[0]?.a.name).toBe('Zulu');
    // The table still shows Bravo, who played the place's counted matches.
    const table = getStandings(db, { guildId: TEST_GUILD, division: 'L1' });
    if (!table.ok) throw new Error(table.error);
    expect(table.tables[0]?.rows.map((row) => row.team.name)).toContain('Bravo');
  });

  it('is audited with the reason', () => {
    const { db, change, zulu } = league();
    change();
    expect(db.select().from(auditLog).all().at(-1)).toMatchObject({
      action: 'slot.team_change',
      entity: 'slot',
      beforeJson: { teamId: 2 },
      afterJson: { teamId: zulu.id, reason: 'Le titulaire passe à Zulu', kept: 1 },
    });
  });

  it('follows the setting: not during the regular season unless the league allows it', () => {
    expect(league('after_regular_season', 'active').change()).toEqual({
      ok: false,
      error: 'not_now',
    });
    expect(league('never', 'cup').change()).toEqual({ ok: false, error: 'not_now' });
    expect(league('any_time', 'active').change()).toMatchObject({ ok: true });
  });

  it('refuses a team that already has a place, the same team, or no reason', () => {
    const { change, zulu } = league();
    expect(change(3)).toEqual({ ok: false, error: 'team_has_place' });
    expect(change(2)).toEqual({ ok: false, error: 'same_team' });
    expect(change(zulu.id, '  ')).toEqual({ ok: false, error: 'reason_required' });
    expect(change(999)).toEqual({ ok: false, error: 'unknown_team' });
  });

  it("is for the organisation's owner and the competition's staff only", () => {
    const { change, zulu, stranger } = league();
    expect(change(zulu.id, 'x', stranger)).toEqual({ ok: false, error: 'not_allowed' });
  });
});

describe('placesAdmin', () => {
  it("lists each division's places and the teams that can take one", () => {
    const { db, owner } = league();
    const view = placesAdmin(db, owner, KEY);
    if (!view.ok) throw new Error(view.error);
    expect(view.allowedNow).toBe(true);
    expect(view.divisions.map((division) => division.name)).toEqual(['Ligue 1', 'Ligue 2']);
    expect(view.divisions[0]?.places.map((place) => place.team.name)).toEqual([
      'Alpha Esport',
      'Bravo',
      'Charlie',
    ]);
    expect(view.teams.map((candidate) => candidate.name)).toEqual(['Zulu']);
  });
});
