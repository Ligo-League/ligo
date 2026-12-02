import { orgSettingsSchema, schema } from '@ligo/db';
import { and, eq, isNull } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { leagueDatabase, TEST_GUILD, TEST_STAFF_ROLE } from '../testing.ts';
import { addSeasonPlayer, handOverTeam, handoverTeams } from './handover.ts';
import { listTeamStaff, setTeamOwner } from './team-staff.ts';

// Season 3's handover, temporary (maintainer, 1 December 2026): staff give each team and its club
// to its real owner from Discord, and the owner adds the players to the team's Season 3 roster
// with one command, without the invitation link or the mercato. Removed for Season 4, when teams
// make their own rosters on the website.

const { auditLog, rosterEntry, rosterPlayer } = schema;
const STAFF = {
  guildId: TEST_GUILD,
  user: { id: '222222222222222222', displayName: 'Léa Staff' },
  memberRoleIds: [TEST_STAFF_ROLE],
};
const OWNER = { id: '700000000000000001', displayName: 'Ana' };
const asOwner = { guildId: TEST_GUILD, user: OWNER, memberRoleIds: [] };
const player = (n: number) => ({
  id: `71000000000000000${String(n)}`,
  displayName: `P${String(n)}`,
});

/** The test league, with Ana as Alpha Esport's owner (team 1). */
function league() {
  const db = leagueDatabase();
  const handed = setTeamOwner(db, STAFF, { teamId: 1, member: OWNER }, 1000);
  if (!handed.ok) throw new Error(handed.error);
  const entries = (teamId: number) =>
    db
      .select()
      .from(rosterEntry)
      .where(and(eq(rosterEntry.teamId, teamId), isNull(rosterEntry.validTo)))
      .all();
  return { db, entries };
}

describe('addSeasonPlayer', () => {
  it("lets the team's owner add a player to its roster of the season, audited", () => {
    const { db, entries } = league();
    const before = entries(1).length;
    const reply = addSeasonPlayer(db, asOwner, { teamId: 1, member: player(1), role: 'sub' }, 2000);
    expect(reply).toMatchObject({ ok: true, team: { teamId: 1 } });
    const added = entries(1).at(-1);
    expect(entries(1)).toHaveLength(before + 1);
    expect(added).toMatchObject({ role: 'sub', captain: false, validFrom: 2000 });
    // On the team's own list of players too.
    expect(
      db
        .select()
        .from(rosterPlayer)
        .where(eq(rosterPlayer.playerId, added?.playerId ?? 0))
        .get(),
    ).toMatchObject({ teamId: 1, leftAt: null });
    expect(db.select().from(auditLog).all().at(-1)).toMatchObject({
      action: 'roster.add_direct',
      entity: 'team',
      entityId: '1',
    });
  });

  it('lets league staff add a player to any team', () => {
    const { db } = league();
    expect(
      addSeasonPlayer(db, STAFF, { teamId: 2, member: player(2), role: 'player' }, 2000),
    ).toMatchObject({ ok: true });
  });

  it("refuses who is neither the team's official nor staff", () => {
    const { db } = league();
    expect(
      addSeasonPlayer(db, asOwner, { teamId: 2, member: player(1), role: 'player' }, 2000),
    ).toEqual({ ok: false, error: 'not_allowed' });
  });

  it('refuses a player already on this roster or on another team of the season', () => {
    const { db } = league();
    addSeasonPlayer(db, asOwner, { teamId: 1, member: player(1), role: 'player' }, 2000);
    expect(
      addSeasonPlayer(db, asOwner, { teamId: 1, member: player(1), role: 'sub' }, 3000),
    ).toEqual({ ok: false, error: 'already_on_roster' });
    expect(
      addSeasonPlayer(db, STAFF, { teamId: 2, member: player(1), role: 'player' }, 3000),
    ).toEqual({ ok: false, error: 'on_other_team' });
  });

  it("refuses a roster already full (the league's starters and substitutes)", () => {
    const { db, entries } = league();
    let n = 1;
    while (entries(1).length < 7) {
      addSeasonPlayer(db, asOwner, { teamId: 1, member: player(n), role: 'sub' }, 2000);
      n += 1;
    }
    expect(
      addSeasonPlayer(db, asOwner, { teamId: 1, member: player(n), role: 'sub' }, 2000),
    ).toEqual({ ok: false, error: 'roster_full', max: 7 });
  });
});

describe('handOverTeam', () => {
  /** A team of the organisation with no place in the season, such as one invited to the cup. */
  function outsider(db: ReturnType<typeof leagueDatabase>, orgId = 1) {
    const club = db
      .insert(schema.club)
      .values({ orgId, name: 'Zulu Club', slug: 'zulu-club', colorsJson: [], socialsJson: [] })
      .returning()
      .get();
    return db
      .insert(schema.team)
      .values({ orgId, clubId: club.id, title: 'r6', name: 'Zulu', tag: 'ZUL', slug: 'zulu' })
      .returning()
      .get().id;
  }

  it('hands over a team of the season, audited on its club', () => {
    const db = leagueDatabase();
    expect(handOverTeam(db, STAFF, { teamId: 1, member: OWNER }, 1000)).toMatchObject({
      ok: true,
      team: { teamId: 1, name: 'Alpha Esport' },
    });
    expect(listTeamStaff(db, 1)).toMatchObject([{ displayName: 'Ana', role: 'owner' }]);
    const audited = db.select().from(auditLog).all();
    expect(audited.filter((row) => row.action === 'team.owner.set')).toMatchObject([
      { action: 'team.owner.set', entity: 'club', at: 1000 },
    ]);
  });

  it('hands over a team of the organisation outside the season, such as a cup team', () => {
    const db = leagueDatabase();
    const zulu = outsider(db);
    expect(handOverTeam(db, STAFF, { teamId: zulu, member: OWNER }, 1000)).toMatchObject({
      ok: true,
      team: { teamId: zulu, name: 'Zulu' },
    });
    expect(listTeamStaff(db, zulu)).toMatchObject([{ displayName: 'Ana', role: 'owner' }]);
  });

  it('works without a season', () => {
    const db = leagueDatabase();
    db.update(schema.season).set({ status: 'closed' }).run();
    expect(handOverTeam(db, STAFF, { teamId: 1, member: OWNER }, 1000).ok).toBe(true);
  });

  it('refuses non-staff, and a team of another organisation like an unknown one', () => {
    const db = leagueDatabase();
    const other = db
      .insert(schema.org)
      .values({ name: 'Benelux', slug: 'benelux', settingsJson: orgSettingsSchema.parse({}) })
      .returning()
      .get();
    const foreign = outsider(db, other.id);
    const before = db.$client.serialize().toString('base64');
    expect(handOverTeam(db, asOwner, { teamId: 1, member: OWNER }, 1000)).toEqual({
      ok: false,
      error: 'not_staff',
    });
    expect(handOverTeam(db, STAFF, { teamId: foreign, member: OWNER }, 1000)).toEqual({
      ok: false,
      error: 'team_not_found',
    });
    expect(handOverTeam(db, STAFF, { teamId: 99, member: OWNER }, 1000)).toEqual({
      ok: false,
      error: 'team_not_found',
    });
    expect(db.$client.serialize().toString('base64')).toBe(before);
  });

  it('refuses to make the owner owner again', () => {
    const db = leagueDatabase();
    handOverTeam(db, STAFF, { teamId: 1, member: OWNER }, 1000);
    expect(handOverTeam(db, STAFF, { teamId: 1, member: OWNER }, 2000)).toEqual({
      ok: false,
      error: 'already_on_team',
    });
  });

  it("offers staff every team of the organisation, the season's first with their division", () => {
    const db = leagueDatabase();
    outsider(db);
    const teams = handoverTeams(db, STAFF, '', 25);
    expect(teams.map((team) => [team.tag, team.division])).toEqual([
      ['ALP', 'Ligue 1'],
      ['BRV', 'Ligue 1'],
      ['CHA', 'Ligue 1'],
      ['XRA', 'Ligue 2'],
      ['YAN', 'Ligue 2'],
      ['ZUL', null],
    ]);
    expect(handoverTeams(db, STAFF, 'zu', 25).map((team) => team.tag)).toEqual(['ZUL']);
    expect(handoverTeams(db, asOwner, '', 25)).toEqual([]);
  });
});
