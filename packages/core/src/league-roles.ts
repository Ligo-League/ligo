import { categoryName, fillTemplate } from './discord-names.ts';
import type { DesiredRole } from './reconcile.ts';
import type { DiscordSettings } from './settings.ts';

// League roles (M-69, maintainer, 12 December 2026): besides the team roles, a role per
// division, the cup's, the captains', the owners' and the team staff's, so staff can mention
// each group. Each is named, coloured and turned on or off by staff. Pure: the server gathers
// who holds each, this names them.

export const LEAGUE_ROLE_KEYS = ['cup', 'captain', 'owner', 'team_staff', 'caster'] as const;

/** A division's role lasts from season to season: see `divisionGroup`. */
export const divisionRoleKey = (group: string) => `division:${group}`;

/** Discord user IDs of who should hold each role. */
export interface LeagueRoleHolders {
  /** The current season's divisions; `name` is `{division}` in the role's name. */
  divisions: readonly { group: string; level: number; name: string; members: readonly string[] }[];
  /** The cup's teams' people, emptied once the cup is over; null: the season has no cup. */
  cup: readonly string[] | null;
  captain: readonly string[];
  owner: readonly string[];
  team_staff: readonly string[];
  caster: readonly string[];
}

/** `#rrggbb` as Discord takes it. */
const colorOf = (color: string | null | undefined) =>
  color === null || color === undefined ? null : Number.parseInt(color.slice(1), 16);

/** The league roles the server should hold, those the league turned off left out. */
export function leagueRolePlan(
  holders: LeagueRoleHolders,
  settings: Pick<DiscordSettings, 'league_roles' | 'league_roles_mentionable'>,
): DesiredRole[] {
  const roles = settings.league_roles;
  const mentionable = settings.league_roles_mentionable;
  const plan: DesiredRole[] = [];
  if (roles.division.on)
    for (const division of holders.divisions)
      plan.push({
        kind: 'league_role',
        key: divisionRoleKey(division.group),
        name: categoryName(fillTemplate(roles.division.name, { division: division.name })),
        color: colorOf(roles.division.colors[division.level - 1]),
        mentionable,
        members: division.members,
      });
  for (const key of LEAGUE_ROLE_KEYS) {
    const role = roles[key];
    const members = holders[key];
    if (!role.on || members === null) continue;
    plan.push({
      kind: 'league_role',
      key,
      name: categoryName(role.name),
      color: colorOf(role.color),
      mentionable,
      members,
    });
  }
  return plan;
}
