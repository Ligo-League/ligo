import { DEFAULT_VETO, discordSettingsSchema } from '@ligo/core';
import { schema } from '@ligo/db';
import { VALORANT_VETO_FORMATS } from '@ligo/titles';
import { and, eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { fakeAssetStore } from '../assets/store.ts';
import { leagueDatabase } from '../testing.ts';
import {
  competitionAdmin,
  createCompetition,
  GENERAL_FIELDS,
  setCompetitionLogo,
  updateCompetitionGeneral,
} from './admin-competitions.ts';
import { pngForTests } from './logo.ts';
import { createOrg } from './orgs.ts';
import { ensurePlayer } from './players.ts';

// Competitions in the admin panel (phase 3h; design doc section 7, M-20): the organisation's
// owner creates them; the owner and the competition's staff change its general settings.

const NOW = 1_800_000_000_000;
const OWNER = { discordUserId: '994597181476569170', playerId: 0 };
const STAFFER = { discordUserId: '222222222222222222', playerId: 0 };

function league() {
  const db = leagueDatabase();
  const owner = {
    ...OWNER,
    playerId: ensurePlayer(
      db,
      { orgId: 1, discordUserId: OWNER.discordUserId, displayName: 'Owner' },
      1,
    ).id,
  };
  const lfr = db.select().from(schema.competition).get();
  if (!lfr) throw new Error('LFR is seeded');
  const create = (values: Partial<Parameters<typeof createCompetition>[3]> = {}) =>
    createCompetition(
      db,
      owner,
      'mlb-group',
      { title: 'valorant', name: 'LFV', slug: 'lfv', participantMode: 'team', ...values },
      NOW,
    );
  /** The general form as the page fills it from the current settings, with some changes. */
  const form = (changes: Record<string, string> = {}): Record<string, string> => ({
    name: 'LFR',
    'ruleset.result_validation': 'opponent',
    'ruleset.slot_team_change': 'after_regular_season',
    'scheduling.time_zone': 'Europe/Paris',
    'scheduling.rounds_per_week': '1',
    'scheduling.extension_weeks': '1',
    'scheduling.auto_slot.weekday': '7',
    'scheduling.auto_slot.time': '21:00',
    'ruleset.requests.approval.team_owner': 'staff',
    'ruleset.requests.approval.team_member_add': 'staff',
    'ruleset.requests.approval.team_member_remove': 'auto',
    'ruleset.requests.approval.roster_move': 'staff',
    'ruleset.requests.answer_within_hours': '24',
    'ruleset.requests.remind_before_hours': '6',
    'ruleset.team_roles.managers_max': '3',
    'ruleset.team_roles.coaches_max': '1',
    'ruleset.discord.team_role_template': '{name}',
    'ruleset.discord.team_roles_mentionable': 'on',
    'ruleset.discord.team_roles_remove_members': 'on',
    'ruleset.discord.open_days_before_week': '2',
    'ruleset.discord.archive_hours_after_result': '48',
    'ruleset.discord.channel_template': 'w{week}-{tagA}-{tagB}',
    'ruleset.discord.category_template': '{division} · Semaine {week}',
    'ruleset.discord.archive_category_template': 'Archives · {division}',
    'ruleset.discord.cup_channel_template': '{round}-{tagA}-{tagB}',
    'ruleset.discord.cup_category_template': 'Coupe · {round}',
    'ruleset.discord.cup_archive_category_template': 'Archives · Coupe',
    'ruleset.discord.team_channels': 'on',
    'ruleset.discord.team_channel_template': '{tag}',
    'ruleset.discord.team_category_template': 'Équipes · {division}',
    'ruleset.discord.team_cup_category_template': 'Équipes · Coupe',
    'ruleset.discord.team_archive_category_template': 'Archives · Équipes',
    'ruleset.discord.league_roles_mentionable': 'on',
    'ruleset.discord.league_roles.division.on': 'on',
    'ruleset.discord.league_roles.division.name': 'Équipes {division}',
    'ruleset.discord.league_roles.division.colors': '#3498db #607d8b',
    ...Object.fromEntries(
      (
        [
          ['cup', 'Équipes Coupe', '#f1c40f'],
          ['captain', 'Capitaines', '#1abc9c'],
          ['owner', 'Propriétaires', '#9b59b6'],
          ['team_staff', 'Staff Équipe', '#ffffff'],
        ] as const
      ).flatMap(([role, name, color]) => [
        [`ruleset.discord.league_roles.${role}.on`, 'on'],
        [`ruleset.discord.league_roles.${role}.name`, name],
        [`ruleset.discord.league_roles.${role}.color`, color],
      ]),
    ),
    'ruleset.moss.remind_after_hours': '0',
    'ruleset.moss.remind_every_hours': '12',
    'ruleset.moss.reminders_max': '3',
    'ruleset.moss.remind_missing_replays': 'on',
    'theme.strip_left': '#14306b',
    'theme.strip_middle': '#e6e8ea',
    'theme.strip_right': '#d3263a',
    ...changes,
  });
  const reload = () =>
    db.select().from(schema.competition).where(eq(schema.competition.id, lfr.id)).get();
  return { db, owner, lfr, create, form, reload };
}

describe('creating a competition', () => {
  it('is for the organisation’s owner, with the game’s defaults, audited', () => {
    const { db, create } = league();
    expect(create()).toEqual({ ok: true, slug: 'lfv' });
    const row = db
      .select()
      .from(schema.competition)
      .where(and(eq(schema.competition.orgId, 1), eq(schema.competition.slug, 'lfv')))
      .get();
    expect(row).toMatchObject({
      title: 'valorant',
      name: 'LFV',
      participantMode: 'team',
      // Valorant's own defaults: first to 13, won by 2, and the VCT's bans (section 12).
      rulesetJson: {
        result_validation: 'staff',
        game_score: { win_at: 13, overtime_rounds: 2 },
        veto: { formats: VALORANT_VETO_FORMATS },
      },
      pointsJson: { outcomes: { win: 3, loss: 0 } },
      tiebreakJson: { criteria: ['points', 'diff'], unresolved_tie: 'shared' },
      schedulingJson: { rounds_per_week: 1, time_zone: 'Europe/Paris' },
    });
    expect(create({ title: 'r6', slug: 'lfr2' })).toEqual({ ok: true, slug: 'lfr2' });
    expect(
      db.select().from(schema.competition).where(eq(schema.competition.slug, 'lfr2')).get()
        ?.rulesetJson.game_score,
    ).toEqual({ win_at: 7, overtime_rounds: 3 });
    // R6 keeps core's own sequences (BLAST).
    expect(
      db.select().from(schema.competition).where(eq(schema.competition.slug, 'lfr2')).get()
        ?.rulesetJson.veto.formats,
    ).toEqual(DEFAULT_VETO.formats);
    expect(db.select().from(schema.auditLog).all().at(-1)).toMatchObject({
      action: 'competition.create',
      afterJson: { title: 'r6', name: 'LFV', slug: 'lfr2' },
    });
  });

  it('refuses another owner, a slug taken or reserved, and an unknown game or mode', () => {
    const { db, create } = league();
    const zoe = {
      discordUserId: '700000000000000031',
      playerId: ensurePlayer(
        db,
        { orgId: 1, discordUserId: '700000000000000031', displayName: 'Zoé' },
        1,
      ).id,
    };
    expect(
      createCompetition(
        db,
        zoe,
        'mlb-group',
        { title: 'r6', name: 'X', slug: 'x', participantMode: 'team' },
        NOW,
      ),
    ).toEqual({ ok: false, error: 'not_owner' });
    createOrg(
      db,
      zoe,
      { name: 'Zoé League', slug: '', locale: 'fr', description: '' },
      { managesAServer: true },
      NOW,
    );
    // Another organisation may use LFR's slug.
    expect(
      createCompetition(
        db,
        zoe,
        'zoe-league',
        { title: 'r6', name: 'LFR', slug: 'lfr', participantMode: 'team' },
        NOW,
      ),
    ).toEqual({ ok: true, slug: 'lfr' });
    expect(create({ slug: 'lfr' })).toEqual({ ok: false, errors: { slug: 'taken' } });
    expect(create({ slug: 'new' })).toEqual({ ok: false, errors: { slug: 'reserved' } });
    expect(create({ title: 'chess', participantMode: 'solo' })).toEqual({
      ok: false,
      errors: { title: 'invalid', participantMode: 'invalid' },
    });
  });
});

describe('a competition’s general settings', () => {
  it('open for the organisation’s owner and the competition’s staff only', () => {
    const { db, owner, lfr } = league();
    expect(competitionAdmin(db, owner, 'mlb-group', 'lfr', [])).toMatchObject({
      ok: true,
      owner: true,
      competition: { id: lfr.id, name: 'LFR', title: 'r6' },
      values: { 'ruleset.result_validation': 'opponent', 'scheduling.auto_slot.time': '21:00' },
      seasons: [{ name: 'Saison 3', startsOn: '2026-10-19', status: 'active' }],
    });
    expect(competitionAdmin(db, STAFFER, 'mlb-group', 'lfr', [lfr.id])).toMatchObject({
      ok: true,
      owner: false,
    });
    expect(competitionAdmin(db, STAFFER, 'mlb-group', 'lfr', [])).toEqual({
      ok: false,
      error: 'not_allowed',
    });
    expect(competitionAdmin(db, owner, 'mlb-group', 'nope', [])).toEqual({
      ok: false,
      error: 'not_found',
    });
    expect(GENERAL_FIELDS.map((field) => field.path)).toContain('scheduling.time_zone');
  });

  it('saves the changes, keeps every other setting, and audits it', () => {
    const { db, owner, lfr, form, reload } = league();
    const before = reload();
    const reply = updateCompetitionGeneral(
      db,
      owner,
      { orgSlug: 'mlb-group', compSlug: 'lfr', staffIds: [] },
      form({
        name: 'Ligue Française R6',
        'ruleset.result_validation': 'staff',
        'scheduling.auto_slot.weekday': '',
        'ruleset.requests.remind_before_hours': '',
      }),
      NOW,
    );
    expect(reply).toEqual({ ok: true });
    const after = reload();
    expect(after).toMatchObject({
      name: 'Ligue Française R6',
      rulesetJson: {
        result_validation: 'staff',
        requests: { remind_before_hours: null },
        // Not on this form: unchanged.
        mercato: before?.rulesetJson.mercato,
      },
      schedulingJson: { auto_slot: null },
      pointsJson: before?.pointsJson,
    });
    expect(db.select().from(schema.auditLog).all().at(-1)).toMatchObject({
      action: 'competition.settings',
      entity: 'competition',
      entityId: String(lfr.id),
      beforeJson: { name: 'LFR' },
      afterJson: { name: 'Ligue Française R6' },
    });
  });

  it('refuses what the settings cannot hold, field by field, and saves nothing', () => {
    const { db, owner, form, reload } = league();
    const before = reload();
    expect(
      updateCompetitionGeneral(
        db,
        owner,
        { orgSlug: 'mlb-group', compSlug: 'lfr', staffIds: [] },
        form({
          'scheduling.time_zone': 'Mars/Olympus',
          'scheduling.extension_weeks': '9',
          'ruleset.requests.answer_within_hours': '4',
          'ruleset.requests.remind_before_hours': '6',
          name: 'X',
        }),
        NOW,
      ),
    ).toEqual({
      ok: false,
      error: 'invalid',
      errors: {
        name: 'invalid',
        'scheduling.time_zone': 'invalid',
        'scheduling.extension_weeks': 'invalid',
        // The reminder must come before the deadline: a rule across two fields.
        'ruleset.requests': 'invalid',
      },
    });
    expect(reload()).toEqual(before);
  });

  it('turns server management on, with the league’s own names and delays', () => {
    const { db, owner, form, reload } = league();
    const key = { orgSlug: 'mlb-group', compSlug: 'lfr', staffIds: [] };
    expect(
      updateCompetitionGeneral(
        db,
        owner,
        key,
        form({
          'ruleset.discord.manage': 'on',
          'ruleset.discord.channel_template': '{tagA}-{tagB}',
          'ruleset.discord.category_template': 'Organisation {division}',
          'ruleset.discord.open_days_before_week': '3',
        }),
        NOW,
      ),
    ).toEqual({ ok: true });
    expect(reload()?.rulesetJson.discord).toEqual({
      ...discordSettingsSchema.parse({}),
      manage: true,
      open_days_before_week: 3,
      channel_template: '{tagA}-{tagB}',
      category_template: 'Organisation {division}',
    });
    // A placeholder a name may not use, and a delay out of range, are refused on their field.
    expect(
      updateCompetitionGeneral(
        db,
        owner,
        key,
        form({
          'ruleset.discord.archive_category_template': 'Archives {week}',
          'ruleset.discord.archive_hours_after_result': '1000',
        }),
        NOW,
      ),
    ).toEqual({
      ok: false,
      error: 'invalid',
      errors: {
        'ruleset.discord.archive_category_template': 'invalid',
        'ruleset.discord.archive_hours_after_result': 'invalid',
      },
    });
  });
});

// League roles and team channels (M-69): staff name, colour or turn off each one.
describe('a competition’s league roles and team channels', () => {
  const KEY = { orgSlug: 'mlb-group', compSlug: 'lfr', staffIds: [] };

  it('are shown with their defaults, and saved as typed, colours in lower case', () => {
    const { db, owner, form, reload } = league();
    expect(competitionAdmin(db, owner, 'mlb-group', 'lfr', [])).toMatchObject({
      values: {
        'ruleset.discord.team_channels': 'true',
        'ruleset.discord.league_roles.division.colors': '#3498db #607d8b',
        'ruleset.discord.league_roles.captain.name': 'Capitaines',
        'ruleset.discord.league_roles.owner.color': '#9b59b6',
      },
    });
    const changes = {
      'ruleset.discord.team_channels': '',
      'ruleset.discord.team_channel_template': 'équipe-{tag}',
      'ruleset.discord.league_roles.division.colors': '#FF0000, #00ff00',
      'ruleset.discord.league_roles.cup.name': 'Coupe de France',
      'ruleset.discord.league_roles.captain.on': '',
      'ruleset.discord.league_roles.owner.color': '',
    };
    expect(updateCompetitionGeneral(db, owner, KEY, form(changes), NOW)).toEqual({ ok: true });
    const discord = reload()?.rulesetJson.discord;
    expect(discord).toMatchObject({ team_channels: false, team_channel_template: 'équipe-{tag}' });
    expect(discord?.league_roles).toEqual({
      division: { on: true, name: 'Équipes {division}', colors: ['#ff0000', '#00ff00'] },
      cup: { on: true, name: 'Coupe de France', color: '#f1c40f' },
      captain: { on: false, name: 'Capitaines', color: '#1abc9c' },
      owner: { on: true, name: 'Propriétaires', color: null },
      team_staff: { on: true, name: 'Staff Équipe', color: '#ffffff' },
      // Off and unnamed until staff turn it on.
      caster: { on: false, name: '', color: null },
    });
  });

  it('refuses a colour or a name it cannot use, on its field', () => {
    const { db, owner, form } = league();
    expect(
      updateCompetitionGeneral(
        db,
        owner,
        KEY,
        form({
          'ruleset.discord.league_roles.team_staff.color': 'blanc',
          'ruleset.discord.league_roles.division.name': 'Équipes {tag}',
          'ruleset.discord.team_category_template': 'Équipes · {week}',
        }),
        NOW,
      ),
    ).toEqual({
      ok: false,
      error: 'invalid',
      errors: {
        'ruleset.discord.league_roles.team_staff.color': 'invalid',
        'ruleset.discord.league_roles.division.name': 'invalid',
        'ruleset.discord.team_category_template': 'invalid',
      },
    });
  });
});

describe('a competition’s images', () => {
  const STRIP = { strip_left: '#14306b', strip_middle: '#e6e8ea', strip_right: '#d3263a' };
  const KEY = { orgSlug: 'mlb-group', compSlug: 'lfr', staffIds: [] };

  it('shows each team’s cup seed on match pictures when staff turn it on', () => {
    const { db, owner, form, reload } = league();
    const save = (changes: Record<string, string>) =>
      updateCompetitionGeneral(db, owner, KEY, form(changes), NOW);
    expect(competitionAdmin(db, owner, 'mlb-group', 'lfr', [])).toMatchObject({
      values: { 'theme.seed_line': '' },
    });
    expect(save({ 'theme.seed_line': 'on' })).toEqual({ ok: true });
    expect(reload()?.themeJson).toEqual({ seed_line: true, ...STRIP });
    expect(competitionAdmin(db, owner, 'mlb-group', 'lfr', [])).toMatchObject({
      values: { 'theme.seed_line': 'true' },
    });
    // An unticked box sends nothing.
    expect(save({})).toEqual({ ok: true });
    expect(reload()?.themeJson).toEqual({ seed_line: false, ...STRIP });
  });

  it('sets the MOSS reminders, refusing what they cannot hold (M-66)', () => {
    const { db, owner, reload, form } = league();
    expect(competitionAdmin(db, owner, 'mlb-group', 'lfr', [])).toMatchObject({
      values: {
        'ruleset.moss.remind_every_hours': '12',
        'ruleset.moss.reminders_max': '3',
        'ruleset.moss.remind_missing_replays': 'true',
      },
    });
    const save = (changes: Record<string, string>) =>
      updateCompetitionGeneral(db, owner, KEY, form(changes), NOW);
    expect(
      save({ 'ruleset.moss.remind_every_hours': '24', 'ruleset.moss.remind_older_results': 'on' }),
    ).toEqual({ ok: true });
    expect(reload()?.rulesetJson.moss).toMatchObject({
      remind_every_hours: 24,
      reminders_max: 3,
      remind_older_results: true,
    });
    expect(save({ 'ruleset.moss.remind_every_hours': '0' })).toMatchObject({
      errors: { 'ruleset.moss.remind_every_hours': 'invalid' },
    });
  });

  it('sets the three colours of the pictures’ strip, the stream’s until staff change them', () => {
    const { db, owner, reload, form } = league();
    const shown = () => competitionAdmin(db, owner, 'mlb-group', 'lfr', []);
    expect(shown()).toMatchObject({ values: { 'theme.strip_left': STRIP.strip_left } });
    const save = (changes: Record<string, string>) =>
      updateCompetitionGeneral(db, owner, KEY, form(changes), NOW);
    expect(save({ 'theme.strip_left': '#F2A900' })).toEqual({ ok: true });
    expect(reload()?.themeJson).toMatchObject({ ...STRIP, strip_left: '#f2a900' });
    expect(save({ 'theme.strip_left': 'red' })).toMatchObject({
      errors: { 'theme.strip_left': 'invalid' },
    });
    expect(reload()?.themeJson.strip_left).toBe('#f2a900');
  });

  it('still reads a theme stored when the pictures were light or dark, and keeps it', () => {
    const { db, owner, reload, form } = league();
    db.update(schema.competition)
      .set({ themeJson: { look: 'dark' } })
      .run();
    expect(updateCompetitionGeneral(db, owner, KEY, form({}), NOW)).toEqual({ ok: true });
    expect(reload()?.themeJson).toMatchObject({ look: 'dark', ...STRIP });
  });

  it('keeps the league’s logo square in the asset store, audited, and takes it away', async () => {
    const { db, owner, lfr, reload } = league();
    const assets = fakeAssetStore();
    const png = pngForTests({ width: 256, height: 256, colorType: 6 });
    expect(await setCompetitionLogo(db, assets, owner, KEY, png, NOW)).toEqual({ ok: true });
    const key = reload()?.logoKey ?? '';
    expect(key).toMatch(new RegExp(`^logos/competition-${String(lfr.id)}-[0-9a-f]{8}\\.png$`));
    expect(Object.keys(assets.files)).toEqual([key]);
    expect(competitionAdmin(db, owner, 'mlb-group', 'lfr', [])).toMatchObject({
      competition: { logoKey: key },
    });
    expect(db.select().from(schema.auditLog).all().at(-1)).toMatchObject({
      action: 'competition.logo',
      entity: 'competition',
      entityId: String(lfr.id),
      beforeJson: { logoKey: null },
      afterJson: { logoKey: key },
    });
    expect(await setCompetitionLogo(db, assets, owner, KEY, null, NOW)).toEqual({ ok: true });
    expect(reload()?.logoKey).toBeNull();
    expect(db.select().from(schema.auditLog).all().at(-1)).toMatchObject({
      action: 'competition.logo',
      afterJson: { logoKey: null },
    });
  });

  it('refuses the logo of someone not staff, and a file that is not a transparent PNG', async () => {
    const { db, owner, lfr, reload } = league();
    const assets = fakeAssetStore();
    const png = pngForTests({ width: 256, height: 256, colorType: 6 });
    const staffer = {
      ...STAFFER,
      playerId: ensurePlayer(
        db,
        { orgId: 1, discordUserId: STAFFER.discordUserId, displayName: 'Staff' },
        1,
      ).id,
    };
    expect(await setCompetitionLogo(db, assets, staffer, KEY, png, NOW)).toEqual({
      ok: false,
      error: 'not_allowed',
    });
    expect(
      await setCompetitionLogo(db, assets, staffer, { ...KEY, staffIds: [lfr.id] }, png, NOW),
    ).toEqual({ ok: true });
    const opaque = pngForTests({ width: 256, height: 256, colorType: 2 });
    expect(await setCompetitionLogo(db, assets, owner, KEY, opaque, NOW)).toEqual({
      ok: false,
      error: 'logo_not_transparent',
    });
    expect(
      await setCompetitionLogo(db, assets, owner, KEY, new Uint8Array([1, 2, 3]), NOW),
    ).toEqual({ ok: false, error: 'invalid_logo' });
    // The refused files changed nothing.
    expect(reload()?.logoKey).toMatch(/^logos\/competition-/);
  });
});
