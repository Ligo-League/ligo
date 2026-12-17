import { TITLES } from '@ligo/titles';
import {
  CATEGORY_PLACEHOLDERS,
  CHANNEL_PLACEHOLDERS,
  CUP_CATEGORY_PLACEHOLDERS,
  CUP_CHANNEL_PLACEHOLDERS,
  DIVISION_PLACEHOLDERS,
  LEAGUE_ROLE_KEYS,
  TEAM_PLACEHOLDERS,
} from '@ligo/core';
import { html } from 'hono/html';
import { t, type Locale, type MessageKey } from '../../i18n/index.ts';
import type {
  CompetitionAdminView,
  CompetitionValues,
  CreateCompetitionReply,
} from '../../services/admin-competitions.ts';
import type { SettingErrors } from '../../services/settings-form.ts';
import { csrfField, pageOf, type Page } from '../layout.ts';
import { settingsSections, type FieldView, type SectionView } from './settings-fields.ts';

/** Each league role's switch, and who holds it (M-69). */
const LEAGUE_ROLE_LABELS = {
  cup: 'web.admin.settings.leagueRoles.cup',
  captain: 'web.admin.settings.leagueRoles.captain',
  owner: 'web.admin.settings.leagueRoles.owner',
  team_staff: 'web.admin.settings.leagueRoles.teamStaff',
  caster: 'web.admin.settings.leagueRoles.caster',
} as const satisfies Record<(typeof LEAGUE_ROLE_KEYS)[number], MessageKey>;
const LEAGUE_ROLE_HELP = {
  cup: 'web.admin.settings.leagueRoles.cupHelp',
  captain: 'web.admin.settings.leagueRoles.captainHelp',
  owner: 'web.admin.settings.leagueRoles.ownerHelp',
  team_staff: 'web.admin.settings.leagueRoles.teamStaffHelp',
  caster: 'web.admin.settings.leagueRoles.casterHelp',
} as const satisfies Record<(typeof LEAGUE_ROLE_KEYS)[number], MessageKey>;

// A competition in the admin panel (phase 3h; design doc section 7): creating it, for the
// organisation's owner, and its general settings, for the owner and the competition's staff.

export const COMPETITION_DONE = ['created', 'saved', 'logo', 'logo_removed'] as const;
export type CompetitionDone = (typeof COMPETITION_DONE)[number];

/** Why a logo was refused: the same checks as a team's logo, so the same messages. */
const LOGO_ERRORS = {
  invalid_logo: 'web.register.error.invalid_logo',
  logo_too_big: 'web.register.error.logo_too_big',
  logo_not_transparent: 'web.register.error.logo_not_transparent',
  logo_dimensions: 'web.register.error.logo_dimensions',
  logo_not_stored: 'web.register.error.logo_not_stored',
} as const satisfies Record<string, MessageKey>;
export type CompetitionLogoError = keyof typeof LOGO_ERRORS;
export const isLogoError = (value: string | undefined): value is CompetitionLogoError =>
  value !== undefined && Object.hasOwn(LOGO_ERRORS, value);

const TITLE_KEYS = {
  r6: 'title.r6',
  valorant: 'title.valorant',
  rocket_league: 'title.rocket_league',
  lol: 'title.lol',
  cs: 'title.cs',
} as const satisfies Record<(typeof TITLES)[number], MessageKey>;

const CREATE_ERRORS = {
  invalid: 'web.admin.org.error.invalid',
  taken: 'web.admin.org.error.taken',
  reserved: 'web.admin.comp.error.reserved',
  length: 'web.admin.org.error.length',
} as const satisfies Record<string, MessageKey>;

type CreateErrors = Extract<CreateCompetitionReply, { errors: unknown }>['errors'];

export function competitionNewView(
  locale: Locale,
  data: {
    org: { name: string; slug: string };
    values: CompetitionValues;
    errors: CreateErrors;
    csrf: string;
  },
): Page {
  const title = t(locale, 'web.admin.comp.newTitle', { org: data.org.name });
  const { values, errors } = data;
  const error = (field: keyof CreateErrors) => {
    const found = errors[field];
    return found ? html`<p class="field-error">${t(locale, CREATE_ERRORS[found])}</p>` : '';
  };
  return pageOf(
    title,
    html`<p><a href="/admin/${data.org.slug}">${data.org.name}</a></p>
      <h1>${title}</h1>
      <p class="muted">${t(locale, 'web.admin.comp.newIntro')}</p>
      <form class="card stack" method="post" action="/admin/${data.org.slug}/new">
        ${csrfField(data.csrf)}
        <label
          >${t(locale, 'web.admin.comp.title')}
          <select name="title">
            ${TITLES.map(
              (entry) =>
                html`<option value="${entry}" ${values.title === entry ? 'selected' : ''}>
                  ${t(locale, TITLE_KEYS[entry])}
                </option>`,
            )}
          </select></label
        >
        ${error('title')}
        <label
          >${t(locale, 'web.admin.org.name')}
          <input name="name" value="${values.name}" maxlength="60" required
        /></label>
        ${error('name')}
        <label
          >${t(locale, 'web.admin.comp.slug')}
          <input name="slug" value="${values.slug}" maxlength="40" pattern="[a-z0-9-]*" required
        /></label>
        <p class="muted">${t(locale, 'web.admin.comp.slugHelp', { org: data.org.slug })}</p>
        ${error('slug')}
        <label
          >${t(locale, 'web.admin.comp.mode')}
          <select name="participant_mode">
            <option value="team" ${values.participantMode === 'team' ? 'selected' : ''}>
              ${t(locale, 'web.admin.comp.mode.team')}
            </option>
            <option value="mixed" ${values.participantMode === 'mixed' ? 'selected' : ''}>
              ${t(locale, 'web.admin.comp.mode.mixed')}
            </option>
          </select></label
        >
        ${error('participantMode')}
        <button type="submit">${t(locale, 'web.admin.comp.createButton')}</button>
      </form>`,
  );
}

const APPROVAL = [
  { value: 'staff', label: 'web.admin.settings.approval.staff' },
  { value: 'auto', label: 'web.admin.settings.approval.auto' },
] as const;
const WEEKDAYS = [
  { value: '', label: 'web.admin.settings.weekday.none' },
  ...([1, 2, 3, 4, 5, 6, 7] as const).map((day) => ({
    value: String(day),
    label:
      `web.admin.settings.weekday.${String(day) as '1' | '2' | '3' | '4' | '5' | '6' | '7'}` as const,
  })),
] as const;

/** A name template's placeholders, which its help shows as they are typed. */
const placeholders = (names: readonly string[]) =>
  Object.fromEntries(names.map((name) => [name, `{${name}}`]));

/** The general form, in the order of `GENERAL_FIELDS`. */
export const GENERAL_SECTIONS: readonly SectionView[] = [
  {
    title: 'web.admin.settings.section.general',
    fields: [
      { path: 'name', label: 'web.admin.org.name', input: { type: 'text', maxlength: 60 } },
      {
        path: 'ruleset.result_validation',
        label: 'web.admin.settings.resultValidation',
        help: 'web.admin.settings.resultValidationHelp',
        input: {
          type: 'select',
          options: [
            { value: 'opponent', label: 'web.admin.settings.validation.opponent' },
            { value: 'staff', label: 'web.admin.settings.validation.staff' },
          ],
        },
      },
      {
        path: 'ruleset.slot_team_change',
        label: 'web.admin.settings.slotTeamChange',
        help: 'web.admin.settings.slotTeamChangeHelp',
        input: {
          type: 'select',
          options: [
            { value: 'never', label: 'web.admin.settings.slotTeamChange.never' },
            {
              value: 'after_regular_season',
              label: 'web.admin.settings.slotTeamChange.after_regular_season',
            },
            { value: 'any_time', label: 'web.admin.settings.slotTeamChange.any_time' },
          ],
        },
      },
    ],
  },
  {
    title: 'web.admin.settings.section.scheduling',
    fields: [
      {
        path: 'scheduling.time_zone',
        label: 'web.admin.settings.timeZone',
        help: 'web.admin.settings.timeZoneHelp',
        input: { type: 'text', maxlength: 60 },
      },
      {
        path: 'scheduling.rounds_per_week',
        label: 'web.admin.settings.roundsPerWeek',
        input: { type: 'number', min: 1 },
      },
      {
        path: 'scheduling.extension_weeks',
        label: 'web.admin.settings.extensionWeeks',
        input: { type: 'number', min: 1, max: 4 },
      },
      {
        path: 'scheduling.auto_slot.weekday',
        label: 'web.admin.settings.autoSlotDay',
        help: 'web.admin.settings.autoSlotHelp',
        input: { type: 'select', options: WEEKDAYS },
      },
      {
        path: 'scheduling.auto_slot.time',
        label: 'web.admin.settings.autoSlotTime',
        input: { type: 'text', maxlength: 5 },
      },
    ],
  },
  {
    title: 'web.admin.settings.section.requests',
    groups: { 'ruleset.requests': 'web.admin.settings.group.requests' },
    fields: [
      {
        path: 'ruleset.requests.approval.team_owner',
        label: 'web.admin.settings.approval.team_owner',
        input: { type: 'select', options: APPROVAL },
      },
      {
        path: 'ruleset.requests.approval.team_member_add',
        label: 'web.admin.settings.approval.team_member_add',
        input: { type: 'select', options: APPROVAL },
      },
      {
        path: 'ruleset.requests.approval.team_member_remove',
        label: 'web.admin.settings.approval.team_member_remove',
        input: { type: 'select', options: APPROVAL },
      },
      {
        path: 'ruleset.requests.approval.roster_move',
        label: 'web.admin.settings.approval.roster_move',
        input: { type: 'select', options: APPROVAL },
      },
      {
        path: 'ruleset.requests.answer_within_hours',
        label: 'web.admin.settings.answerWithin',
        input: { type: 'number', min: 1, max: 720 },
      },
      {
        path: 'ruleset.requests.remind_before_hours',
        label: 'web.admin.settings.remindBefore',
        help: 'web.admin.settings.remindBeforeHelp',
        input: { type: 'number', min: 0, optional: true },
      },
    ],
  },
  {
    title: 'web.admin.settings.section.teamRoles',
    fields: [
      {
        path: 'ruleset.team_roles.managers_max',
        label: 'web.admin.settings.managersMax',
        input: { type: 'number', min: 0 },
      },
      {
        path: 'ruleset.team_roles.coaches_max',
        label: 'web.admin.settings.coachesMax',
        input: { type: 'number', min: 0 },
      },
    ],
  },
  {
    title: 'web.admin.settings.section.moss',
    fields: [
      {
        path: 'ruleset.moss.remind_after_hours',
        label: 'web.admin.settings.moss.remindAfter',
        help: 'web.admin.settings.moss.remindAfterHelp',
        input: { type: 'number', min: 0, max: 168 },
      },
      {
        path: 'ruleset.moss.remind_every_hours',
        label: 'web.admin.settings.moss.remindEvery',
        input: { type: 'number', min: 1, max: 168 },
      },
      {
        path: 'ruleset.moss.reminders_max',
        label: 'web.admin.settings.moss.remindersMax',
        help: 'web.admin.settings.moss.remindersMaxHelp',
        input: { type: 'number', min: 0, max: 20 },
      },
      {
        path: 'ruleset.moss.remind_missing_replays',
        label: 'web.admin.settings.moss.remindMissingReplays',
        help: 'web.admin.settings.moss.remindMissingReplaysHelp',
        input: { type: 'checkbox' },
      },
      {
        path: 'ruleset.moss.remind_older_results',
        label: 'web.admin.settings.moss.remindOlder',
        help: 'web.admin.settings.moss.remindOlderHelp',
        input: { type: 'checkbox' },
      },
    ],
  },
  {
    title: 'web.admin.settings.section.discord',
    fields: [
      {
        path: 'ruleset.discord.manage',
        label: 'web.admin.settings.discord.manage',
        help: 'web.admin.settings.discord.manageHelp',
        input: { type: 'checkbox' },
      },
      {
        path: 'ruleset.discord.team_role_template',
        label: 'web.admin.settings.discord.teamRole',
        help: 'web.admin.settings.discord.teamRoleHelp',
        helpParams: placeholders(TEAM_PLACEHOLDERS),
        input: { type: 'text', maxlength: 100 },
      },
      {
        path: 'ruleset.discord.team_roles_mentionable',
        label: 'web.admin.settings.discord.mentionable',
        input: { type: 'checkbox' },
      },
      {
        path: 'ruleset.discord.team_roles_remove_members',
        label: 'web.admin.settings.discord.removeMembers',
        help: 'web.admin.settings.discord.removeMembersHelp',
        input: { type: 'checkbox' },
      },
      {
        path: 'ruleset.discord.open_days_before_week',
        label: 'web.admin.settings.discord.openDays',
        help: 'web.admin.settings.discord.openDaysHelp',
        input: { type: 'number', min: 0, max: 14 },
      },
      {
        path: 'ruleset.discord.archive_hours_after_result',
        label: 'web.admin.settings.discord.archiveHours',
        help: 'web.admin.settings.discord.archiveHoursHelp',
        input: { type: 'number', min: 0, max: 720 },
      },
      {
        path: 'ruleset.discord.channel_template',
        label: 'web.admin.settings.discord.channel',
        help: 'web.admin.settings.discord.channelHelp',
        helpParams: placeholders(CHANNEL_PLACEHOLDERS),
        input: { type: 'text', maxlength: 100 },
      },
      {
        path: 'ruleset.discord.category_template',
        label: 'web.admin.settings.discord.category',
        help: 'web.admin.settings.discord.categoryHelp',
        helpParams: placeholders(CATEGORY_PLACEHOLDERS),
        input: { type: 'text', maxlength: 100 },
      },
      {
        path: 'ruleset.discord.archive_category_template',
        label: 'web.admin.settings.discord.archiveCategory',
        help: 'web.admin.settings.discord.archiveCategoryHelp',
        helpParams: placeholders(DIVISION_PLACEHOLDERS),
        input: { type: 'text', maxlength: 100 },
      },
      {
        path: 'ruleset.discord.cup_channel_template',
        label: 'web.admin.settings.discord.cupChannel',
        help: 'web.admin.settings.discord.cupChannelHelp',
        helpParams: placeholders(CUP_CHANNEL_PLACEHOLDERS),
        input: { type: 'text', maxlength: 100 },
      },
      {
        path: 'ruleset.discord.cup_category_template',
        label: 'web.admin.settings.discord.cupCategory',
        help: 'web.admin.settings.discord.cupCategoryHelp',
        helpParams: placeholders(CUP_CATEGORY_PLACEHOLDERS),
        input: { type: 'text', maxlength: 100 },
      },
      {
        path: 'ruleset.discord.cup_archive_category_template',
        label: 'web.admin.settings.discord.cupArchiveCategory',
        input: { type: 'text', maxlength: 100 },
      },
    ],
  },
  // A channel per team (M-69, maintainer, 12 December 2026).
  {
    title: 'web.admin.settings.section.teamChannels',
    fields: [
      {
        path: 'ruleset.discord.team_channels',
        label: 'web.admin.settings.teamChannels.on',
        help: 'web.admin.settings.teamChannels.onHelp',
        input: { type: 'checkbox' },
      },
      {
        path: 'ruleset.discord.team_channel_template',
        label: 'web.admin.settings.teamChannels.channel',
        help: 'web.admin.settings.discord.teamRoleHelp',
        helpParams: placeholders(TEAM_PLACEHOLDERS),
        input: { type: 'text', maxlength: 100 },
      },
      {
        path: 'ruleset.discord.team_category_template',
        label: 'web.admin.settings.teamChannels.category',
        help: 'web.admin.settings.teamChannels.categoryHelp',
        helpParams: placeholders(DIVISION_PLACEHOLDERS),
        input: { type: 'text', maxlength: 100 },
      },
      {
        path: 'ruleset.discord.team_cup_category_template',
        label: 'web.admin.settings.teamChannels.cupCategory',
        input: { type: 'text', maxlength: 100 },
      },
      {
        path: 'ruleset.discord.team_archive_category_template',
        label: 'web.admin.settings.teamChannels.archiveCategory',
        help: 'web.admin.settings.teamChannels.archiveCategoryHelp',
        input: { type: 'text', maxlength: 100 },
      },
    ],
  },
  // The league roles (M-69): each named, coloured, or turned off by staff.
  {
    title: 'web.admin.settings.section.leagueRoles',
    fields: [
      {
        path: 'ruleset.discord.league_roles_mentionable',
        label: 'web.admin.settings.leagueRoles.mentionable',
        help: 'web.admin.settings.leagueRoles.mentionableHelp',
        input: { type: 'checkbox' },
      },
      {
        path: 'ruleset.discord.league_roles.division.on',
        label: 'web.admin.settings.leagueRoles.division',
        help: 'web.admin.settings.leagueRoles.divisionHelp',
        input: { type: 'checkbox' },
      },
      {
        path: 'ruleset.discord.league_roles.division.name',
        label: 'web.admin.settings.leagueRoles.divisionName',
        help: 'web.admin.settings.leagueRoles.divisionNameHelp',
        helpParams: placeholders(DIVISION_PLACEHOLDERS),
        input: { type: 'text', maxlength: 100 },
      },
      {
        path: 'ruleset.discord.league_roles.division.colors',
        label: 'web.admin.settings.leagueRoles.divisionColors',
        help: 'web.admin.settings.leagueRoles.divisionColorsHelp',
        input: { type: 'color', list: true },
      },
      ...LEAGUE_ROLE_KEYS.flatMap((role): FieldView[] => [
        {
          path: `ruleset.discord.league_roles.${role}.on`,
          label: LEAGUE_ROLE_LABELS[role],
          help: LEAGUE_ROLE_HELP[role],
          input: { type: 'checkbox' },
        },
        {
          path: `ruleset.discord.league_roles.${role}.name`,
          label: 'web.admin.settings.leagueRoles.name',
          input: { type: 'text', maxlength: 100 },
        },
        {
          path: `ruleset.discord.league_roles.${role}.color`,
          label: 'web.admin.settings.leagueRoles.color',
          help: 'web.admin.settings.leagueRoles.colorHelp',
          input: { type: 'color' },
        },
      ]),
    ],
  },
  {
    title: 'web.admin.settings.section.images',
    fields: [
      {
        path: 'theme.seed_line',
        label: 'web.admin.settings.images.seedLine',
        help: 'web.admin.settings.images.seedLineHelp',
        input: { type: 'checkbox' },
      },
      {
        path: 'theme.strip_left',
        label: 'web.admin.settings.images.stripLeft',
        help: 'web.admin.settings.images.stripHelp',
        input: { type: 'color' },
      },
      {
        path: 'theme.strip_middle',
        label: 'web.admin.settings.images.stripMiddle',
        input: { type: 'color' },
      },
      {
        path: 'theme.strip_right',
        label: 'web.admin.settings.images.stripRight',
        input: { type: 'color' },
      },
    ],
  },
];

export interface CompetitionPageData {
  view: Extract<CompetitionAdminView, { ok: true }>;
  /** A refused save: what was typed and what is wrong. */
  typed: { values: Record<string, string>; errors: SettingErrors } | null;
  done: CompetitionDone | null;
  /** A logo refused, by the redirect after its upload. */
  error: CompetitionLogoError | null;
  csrf: string;
}

export function competitionPageView(locale: Locale, data: CompetitionPageData): Page {
  const { view } = data;
  const { competition, org } = view;
  const path = `/${org.slug}/${competition.slug}`;
  return pageOf(
    competition.name,
    html`<p>
        <a href="/admin">${t(locale, 'web.admin.title')}</a>
        ${view.owner ? html` · <a href="/admin/${org.slug}">${org.name}</a>` : ''}
      </p>
      <h1>${competition.name}</h1>
      <p class="muted">
        ${t(locale, 'web.admin.comp.fixed', {
          title: t(locale, TITLE_KEYS[competition.title]),
          path,
        })}
      </p>
      ${
        data.done
          ? html`<p class="card flash">${t(locale, `web.admin.comp.done.${data.done}`)}</p>`
          : ''
      }
      ${
        data.typed
          ? html`<p class="card flash error">${t(locale, 'web.admin.settings.notSaved')}</p>`
          : ''
      }
      ${
        data.error
          ? html`<p class="card flash error">${t(locale, LOGO_ERRORS[data.error])}</p>`
          : ''
      }
      <ul>
        <li>
          <a href="/admin/${org.slug}/${competition.slug}/rules"
            >${t(locale, 'web.admin.comp.rules')}</a
          >
        </li>
        <li><a href="${path}/discord">${t(locale, 'web.admin.comp.discord')}</a></li>
        <li><a href="${path}/discord/channels">${t(locale, 'web.admin.comp.channels')}</a></li>
        <li>
          <a href="/admin/${org.slug}/${competition.slug}/discord/sync"
            >${t(locale, 'web.admin.sync.link')}</a
          >
        </li>
        <li>
          <a href="/admin/${org.slug}/${competition.slug}/images">${t(locale, 'images.link')}</a>
        </li>
        <li>
          <a href="/admin/${org.slug}/${competition.slug}/past-results"
            >${t(locale, 'web.admin.past.link')}</a
          >
        </li>
      </ul>
      <section class="card stack">
        <h2>${t(locale, 'web.admin.comp.seasons')}</h2>
        ${
          view.seasons.length === 0
            ? html`<p class="muted">${t(locale, 'web.admin.comp.noSeason')}</p>`
            : html`<ul>
                ${view.seasons.map(
                  (season) =>
                    html`<li>
                      <a href="/admin/${org.slug}/${competition.slug}/seasons/${String(season.id)}"
                        >${season.name}</a
                      >
                      · ${t(locale, `web.season.status.${season.status}`)} ·
                      ${t(locale, 'web.admin.comp.seasonDates', {
                        from: season.startsOn,
                        to: season.endsOn,
                      })}
                    </li>`,
                )}
              </ul>`
        }
        <p>
          <a href="/admin/${org.slug}/${competition.slug}/seasons/new"
            >${t(locale, 'web.admin.comp.newSeason')}</a
          >
        </p>
      </section>
      <section class="card stack">
        <h2>${t(locale, 'web.admin.comp.images')}</h2>
        <p class="muted">${t(locale, 'web.admin.comp.logoHelp')}</p>
        ${
          competition.logoKey
            ? html`<p><img src="/${competition.logoKey}" alt="" width="64" height="64" /></p>`
            : html`<p class="muted">${t(locale, 'web.admin.org.noLogo')}</p>`
        }
        <form
          class="stack"
          method="post"
          action="/admin/${org.slug}/${competition.slug}/logo"
          enctype="multipart/form-data"
        >
          ${csrfField(data.csrf)}
          <input type="file" name="logo" accept="image/png" required />
          <button type="submit">${t(locale, 'web.admin.org.logoSave')}</button>
        </form>
        ${
          competition.logoKey
            ? html`<form method="post" action="/admin/${org.slug}/${competition.slug}/logo">
                ${csrfField(data.csrf)}
                <input type="hidden" name="remove" value="1" />
                <button type="submit">${t(locale, 'web.admin.comp.logoRemove')}</button>
              </form>`
            : ''
        }
      </section>
      <form class="card stack" method="post" action="/admin/${org.slug}/${competition.slug}">
        ${csrfField(data.csrf)}
        ${settingsSections(
          locale,
          GENERAL_SECTIONS,
          data.typed?.values ?? view.values,
          data.typed?.errors ?? {},
        )}
        <button type="submit">${t(locale, 'web.admin.org.save')}</button>
      </form>`,
  );
}
