import {
  CATEGORY_CAPACITY,
  categoryName,
  channelName,
  fillTemplate,
  numberedName,
} from './discord-names.ts';
import { ARCHIVED_TEAM_PERMISSIONS, BOT_PERMISSIONS, OPEN_PERMISSIONS } from './match-channels.ts';
import type { DesiredCategory, DesiredChannel, DesiredOverwrite } from './reconcile.ts';
import type { DiscordSettings } from './settings.ts';

// Team channels (M-69, maintainer, 12 December 2026): one channel per team taking part in a
// season, teams playing only the cup included, which only the team's role and staff see. The
// team talks there and reaches staff directly; it replaces LFR's hand-made `moss-<team>`
// channels. Pure: the server says where each team stands, and the reconciler makes it so.

/** A team's channel lasts from season to season, so its key is the team's alone. */
export const teamChannelKey = (teamId: number) => `team:${String(teamId)}`;

/**
 * A division's place from one season to the next: its level, and its region when it has one.
 * Each season has its own divisions, so a key by this keeps a category (and a division's
 * league role) the same Discord object across seasons.
 */
export function divisionGroup(division: { level: number; region: string | null }): string {
  return division.region === null
    ? String(division.level)
    : `${String(division.level)}:${division.region}`;
}

/** Where a team stands for its channel's category. */
export type TeamChannelPlace =
  /** A place in a division; `prefix` is `{division}` in the category's name. */
  | { kind: 'division'; group: string; level: number; prefix: string; staffRoleId: string | null }
  /** Only in the cup, such as a team invited to it without a place. */
  | { kind: 'cup' }
  /** Left the season (withdrawn or excluded): its channel is archived until the season closes. */
  | { kind: 'gone' };

export interface ChannelTeam {
  teamId: number;
  name: string;
  tag: string;
  /** The key of its team role; null while it has none, so no one of the team is let in. */
  roleKey: string | null;
  place: TeamChannelPlace;
}

export interface TeamChannelContext {
  settings: Pick<
    DiscordSettings,
    | 'team_channels'
    | 'team_channel_template'
    | 'team_category_template'
    | 'team_cup_category_template'
    | 'team_archive_category_template'
  >;
  /** The server's ID, which is its @everyone role's. */
  everyoneId: string;
  /** The league's staff role. */
  staffRoleId: string;
  /** The bot's own user ID; null leaves it out, when it is not known. */
  botUserId: string | null;
}

export interface TeamChannelPlan {
  categories: DesiredCategory[];
  channels: DesiredChannel[];
}

/** The team channels and their categories the server should hold now, teams by ID. */
export function teamChannelPlan(
  teams: readonly ChannelTeam[],
  context: TeamChannelContext,
): TeamChannelPlan {
  const { settings } = context;
  if (!settings.team_channels) return { categories: [], channels: [] };
  const sorted = [...teams].sort((x, y) => x.teamId - y.teamId);

  // Each group's teams fill its categories in ID order, 50 to a category.
  const counts = new Map<string, number>();
  const categories = new Map<
    string,
    { category: DesiredCategory; group: string; order: [number, number, number] }
  >();
  const channels: DesiredChannel[] = [];
  for (const team of sorted) {
    const group = groupOf(team.place);
    const position = counts.get(group) ?? 0;
    counts.set(group, position + 1);
    const index = Math.floor(position / CATEGORY_CAPACITY) + 1;
    const key = `${group}:${String(index)}`;
    if (!categories.has(key))
      categories.set(key, {
        category: {
          kind: 'team_category',
          key,
          name: numberedName(baseName(team.place, settings), index),
        },
        group,
        order: orderOf(team.place, index),
      });

    const gone = team.place.kind === 'gone';
    const divisionStaff = team.place.kind === 'division' ? team.place.staffRoleId : null;
    const staff = (id: string | null): DesiredOverwrite[] =>
      id === null ? [] : [{ target: { role: { id } }, allow: OPEN_PERMISSIONS, deny: [] }];
    const teamAccess: DesiredOverwrite[] =
      team.roleKey === null
        ? []
        : [
            gone
              ? {
                  target: { role: { key: team.roleKey } },
                  allow: ARCHIVED_TEAM_PERMISSIONS,
                  deny: ['send_messages'],
                }
              : { target: { role: { key: team.roleKey } }, allow: OPEN_PERMISSIONS, deny: [] },
          ];
    channels.push({
      kind: 'team_channel',
      key: teamChannelKey(team.teamId),
      name: channelName(
        fillTemplate(settings.team_channel_template, { name: team.name, tag: team.tag }),
      ),
      parent: { kind: 'team_category', key },
      overwrites: [
        { target: { role: { id: context.everyoneId } }, allow: [], deny: ['view_channel'] },
        ...teamAccess,
        ...staff(context.staffRoleId),
        ...staff(divisionStaff === context.staffRoleId ? null : divisionStaff),
        ...(context.botUserId === null
          ? []
          : [{ target: { member: context.botUserId }, allow: BOT_PERMISSIONS, deny: [] }]),
      ],
    });
  }

  const ordered = [...categories.values()].sort((x, y) => {
    const [xSection, xLevel, xIndex] = x.order;
    const [ySection, yLevel, yIndex] = y.order;
    return (
      xSection - ySection || xLevel - yLevel || x.group.localeCompare(y.group) || xIndex - yIndex
    );
  });
  return { categories: ordered.map((entry) => entry.category), channels };
}

function groupOf(place: TeamChannelPlace): string {
  return place.kind === 'division'
    ? `division:${place.group}`
    : place.kind === 'cup'
      ? 'cup'
      : 'archive';
}

function baseName(place: TeamChannelPlace, settings: TeamChannelContext['settings']): string {
  const template =
    place.kind === 'division'
      ? fillTemplate(settings.team_category_template, { division: place.prefix })
      : place.kind === 'cup'
        ? settings.team_cup_category_template
        : settings.team_archive_category_template;
  return categoryName(template);
}

/** The divisions from the top, then the cup's teams, then the archive. */
function orderOf(place: TeamChannelPlace, index: number): [number, number, number] {
  if (place.kind === 'division') return [0, place.level, index];
  return [place.kind === 'cup' ? 1 : 2, 0, index];
}
