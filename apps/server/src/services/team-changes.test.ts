import { schema, type Db } from '@ligo/db';
import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { leagueDatabase, TEST_GUILD, TEST_STAFF_ROLE } from '../testing.ts';
import { updateClubDetails } from './club-identity.ts';
import { excludeTeam, reinstateTeam } from './exclusions.ts';
import type { Actor } from './permissions.ts';
import { ensurePlayer } from './players.ts';
import { teamHistoryPage } from './site.ts';
import { changeSlotTeam } from './slot-team.ts';
import { updateTeamIdentity, updateTeamProfile } from './team-identity.ts';

// What changed about a team itself, in its public history: Bravo (team 2) of the test league,
// placed in Ligue 1 of Saison 3 without registering on Ligo.

const DAY = 86_400_000;
const NOW = 1_800_000_000_000;
const STAFF: Actor = {
  guildId: TEST_GUILD,
  user: { id: '222222222222222222', displayName: 'Léa Staff' },
  memberRoleIds: [TEST_STAFF_ROLE],
};
const PLACE = { division: 'Ligue 1', competition: 'LFR', season: 'Saison 3' };

function league() {
  const db = leagueDatabase();
  const owner = ensurePlayer(
    db,
    { orgId: 1, discordUserId: '994597181476569170', displayName: 'Group owner' },
    1,
  ).id;
  const by = { playerId: owner, staff: true };
  const bravo = db.select().from(schema.team).where(eq(schema.team.id, 2)).get();
  if (!bravo) throw new Error('no Bravo');
  const rename = (name: string, at: number, colors = bravo.colorsJson) => {
    const tag = db.select().from(schema.team).where(eq(schema.team.id, 2)).get()?.tag ?? '';
    const reply = updateTeamIdentity(db, by, 2, { name, tag, colors }, at);
    if (!reply.ok) throw new Error(reply.error);
  };
  const profile = (description: string, streamUrl: string, canStream: boolean, at: number) => {
    const reply = updateTeamProfile(db, by, 2, { description, streamUrl, canStream }, at);
    if (!reply.ok) throw new Error(reply.error);
  };
  return { db, by, owner, bravo, rename, profile };
}

const changes = (db: Db, slug = 'bravo') => {
  const page = teamHistoryPage(db, slug);
  if (!page.ok) throw new Error(page.error);
  return page.lines.map((line) => line.change);
};
const START = { kind: 'place', place: PLACE };

describe('the team’s own changes', () => {
  it('tells its first place from the season’s start, then each new name', () => {
    const { db, rename } = league();
    rename('Brava', NOW);
    rename('Delta', NOW + DAY);
    expect(changes(db, 'delta')).toEqual([
      { kind: 'name', before: 'Brava', after: 'Delta' },
      { kind: 'name', before: 'Bravo', after: 'Brava' },
      START,
    ]);
  });

  it('never shows an old description or stream address, only that it changed', () => {
    const { db, profile } = league();
    profile('Texte privé', 'https://twitch.tv/ancien', false, NOW);
    // The address is not on the page while the team does not stream.
    expect(changes(db)).toEqual([{ kind: 'description' }, START]);
    profile('Autre texte', 'https://twitch.tv/nouveau', true, NOW + DAY);
    const page = teamHistoryPage(db, 'bravo');
    expect(JSON.stringify(page)).not.toMatch(/Texte|twitch/);
    expect(changes(db).slice(0, 2)).toEqual([{ kind: 'description' }, { kind: 'stream' }]);
  });

  it('follows its club: its name always, its colours while the team has none', () => {
    const { db, by, bravo, rename } = league();
    const club = db.select().from(schema.club).where(eq(schema.club.id, bravo.clubId)).get();
    if (!club) throw new Error('no club');
    const edit = (name: string, colors: string[], at: number) => {
      const form = { name, city: '', legalStatus: '', socials: '', discordUrl: '', colors };
      const reply = updateClubDetails(db, by, club.id, form, at);
      if (!reply.ok) throw new Error(reply.error);
    };
    rename('Bravo', NOW, ['#101010', '#202020']);
    const settled = changes(db);
    edit(club.name, ['#FF0000', '#00FF00'], NOW + DAY);
    expect(changes(db)).toEqual(settled);
    rename('Bravo', NOW + 2 * DAY, null);
    edit('Bravo Club', ['#0000FF', '#00FF00'], NOW + 3 * DAY);
    expect(changes(db).slice(0, 2)).toEqual([
      { kind: 'club_name', before: club.name, after: 'Bravo Club' },
      { kind: 'colors' },
    ]);
  });

  it('tells an exclusion and a return, never why', () => {
    const { db } = league();
    excludeTeam(db, STAFF, { teamId: 2, reason: 'Motif privé' }, NOW);
    reinstateTeam(db, STAFF, { teamId: 2, reason: 'Motif privé' }, NOW + DAY);
    expect(changes(db)).toEqual([
      { kind: 'reinstated', place: PLACE },
      { kind: 'excluded', place: PLACE },
      START,
    ]);
    expect(JSON.stringify(teamHistoryPage(db, 'bravo'))).not.toContain('Motif');
  });

  it('tells both teams of a place that changed hands, and keeps an exclusion with its team', () => {
    const { db, owner } = league();
    const row = db.select().from(schema.competition).get();
    if (!row) throw new Error('no competition');
    db.update(schema.competition)
      .set({ rulesetJson: { ...row.rulesetJson, slot_team_change: 'any_time' } })
      .run();
    const zulu = db
      .insert(schema.team)
      .values({ orgId: 1, clubId: 1, title: 'r6', name: 'Zulu', tag: 'ZUL', slug: 'zulu' })
      .returning()
      .get();
    const place = db.select().from(schema.slot).where(eq(schema.slot.teamId, 2)).get();
    excludeTeam(db, STAFF, { teamId: 2, reason: 'x' }, NOW);
    reinstateTeam(db, STAFF, { teamId: 2, reason: 'x' }, NOW + DAY);
    expect(
      changeSlotTeam(
        db,
        { discordUserId: '994597181476569170', playerId: owner },
        { orgSlug: 'mlb-group', compSlug: 'lfr', seasonId: 1, staffIds: [] },
        { slotId: place?.id ?? 0, teamId: zulu.id, reason: 'Motif privé' },
        NOW + 2 * DAY,
      ),
    ).toMatchObject({ ok: true });
    expect(changes(db, 'zulu').filter((one) => !one.kind.startsWith('staff'))).toEqual([
      { kind: 'place_taken', place: PLACE, team: 'Bravo' },
    ]);
    expect(changes(db).map((one) => one.kind)).toEqual([
      'place_given',
      'reinstated',
      'excluded',
      'place',
    ]);
  });

  it('gives each line a key of its own', () => {
    const { db, rename, profile } = league();
    rename('Delta', NOW);
    profile('a', '', false, NOW);
    const page = teamHistoryPage(db, 'delta');
    const keys = page.ok ? page.lines.map((line) => line.key) : [];
    expect(new Set(keys).size).toBe(3);
  });
});
