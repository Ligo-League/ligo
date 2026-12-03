import { ApplicationCommandOptionType } from 'discord.js';
import { catalogs, t } from '../../i18n/index.ts';
import {
  addSeasonPlayer,
  handOverTeam,
  handoverTeams,
  removeSeasonPlayer,
  rosterAddTeams,
  type HandoverTeam,
} from '../../services/handover.ts';
import {
  described,
  english,
  GUILD_ONLY,
  MAX_CHOICE_LENGTH,
  MAX_CHOICES,
  STAFF_ONLY,
} from './describe.ts';
import type { AutocompleteInteraction, Command, CommandContext } from './types.ts';

// TEMPORARY, Season 3's handover only (maintainer, 1 December 2026); see services/handover.ts.
// To be removed for Season 4, with their messages, when teams register on the website.

const teamLabel = (team: Pick<HandoverTeam, 'name' | 'tag' | 'division'>) =>
  `${team.name} (${team.tag})${team.division === null ? '' : ` · ${team.division}`}`.slice(
    0,
    MAX_CHOICE_LENGTH,
  );

async function respondTeams(
  interaction: AutocompleteInteraction,
  teams: readonly HandoverTeam[],
): Promise<void> {
  await interaction.respond(teams.map((team) => ({ name: teamLabel(team), value: team.teamId })));
}

const teamOption = (
  key:
    | 'command.handover.option.team'
    | 'command.rosterAdd.option.team'
    | 'command.rosterRemove.option.team',
) =>
  ({
    type: ApplicationCommandOptionType.Integer,
    name: 'team',
    ...described(key),
    required: true,
    autocomplete: true,
  }) as const;

/** `/handover`: league staff give any team of the organisation, and its club, to its owner. */
export const handoverCommand: Command = {
  data: {
    name: 'handover',
    ...described('command.handover.description'),
    ...STAFF_ONLY,
    options: [
      teamOption('command.handover.option.team'),
      {
        type: ApplicationCommandOptionType.User,
        name: 'owner',
        ...described('command.handover.option.owner'),
        required: true,
      },
    ],
  },
  async execute(interaction, context: CommandContext) {
    const { locale } = context;
    const teamId = interaction.options.getInteger('team') ?? 0;
    const member = interaction.options.getUser('owner');
    if (!member) return;
    const reply = handOverTeam(context.db, interaction, { teamId, member }, context.now());
    const content = reply.ok
      ? t(locale, 'handover.done', { member: member.displayName, team: reply.team.name })
      : reply.error === 'role_full'
        ? t(locale, 'team.error.role_full', { max: reply.max })
        : reply.error === 'team_not_found'
          ? t(locale, 'handover.error.team_not_found')
          : t(locale, `team.error.${reply.error}`);
    await interaction.reply({ content, ephemeral: true });
  },
  async autocomplete(interaction, context) {
    const query = interaction.focused.value.trim();
    await respondTeams(interaction, handoverTeams(context.db, interaction, query, MAX_CHOICES));
  },
};

/**
 * `/roster-add`: a team's owner (or league staff) adds a player to any team of the organisation:
 * its roster of the season, or its own list of players for a team outside the season.
 */
export const rosterAddCommand: Command = {
  data: {
    name: 'roster-add',
    ...GUILD_ONLY,
    ...described('command.rosterAdd.description'),
    options: [
      teamOption('command.rosterAdd.option.team'),
      {
        type: ApplicationCommandOptionType.User,
        name: 'player',
        ...described('command.rosterAdd.option.player'),
        required: true,
      },
      {
        type: ApplicationCommandOptionType.String,
        name: 'role',
        ...described('command.rosterAdd.option.role'),
        required: true,
        choices: (['player', 'sub'] as const).map((role) => ({
          name: catalogs.fr[`rosterAdd.role.${role}`],
          name_localizations: english(`rosterAdd.role.${role}`),
          value: role,
        })),
      },
    ],
  },
  async execute(interaction, context: CommandContext) {
    const { locale } = context;
    const teamId = interaction.options.getInteger('team') ?? 0;
    const member = interaction.options.getUser('player');
    const role = interaction.options.getString('role') === 'sub' ? 'sub' : 'player';
    if (!member) return;
    const reply = addSeasonPlayer(context.db, interaction, { teamId, member, role }, context.now());
    const content = reply.ok
      ? reply.lineup
        ? t(locale, 'rosterAdd.done', {
            player: member.displayName,
            team: reply.team.name,
            role: t(locale, `rosterAdd.role.${role}`),
          })
        : t(locale, 'rosterAdd.doneList', { player: member.displayName, team: reply.team.name })
      : reply.error === 'roster_full'
        ? t(locale, 'rosterAdd.error.roster_full', { max: reply.max })
        : t(locale, `rosterAdd.error.${reply.error}`);
    await interaction.reply({ content, ephemeral: true });
  },
  async autocomplete(interaction, context) {
    const query = interaction.focused.value.trim();
    await respondTeams(interaction, rosterAddTeams(context.db, interaction, query, MAX_CHOICES));
  },
};

/** `/roster-remove`: undoes `/roster-add`, for the same people and teams. */
export const rosterRemoveCommand: Command = {
  data: {
    name: 'roster-remove',
    ...GUILD_ONLY,
    ...described('command.rosterRemove.description'),
    options: [
      teamOption('command.rosterRemove.option.team'),
      {
        type: ApplicationCommandOptionType.User,
        name: 'player',
        ...described('command.rosterRemove.option.player'),
        required: true,
      },
    ],
  },
  async execute(interaction, context: CommandContext) {
    const { locale } = context;
    const teamId = interaction.options.getInteger('team') ?? 0;
    const member = interaction.options.getUser('player');
    if (!member) return;
    const reply = removeSeasonPlayer(context.db, interaction, { teamId, member }, context.now());
    const content = reply.ok
      ? t(locale, reply.lineup ? 'rosterRemove.done' : 'rosterRemove.doneList', {
          player: member.displayName,
          team: reply.team.name,
        })
      : t(locale, `rosterRemove.error.${reply.error}`);
    await interaction.reply({ content, ephemeral: true });
  },
  async autocomplete(interaction, context) {
    const query = interaction.focused.value.trim();
    await respondTeams(interaction, rosterAddTeams(context.db, interaction, query, MAX_CHOICES));
  },
};
