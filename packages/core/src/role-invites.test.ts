import { describe, expect, it } from 'vitest';
import { roleInviteState, roleInviteTargets, type RoleHolder } from './role-invites.ts';

// TEMPORARY, Season 3 only (M-52, maintainer, 1 December 2026): when staff link a team's
// hand-made role to its roster, its holders are invited to the team's lineup. Each accepts or
// declines; until then they keep the role.

const TEAM_ROLE = '100';
const STAFF_ROLE = '200';
const DIVISION_STAFF_ROLE = '201';

const holder = (id: string, name: string, extra: Partial<RoleHolder> = {}): RoleHolder => ({
  id,
  displayName: name,
  bot: false,
  roleIds: [TEAM_ROLE],
  ...extra,
});

const NONE = new Set<string>();

describe('roleInviteTargets', () => {
  it('invites every holder of the role, by name', () => {
    const targets = roleInviteTargets({
      roleId: TEAM_ROLE,
      members: [holder('2', 'zed'), holder('1', 'Alice'), holder('3', 'bob')],
      staffRoleIds: [STAFF_ROLE],
      inLineup: NONE,
      inOtherLineup: NONE,
      officials: NONE,
    });
    expect(targets.invite.map((one) => one.displayName)).toEqual(['Alice', 'bob', 'zed']);
    expect(targets.skipped).toEqual([]);
  });

  it('leaves out members who do not hold the role', () => {
    const targets = roleInviteTargets({
      roleId: TEAM_ROLE,
      members: [holder('1', 'Alice'), holder('2', 'Bob', { roleIds: ['999'] })],
      staffRoleIds: [STAFF_ROLE],
      inLineup: NONE,
      inOtherLineup: NONE,
      officials: NONE,
    });
    expect(targets.invite).toEqual([{ discordUserId: '1', displayName: 'Alice' }]);
    expect(targets.skipped).toEqual([]);
  });

  it('skips bots, league staff, the lineup and other teams’ lineups, saying why', () => {
    const targets = roleInviteTargets({
      roleId: TEAM_ROLE,
      members: [
        holder('1', 'Bot', { bot: true }),
        holder('2', 'Staff', { roleIds: [TEAM_ROLE, STAFF_ROLE] }),
        holder('3', 'Division staff', { roleIds: [TEAM_ROLE, DIVISION_STAFF_ROLE] }),
        holder('4', 'Already in'),
        holder('5', 'Elsewhere'),
        holder('6', 'Invited'),
      ],
      staffRoleIds: [STAFF_ROLE, DIVISION_STAFF_ROLE],
      inLineup: new Set(['4']),
      inOtherLineup: new Set(['5']),
      officials: NONE,
    });
    expect(targets.invite).toEqual([{ discordUserId: '6', displayName: 'Invited' }]);
    expect(targets.skipped).toEqual([
      { discordUserId: '4', displayName: 'Already in', reason: 'in_lineup' },
      { discordUserId: '1', displayName: 'Bot', reason: 'bot' },
      { discordUserId: '3', displayName: 'Division staff', reason: 'league_staff' },
      { discordUserId: '5', displayName: 'Elsewhere', reason: 'other_lineup' },
      { discordUserId: '2', displayName: 'Staff', reason: 'league_staff' },
    ]);
  });

  it('gives the first reason that applies', () => {
    const targets = roleInviteTargets({
      roleId: TEAM_ROLE,
      members: [holder('1', 'Staff bot', { bot: true, roleIds: [TEAM_ROLE, STAFF_ROLE] })],
      staffRoleIds: [STAFF_ROLE],
      inLineup: new Set(['1']),
      inOtherLineup: NONE,
      officials: NONE,
    });
    expect(targets.skipped).toEqual([
      { discordUserId: '1', displayName: 'Staff bot', reason: 'bot' },
    ]);
  });

  // An owner who does not play holds the role as an official (maintainer, 3 December 2026):
  // inviting them to the lineup would make them a player to keep a role they keep anyway.
  it('skips the team’s officials, who keep the role without playing', () => {
    const targets = roleInviteTargets({
      roleId: TEAM_ROLE,
      members: [holder('1', 'Owner'), holder('2', 'Coach'), holder('3', 'Player')],
      staffRoleIds: [STAFF_ROLE],
      inLineup: NONE,
      inOtherLineup: NONE,
      officials: new Set(['1', '2']),
    });
    expect(targets.invite).toEqual([{ discordUserId: '3', displayName: 'Player' }]);
    expect(targets.skipped).toEqual([
      { discordUserId: '2', displayName: 'Coach', reason: 'official' },
      { discordUserId: '1', displayName: 'Owner', reason: 'official' },
    ]);
  });

  it('says an official in the lineup is in the lineup', () => {
    const targets = roleInviteTargets({
      roleId: TEAM_ROLE,
      members: [holder('1', 'Playing owner')],
      staffRoleIds: [STAFF_ROLE],
      inLineup: new Set(['1']),
      inOtherLineup: NONE,
      officials: new Set(['1']),
    });
    expect(targets.skipped).toEqual([
      { discordUserId: '1', displayName: 'Playing owner', reason: 'in_lineup' },
    ]);
  });

  it('does not ask again someone who declined the team, when staff invite its holders again', () => {
    const targets = roleInviteTargets({
      roleId: TEAM_ROLE,
      members: [holder('1', 'Said no'), holder('2', 'Never asked'), holder('3', 'In and said no')],
      staffRoleIds: [STAFF_ROLE],
      inLineup: new Set(['3']),
      inOtherLineup: NONE,
      officials: NONE,
      declined: new Set(['1', '3']),
    });
    expect(targets.invite).toEqual([{ discordUserId: '2', displayName: 'Never asked' }]);
    expect(targets.skipped).toEqual([
      { discordUserId: '3', displayName: 'In and said no', reason: 'in_lineup' },
      { discordUserId: '1', displayName: 'Said no', reason: 'declined' },
    ]);
  });

  it('leaves out someone whose invitation to the team is still open', () => {
    const targets = roleInviteTargets({
      roleId: TEAM_ROLE,
      members: [holder('1', 'Waiting'), holder('2', 'New')],
      staffRoleIds: [STAFF_ROLE],
      inLineup: NONE,
      inOtherLineup: NONE,
      officials: NONE,
      invited: new Set(['1']),
    });
    expect(targets.invite).toEqual([{ discordUserId: '2', displayName: 'New' }]);
    expect(targets.skipped).toEqual([
      { discordUserId: '1', displayName: 'Waiting', reason: 'invited' },
    ]);
  });
});

describe('roleInviteState', () => {
  const invite = { status: 'pending', expiresAt: 1_000 } as const;

  it('stays open until it expires', () => {
    expect(roleInviteState(invite, 999)).toBe('pending');
    expect(roleInviteState(invite, 1_000)).toBe('expired');
  });

  it('keeps an answer whatever the time', () => {
    for (const status of ['accepted', 'declined', 'cancelled'] as const) {
      expect(roleInviteState({ status, expiresAt: 1_000 }, 0)).toBe(status);
      expect(roleInviteState({ status, expiresAt: 1_000 }, 5_000)).toBe(status);
    }
  });
});
