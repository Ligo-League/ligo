import { describe, expect, it } from 'vitest';
import { leagueRolePlan, type LeagueRoleHolders } from './league-roles.ts';
import { discordSettingsSchema } from './settings.ts';

// League roles (M-69, maintainer, 12 December 2026): besides the team roles, a role per
// division, the cup's, the captains', the owners' and the team staff's, each named and coloured
// by staff, so staff can mention each group.

const ALICE = '700000000000000001';
const BOB = '700000000000000002';
const CAROL = '700000000000000003';

const holders = (cup: readonly string[] | null = [ALICE]): LeagueRoleHolders => ({
  divisions: [
    { group: '1', level: 1, name: 'Ligue 1', members: [ALICE] },
    { group: '2', level: 2, name: 'Ligue 2', members: [BOB, CAROL] },
  ],
  cup,
  captain: [ALICE, BOB],
  owner: [CAROL],
  team_staff: [CAROL],
  caster: [],
});

const settings = (discord: Record<string, unknown> = {}) => discordSettingsSchema.parse(discord);

describe('leagueRolePlan', () => {
  it('wants LFR’s roles with the defaults, named after its divisions', () => {
    expect(leagueRolePlan(holders(), settings())).toEqual([
      {
        kind: 'league_role',
        key: 'division:1',
        name: 'Équipes Ligue 1',
        color: 0x3498db,
        mentionable: true,
        members: [ALICE],
      },
      {
        kind: 'league_role',
        key: 'division:2',
        name: 'Équipes Ligue 2',
        color: 0x607d8b,
        mentionable: true,
        members: [BOB, CAROL],
      },
      {
        kind: 'league_role',
        key: 'cup',
        name: 'Équipes Coupe',
        color: 0xf1c40f,
        mentionable: true,
        members: [ALICE],
      },
      {
        kind: 'league_role',
        key: 'captain',
        name: 'Capitaines',
        color: 0x1abc9c,
        mentionable: true,
        members: [ALICE, BOB],
      },
      {
        kind: 'league_role',
        key: 'owner',
        name: 'Propriétaires',
        color: 0x9b59b6,
        mentionable: true,
        members: [CAROL],
      },
      {
        kind: 'league_role',
        key: 'team_staff',
        name: 'Staff Équipe',
        color: 0xffffff,
        mentionable: true,
        members: [CAROL],
      },
    ]);
  });

  it('has no cup role in a season without a cup', () => {
    const keys = leagueRolePlan(holders(null), settings()).map((role) => role.key);
    expect(keys).not.toContain('cup');
  });

  it('keeps the cup role, emptied, once the cup is over', () => {
    const cup = leagueRolePlan(holders([]), settings()).find((role) => role.key === 'cup');
    expect(cup?.members).toEqual([]);
  });

  it('leaves out the roles the league turns off', () => {
    const plan = leagueRolePlan(
      holders(),
      settings({ league_roles: { division: { on: false }, owner: { on: false } } }),
    );
    expect(plan.map((role) => role.key)).toEqual(['cup', 'captain', 'team_staff']);
  });

  it('creates the named caster role only when staff enable it', () => {
    expect(leagueRolePlan(holders(), settings()).map((role) => role.key)).not.toContain('caster');
    const caster = leagueRolePlan(
      { ...holders(), caster: [ALICE, CAROL] },
      settings({
        league_roles: { caster: { on: true, name: 'Castors LFR', color: null } },
      }),
    ).find((role) => role.key === 'caster');
    expect(caster).toEqual({
      kind: 'league_role',
      key: 'caster',
      name: 'Castors LFR',
      color: null,
      mentionable: true,
      members: [ALICE, CAROL],
    });
  });

  it('takes a division’s colour by its level, Discord’s default past the list, and no colour', () => {
    const plan = leagueRolePlan(
      holders(),
      settings({
        league_roles: { division: { colors: ['#ff0000'] }, captain: { color: null } },
        league_roles_mentionable: false,
      }),
    );
    expect(plan.map((role) => [role.key, role.color])).toEqual([
      ['division:1', 0xff0000],
      ['division:2', null],
      ['cup', 0xf1c40f],
      ['captain', null],
      ['owner', 0x9b59b6],
      ['team_staff', 0xffffff],
    ]);
    expect(plan.every((role) => !role.mentionable)).toBe(true);
  });

  it('keeps a role name within Discord’s rules', () => {
    const [division] = leagueRolePlan(
      { ...holders(), divisions: [{ group: '1', level: 1, name: 'x'.repeat(120), members: [] }] },
      settings({ league_roles: { division: { name: '  {division}  ' } } }),
    );
    expect(division?.name).toBe('x'.repeat(100));
  });
});
