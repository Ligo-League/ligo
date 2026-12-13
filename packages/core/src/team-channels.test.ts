import { describe, expect, it } from 'vitest';
import { discordSettingsSchema } from './settings.ts';
import {
  divisionGroup,
  teamChannelKey,
  teamChannelPlan,
  type ChannelTeam,
  type TeamChannelContext,
} from './team-channels.ts';

// Team channels (M-69, maintainer, 12 December 2026): one per team taking part in a season, cup
// included, which only the team's role and staff see. LFR's server: Ligue 1 and Ligue 2, a team
// invited to the cup alone, and a team that withdrew.

const GUILD = '900000000000000000';
const STAFF = '900000000000000001';
const L1_STAFF = '900000000000000010';
const BOT = '900000000000000002';

const OPEN = [
  'view_channel',
  'send_messages',
  'read_message_history',
  'attach_files',
  'embed_links',
];

const context = (settings: Partial<TeamChannelContext['settings']> = {}): TeamChannelContext => ({
  settings: { ...discordSettingsSchema.parse({}), ...settings },
  everyoneId: GUILD,
  staffRoleId: STAFF,
  botUserId: BOT,
});

const ligue1 = {
  kind: 'division' as const,
  group: '1',
  level: 1,
  prefix: 'L1',
  staffRoleId: L1_STAFF,
};
const ligue2 = { kind: 'division' as const, group: '2', level: 2, prefix: 'L2', staffRoleId: null };

const team = (teamId: number, tag: string, place: ChannelTeam['place']): ChannelTeam => ({
  teamId,
  name: `Team ${tag}`,
  tag,
  roleKey: `team:${String(teamId)}`,
  place,
});

const LFR: ChannelTeam[] = [
  team(4, 'RCK', { kind: 'gone' }),
  team(2, 'NTS', ligue2),
  team(1, 'GRD', ligue1),
  team(3, 'AR3', { kind: 'cup' }),
];

describe('teamChannelPlan', () => {
  it('puts each team in its division’s category, the cup’s, or the archive', () => {
    const plan = teamChannelPlan(LFR, context());
    expect(plan.categories).toEqual([
      { kind: 'team_category', key: 'division:1:1', name: 'Équipes · L1' },
      { kind: 'team_category', key: 'division:2:1', name: 'Équipes · L2' },
      { kind: 'team_category', key: 'cup:1', name: 'Équipes · Coupe' },
      { kind: 'team_category', key: 'archive:1', name: 'Archives · Équipes' },
    ]);
    expect(plan.channels.map((channel) => [channel.key, channel.name, channel.parent.key])).toEqual(
      [
        ['team:1', 'grd', 'division:1:1'],
        ['team:2', 'nts', 'division:2:1'],
        ['team:3', 'ar3', 'cup:1'],
        ['team:4', 'rck', 'archive:1'],
      ],
    );
    expect(plan.channels.every((channel) => channel.kind === 'team_channel')).toBe(true);
  });

  it('lets in only the team, the league’s staff, the division’s staff and the bot', () => {
    const [grd, nts, ar3] = teamChannelPlan(LFR, context()).channels;
    expect(grd?.overwrites).toEqual([
      { target: { role: { id: GUILD } }, allow: [], deny: ['view_channel'] },
      { target: { role: { key: 'team:1' } }, allow: OPEN, deny: [] },
      { target: { role: { id: STAFF } }, allow: OPEN, deny: [] },
      { target: { role: { id: L1_STAFF } }, allow: OPEN, deny: [] },
      { target: { member: BOT }, allow: [...OPEN, 'pin_messages'], deny: [] },
    ]);
    // No staff role of its own, or the cup's: the league's staff alone.
    for (const channel of [nts, ar3])
      expect(channel?.overwrites.map((overwrite) => overwrite.target)).toEqual([
        { role: { id: GUILD } },
        { role: { key: channel?.key } },
        { role: { id: STAFF } },
        { member: BOT },
      ]);
  });

  it('lets a division’s staff in once when it is the league’s staff role', () => {
    const teams = [team(1, 'GRD', { ...ligue1, staffRoleId: STAFF })];
    const [grd] = teamChannelPlan(teams, context()).channels;
    expect(grd?.overwrites.filter((overwrite) => 'role' in overwrite.target)).toHaveLength(3);
  });

  it('leaves a team that left read-only, and one without a role out of its channel', () => {
    const teams = [team(4, 'RCK', { kind: 'gone' }), { ...team(5, 'NEW', ligue2), roleKey: null }];
    const [rck, fresh] = teamChannelPlan(teams, context()).channels;
    expect(rck?.overwrites[1]).toEqual({
      target: { role: { key: 'team:4' } },
      allow: ['view_channel', 'read_message_history'],
      deny: ['send_messages'],
    });
    expect(fresh?.overwrites.map((overwrite) => overwrite.target)).toEqual([
      { role: { id: GUILD } },
      { role: { id: STAFF } },
      { member: BOT },
    ]);
  });

  it('follows the league’s names, and a channel name follows Discord’s rules', () => {
    const plan = teamChannelPlan(
      [{ ...team(1, 'GRD', ligue1), name: 'Greed Esport' }],
      context({
        team_channel_template: 'équipe {name}',
        team_category_template: '{division} — équipes',
      }),
    );
    expect(plan.channels[0]?.name).toBe('équipe-greed-esport');
    expect(plan.categories[0]?.name).toBe('L1 — équipes');
  });

  it('wants nothing when the league turns team channels off', () => {
    expect(teamChannelPlan(LFR, context({ team_channels: false }))).toEqual({
      categories: [],
      channels: [],
    });
  });

  it('adds a numbered category once 50 teams fill one, without moving the first 50', () => {
    const teams = Array.from({ length: 51 }, (_, index) =>
      team(index + 1, `T${String(index)}`, ligue1),
    );
    const plan = teamChannelPlan(teams, context());
    expect(plan.categories.map((category) => [category.key, category.name])).toEqual([
      ['division:1:1', 'Équipes · L1'],
      ['division:1:2', 'Équipes · L1 (2)'],
    ]);
    expect(plan.channels[49]?.parent.key).toBe('division:1:1');
    expect(plan.channels[50]?.parent.key).toBe('division:1:2');
  });
});

describe('divisionGroup', () => {
  it('is the division’s level, with its region when it has one, so it lasts from season to season', () => {
    expect(divisionGroup({ level: 1, region: null })).toBe('1');
    expect(divisionGroup({ level: 3, region: 'Sud' })).toBe('3:Sud');
  });

  it('keys a team’s channel by the team alone', () => {
    expect(teamChannelKey(12)).toBe('team:12');
  });
});
