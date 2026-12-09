import { schema, type Db } from '@ligo/db';
import { addRosterPlayers } from '@ligo/db/testing';
import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import type { Actor } from '../services/permissions.ts';
import { setTeamOwner } from '../services/team-staff.ts';
import { leagueDatabase, requireMoss, TEST_GUILD, TEST_STAFF_ROLE } from '../testing.ts';
import { ANA, testSite } from './testing.ts';

// The players of a match (M-47, maintainer 24 November 2026): where MOSS files come from the
// lineup (the default), the team's officials say who plays, its starters by default, until the
// result is reported. Match 3 is Bravo (Ana's) v Charlie, still to play.

const STAFF: Actor = {
  guildId: TEST_GUILD,
  user: { id: '222222222222222222', displayName: 'Léa Staff' },
  memberRoleIds: [TEST_STAFF_ROLE],
};

const fromLineup = (db: Db) => {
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
};

const LEA = { id: '222222222222222222', displayName: 'Léa Staff' };

async function setup(code?: string) {
  const db = leagueDatabase();
  requireMoss(db);
  fromLineup(db);
  setTeamOwner(db, STAFF, { teamId: 2, member: ANA }, 100);
  const season = db.select().from(schema.season).where(eq(schema.season.name, 'Saison 3')).get();
  addRosterPlayers(db, season?.id ?? 0, 2, 'b');
  const site = testSite({ db, users: { 'code-lea': LEA } });
  if (code) site.setRoles([TEST_STAFF_ROLE], LEA.id);
  await site.logIn('/matches/3', code);
  const ids = db
    .select({ id: schema.player.id, slug: schema.player.slug })
    .from(schema.player)
    .all()
    .filter((p) => /^b\d$/.test(p.slug));
  return { ...site, ids, seasonId: season?.id ?? 0 };
}

describe('the players of a match', () => {
  it('shows a team’s officials its starters, ticked, and saves another five', async () => {
    const { request, post, ids, db } = await setup();
    const page = await (await request('/matches/3')).text();
    expect(page).toContain('Joueurs de ce match');
    expect(page).toContain(`name="player_${String(ids[0]?.id)}"`);
    expect(page).toContain('checked');
    const fields = Object.fromEntries(ids.map((p) => [`player_${String(p.id)}`, 'on']));
    const saved = await post('/matches/3/lineup/a', fields);
    expect(saved.headers.get('location')).toBe('/matches/3?lineup=done#lineup');
    expect(db.select().from(schema.lineupMember).all()).toHaveLength(5);
    const few = await post('/matches/3/lineup/a', { [`player_${String(ids[0]?.id)}`]: 'on' });
    expect(few.headers.get('location')).toBe('/matches/3?lineup_error=too_few#lineup');
  });

  it('lets staff name a player who joined the roster after the match (M-64)', async () => {
    const late = (db: Db, seasonId: number) => {
      const org = db.select().from(schema.org).get();
      const player = db
        .insert(schema.player)
        .values({ orgId: org?.id ?? 0, slug: 'tard', displayName: 'Tard', createdAt: 0 })
        .returning()
        .get();
      db.insert(schema.rosterEntry)
        .values({
          seasonId,
          teamId: 2,
          playerId: player.id,
          role: 'player',
          validFrom: Number.MAX_SAFE_INTEGER,
        })
        .run();
      return `player_${String(player.id)}`;
    };
    // The team itself cannot.
    const team = await setup();
    const field = late(team.db, team.seasonId);
    expect(await (await team.request('/matches/3')).text()).not.toContain(field);
    const refused = await team.post('/matches/3/lineup/a', { [field]: 'on' });
    expect(refused.headers.get('location')).toContain('lineup_error=not_on_roster');

    const staff = await setup('code-lea');
    const staffField = late(staff.db, staff.seasonId);
    staff.db.update(schema.match).set({ status: 'confirmed' }).run();
    const page = await (await staff.request('/matches/3')).text();
    expect(page).toContain(staffField);
    expect(page).toContain('pas dans l&#39;effectif le jour du match');
    const saved = await staff.post('/matches/3/lineup/a', {
      [staffField]: 'on',
      ...Object.fromEntries(
        staff.ids.slice(1).map((p) => [`player_${String(p.id)}`, 'on'] as const),
      ),
    });
    expect(saved.headers.get('location')).toBe('/matches/3?lineup=done#lineup');
    const named = staff.db
      .select({ name: schema.player.displayName })
      .from(schema.lineupMember)
      .innerJoin(schema.player, eq(schema.lineupMember.playerId, schema.player.id))
      .all()
      .map((row) => row.name);
    expect(named.sort()).toEqual(['Tard', 'b2', 'b3', 'b4', 'b5']);
  });

  it('does not let a team name the other team’s players', async () => {
    const { post } = await setup();
    expect((await post('/matches/3/lineup/b', {})).status).toBe(403);
  });
});
