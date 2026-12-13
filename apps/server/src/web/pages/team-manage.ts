import {
  ADDABLE_TEAM_ROLES,
  mayFile,
  type FieldErrors,
  type SocialNetwork,
  type TeamRole,
} from '@ligo/core';
import { html } from 'hono/html';
import { requestWhat } from '../../discord/request-text.ts';
import { t, type Locale, type MessageKey } from '../../i18n/index.ts';
import { REQUEST_NOTE_MAX_LENGTH, type RequestView } from '../../services/requests.ts';
import type { TeamRoleInvite } from '../../services/role-invites.ts';
import type { MercatoTeamView } from '../../services/roster-moves.ts';
import type { RosterMember } from '../../services/rosters.ts';
import { DESCRIPTION_MAX, type IdentityFieldError } from '../../services/team-identity.ts';
import type { TeamMember } from '../../services/team-staff.ts';
import { csrfField, formatWhen, pageOf, type Html, type Page } from '../layout.ts';
import { accountFields, colorPickers, HANDLE_EXAMPLES } from './register.ts';
import { mercatoStatusLine } from './roster-mercato.ts';
import { darkLogoForms, identityHead } from './team.ts';

// `/teams/:slug/manage`: the team's settings, in tabs: its identity, its players, its officials
// and its requests, each a page of its own (maintainer, 3 December 2026). The forms shown follow
// the core rule (`mayFile`); the services check it again on every POST.

/** The tabs, in order; the identity is the first, at `/teams/:slug/manage` itself. */
export const MANAGE_TABS = ['identity', 'players', 'officials', 'requests'] as const;
export type ManageTab = (typeof MANAGE_TABS)[number];

/** Where a tab is. */
export const manageTabPath = (slug: string, tab: ManageTab) =>
  tab === 'identity' ? `/teams/${slug}/manage` : `/teams/${slug}/manage/${tab}`;

/** What a form sends back with, read back from the address: anything else shows nothing. */
export const MANAGE_DONE = [
  'created',
  'filed',
  'applied',
  'changed',
  'withdrawn',
  'invite',
  'player_removed',
  'role_invite_changed',
  'role_invite_cancelled',
  'identity',
  'unchanged',
  'logo',
  'logo_dark',
  'profile',
  'role',
] as const;
export type ManageDone = (typeof MANAGE_DONE)[number];

const ERROR_KEYS = {
  not_official: 'team.error.not_official',
  not_allowed: 'team.error.not_allowed',
  owner_only: 'team.error.owner_only',
  queue_not_set: 'team.error.queue_not_set',
  already_requested: 'team.error.already_requested',
  not_linked: 'team.error.not_linked',
  no_season: 'team.error.no_season',
  team_not_found: 'team.error.team_not_found',
  team_required: 'team.error.team_not_found',
  already_on_team: 'team.error.already_on_team',
  not_on_team: 'team.error.not_on_team',
  owner_cannot_leave: 'team.error.owner_cannot_leave',
  role_full: 'team.error.role_full',
  not_staff: 'team.error.not_staff',
  not_found: 'request.error.not_found',
  not_pending: 'request.error.not_pending',
  not_yours: 'request.error.not_yours',
  reason_required: 'request.error.reason_required',
  member_not_found: 'web.manage.error.member_not_found',
  discord_unreachable: 'web.manage.error.discord_unreachable',
  invalid_role: 'web.manage.error.invalid_role',
  invite_not_found: 'web.me.error.invite_not_found',
  invite_answered: 'web.manage.error.invite_answered',
  invite_expired: 'web.manage.error.invite_expired',
  invalid_logo: 'web.register.error.invalid_logo',
  logo_too_big: 'web.register.error.logo_too_big',
  logo_not_transparent: 'web.register.error.logo_not_transparent',
  logo_dimensions: 'web.register.error.logo_dimensions',
  logo_not_stored: 'web.register.error.logo_not_stored',
  no_own_logo: 'web.manage.logoDark.error.no_own_logo',
  description_too_long: 'web.manage.profile.error.description_too_long',
  invalid_stream_url: 'web.manage.profile.error.invalid_stream_url',
  invalid_handle: 'web.register.error.invalid_handle',
  captain_leaving: 'web.rosterMercato.error.captain_leaving',
  not_in_lineup: 'web.rosterMercato.error.not_in_lineup',
  captain_not_starter: 'web.rosterMercato.error.captain_not_starter',
  too_many_starters: 'web.rosterMercato.error.too_many_starters',
  too_many_subs: 'web.rosterMercato.error.too_many_subs',
  not_started: 'web.rosterMercato.error.not_started',
} as const satisfies Record<string, MessageKey>;
export type ManageError = keyof typeof ERROR_KEYS;
export const isManageError = (value: string | undefined): value is ManageError =>
  value !== undefined && Object.hasOwn(ERROR_KEYS, value);

export type ManageFlash = { done: ManageDone } | { error: ManageError; max: number | null } | null;

export interface TeamManageData {
  tab: ManageTab;
  /** What the roster still has to do (M-58), on every tab; empty when nothing. */
  todo: Html | string;
  team: {
    name: string;
    tag: string;
    slug: string;
    clubSlug: string;
    clubName: string;
    logoKey: string | null;
    /** Its own colours, or its club's. */
    colors: string[];
  };
  /** The identity form: what is stored, or what was typed and why it was refused. */
  identity: {
    /** Its owner and managers, and league staff; others see the form closed. */
    canEdit: boolean;
    values: { name: string; tag: string; colors: string[]; clubColors: boolean };
    /** The club's colours, which a roster without its own wears. */
    clubColors: string[];
    errors: FieldErrors<IdentityFieldError>;
    /** With a refused rename: when the league's cooldown ends. */
    renameFrom: number | null;
    /** The team's Discord role name, where Ligo runs the league's server. */
    rolePreview: string | null;
    /** It has a logo of its own, not its club's. */
    ownLogo: boolean;
    /** Its own logo has a version for dark backgrounds (M-65). */
    darkLogo: boolean;
    /** What its page says of it. */
    profile: {
      description: string;
      canStream: boolean;
      streamUrl: string;
      /** Its own accounts on social networks, and its club's, which stand in. */
      handles: Record<SocialNetwork, string>;
      clubHandles: Record<SocialNetwork, string>;
    };
  };
  members: TeamMember[];
  /** The season's lineup, starters first, shown while the roster plays a season under way. */
  players: { name: string; role: string; captain: boolean }[];
  /**
   * Where the season's mercato stands for this roster, on the players' tab of a roster in play,
   * for those the mercato page lets in; null otherwise.
   */
  mercato: Extract<MercatoTeamView, { ok: true }> | null;
  /** The roster's own players, open all year (M-33, M-35). */
  roster: {
    /** It plays a season under way: that season's lineup is the mercato's. */
    inPlay: boolean;
    members: RosterMember[];
    max: number;
    /** Whether the viewer manages the players: an official who may add officials. */
    canManage: boolean;
    /** The link to share, for those who manage the players; null when none is in force. */
    inviteUrl: string | null;
    /** Its league has no mercato: the list is the season's lineup (maintainer, 4 December 2026). */
    mercatoOff: boolean;
  };
  /** The requests waiting for this roster. */
  requests: RequestView[];
  /**
   * Invitations from the team's Discord role (M-52, temporary), for the officials who manage its
   * players and league staff; empty for anyone else.
   */
  roleInvites: TeamRoleInvite[];
  /** League staff change the team directly, without a request. */
  staff: boolean;
  /** A roster in no competition yet (M-33): its officials change it at once. */
  free: boolean;
  /** The viewer's highest role for the roster, when they hold one. */
  myRole: TeamRole | null;
  csrf: string;
  timeZone: string;
  flash: ManageFlash;
}

const ROLE_KEYS = {
  owner: 'team.role.owner',
  club_manager: 'team.role.club_manager',
  manager: 'team.role.manager',
  coach: 'team.role.coach',
} as const;

function flashView(locale: Locale, flash: ManageFlash): Html | string {
  if (!flash) return '';
  if ('done' in flash) {
    return html`<p class="card flash">${t(locale, `web.manage.done.${flash.done}`)}</p>`;
  }
  return html`<p class="card flash error">
    ${t(locale, ERROR_KEYS[flash.error], { max: flash.max ?? '?' })}
  </p>`;
}

const noteField = (locale: Locale) =>
  html`<label
    >${t(locale, 'web.manage.note')}
    <input type="text" name="note" maxlength="${REQUEST_NOTE_MAX_LENGTH}"
  /></label>`;

const usernameField = (locale: Locale) =>
  html`<label
      >${t(locale, 'web.manage.username')}
      <input type="text" name="username" required maxlength="32" autocomplete="off"
    /></label>
    <p class="muted">${t(locale, 'web.manage.usernameHelp')}</p>`;

// As the officials read it about their player.
const PLAYER_GAP_KEYS = {
  game_account: 'web.registration.playerGap.game_account',
  nationality: 'web.registration.playerGap.nationality',
} as const satisfies Record<string, MessageKey>;

/**
 * The roster's own players, open all year (M-33, M-35): each with what they still have to
 * complete, its invitation link for the officials who manage them, and removal.
 */
function openPlayers(locale: Locale, data: TeamManageData, base: string): Html {
  const { roster } = data;
  // Without mercato, the list is the lineup: each player shows their place in it.
  const lineup = roster.mercatoOff ? data.mercato?.lineup : undefined;
  const count = t(locale, 'web.manage.playersCount', {
    count: roster.members.length,
    max: roster.max,
  });
  const members =
    roster.members.length === 0
      ? html`<p class="muted">${t(locale, 'web.manage.noPlayers')}</p>`
      : html`<ul class="card">
          ${roster.members.map((member) => {
            const gaps = member.gaps.filter(
              (gap): gap is keyof typeof PLAYER_GAP_KEYS => gap in PLAYER_GAP_KEYS,
            );
            const place = lineup?.find((entry) => entry.playerId === member.playerId);
            return html`<li>
              ${member.name}
              ${place ? html`<span class="muted">· ${placeText(locale, place)}</span>` : ''}
              ${
                gaps.length > 0
                  ? html`<span class="muted"
                      >· ${t(locale, 'web.manage.playerGaps')}
                      ${gaps.map((gap) => t(locale, PLAYER_GAP_KEYS[gap])).join(', ')}</span
                    >`
                  : ''
              }
              ${
                roster.canManage
                  ? html`<form
                      method="post"
                      action="${base}/players/${member.playerId}/remove"
                      class="inline"
                    >
                      ${csrfField(data.csrf)}
                      <button type="submit">${t(locale, 'web.manage.remove')}</button>
                    </form>`
                  : ''
              }
              ${place && roster.canManage ? roleButtons(locale, data, place) : ''}
            </li>`;
          })}
        </ul>`;
  const invite = !roster.canManage
    ? ''
    : roster.inviteUrl
      ? html`<div class="card">
          <p>${t(locale, 'web.manage.inviteShare')}</p>
          <p><code>${roster.inviteUrl}</code></p>
          <form method="post" action="${base}/invite">
            ${csrfField(data.csrf)}
            <input type="hidden" name="renew" value="1" />
            <button type="submit">${t(locale, 'web.manage.inviteRenew')}</button>
          </form>
        </div>`
      : html`<form class="card" method="post" action="${base}/invite">
          ${csrfField(data.csrf)}
          <p>${t(locale, 'web.manage.inviteNone')}</p>
          <button type="submit">${t(locale, 'web.manage.inviteCreate')}</button>
        </form>`;
  return html`<h2 id="players">${t(locale, 'web.team.players')}</h2>
    <p class="muted">${count}</p>
    ${members} ${invite}`;
}

/**
 * The lineup of the season under way: it changes through the mercato (M-29), on the roster's
 * mercato page, whose state this says in a sentence; the way there only while a move can be filed.
 */
function seasonLineup(locale: Locale, data: TeamManageData): Html {
  const { mercato } = data;
  return html`<h2>${t(locale, 'web.manage.seasonLineup')}</h2>
    ${
      data.players.length === 0
        ? html`<p class="muted">${t(locale, 'web.manage.noPlayers')}</p>`
        : html`<ul class="card">
            ${data.players.map(
              (entry) =>
                html`<li>
                  ${entry.name}
                  <span class="muted"
                    >·
                    ${t(
                      locale,
                      entry.role === 'sub' ? 'web.registration.sub' : 'web.registration.starter',
                    )}${entry.captain ? html` · ${t(locale, 'web.registration.captain')}` : ''}</span
                  >
                </li>`,
            )}
          </ul>`
    }
    ${
      mercato
        ? html`<p class="card">
            ${mercatoStatusLine(locale, mercato)}
            ${
              mercato.canFile
                ? html`<br /><a class="btn btn-p" href="/teams/${mercato.team.slug}/mercato"
                      >${t(locale, 'web.manage.changeLineup')}</a
                    >`
                : ''
            }
          </p>`
        : ''
    }`;
}

// Cancelled invitations are never listed; one would read as declined.
const INVITE_STATE_KEYS = {
  accepted: 'web.manage.roleInvite.accepted',
  declined: 'web.manage.roleInvite.declined',
  expired: 'web.manage.roleInvite.expired',
  cancelled: 'web.manage.roleInvite.declined',
} as const satisfies Record<string, MessageKey>;

/**
 * TEMPORARY, Season 3 only (M-52): the holders of the team's Discord role invited to its lineup.
 * An open invitation can be made a starter's or a substitute's, or cancelled.
 */
function roleInvitesView(locale: Locale, data: TeamManageData, base: string): Html | string {
  if (data.roleInvites.length === 0) return '';
  const until = (at: number) => formatWhen(locale, at, data.timeZone);
  return html`<h2 id="role-invites">${t(locale, 'web.manage.roleInvites')}</h2>
    <p class="muted">${t(locale, 'web.manage.roleInvitesHelp')}</p>
    <ul class="card">
      ${data.roleInvites.map((invite) => {
        const role = t(
          locale,
          invite.role === 'sub' ? 'web.registration.sub' : 'web.registration.starter',
        );
        if (invite.state !== 'pending') {
          return html`<li>
            ${invite.displayName}
            <span class="muted"
              >·
              ${invite.state === 'accepted' ? html`${role} · ` : ''}${t(
                locale,
                INVITE_STATE_KEYS[invite.state],
              )}</span
            >
          </li>`;
        }
        const action = `${base}/role-invites/${String(invite.id)}`;
        return html`<li>
          ${invite.displayName}
          <span class="muted"
            >·
            ${t(locale, 'web.manage.roleInvite.pending', { until: until(invite.expiresAt) })}${
              invite.dm === 'failed'
                ? html` · <strong>${t(locale, 'web.manage.roleInvite.undelivered')}</strong>`
                : ''
            }</span
          >
          <form method="post" action="${action}" class="inline">
            ${csrfField(data.csrf)}
            <select
              name="change"
              aria-label="${t(locale, 'web.manage.role')} · ${invite.displayName}"
            >
              <option value="player" ${invite.role === 'player' ? 'selected' : ''}>
                ${t(locale, 'web.registration.starter')}
              </option>
              <option value="sub" ${invite.role === 'sub' ? 'selected' : ''}>
                ${t(locale, 'web.registration.sub')}
              </option>
            </select>
            <button type="submit">${t(locale, 'web.manage.roleInvite.save')}</button>
          </form>
          <form method="post" action="${action}" class="inline">
            ${csrfField(data.csrf)}
            <input type="hidden" name="change" value="cancel" />
            <button type="submit">${t(locale, 'web.manage.roleInvite.cancel')}</button>
          </form>
        </li>`;
      })}
    </ul>`;
}

const TAB_KEYS = {
  identity: 'web.manage.tab.identity',
  players: 'web.manage.tab.players',
  officials: 'web.manage.tab.officials',
  requests: 'web.manage.tab.requests',
} as const satisfies Record<ManageTab, MessageKey>;

function tabBar(locale: Locale, data: TeamManageData): Html {
  // A roster in no competition has no league staff, so no requests.
  const tabs = MANAGE_TABS.filter((tab) => tab !== 'requests' || !data.free);
  return html`<nav class="tabs" aria-label="${t(locale, 'web.manage.tabs')}">
    <ul>
      ${tabs.map(
        (tab) =>
          html`<li>
            <a
              href="${manageTabPath(data.team.slug, tab)}"
              ${tab === data.tab ? html`aria-current="page"` : ''}
              >${t(locale, TAB_KEYS[tab])}</a
            >
          </li>`,
      )}
    </ul>
  </nav>`;
}

const IDENTITY_ERROR_KEYS = {
  invalid_roster_name: 'web.register.error.invalid_roster_name',
  invalid_tag: 'web.register.error.invalid_tag',
  invalid_colors: 'web.register.error.invalid_colors',
  name_taken: 'web.register.error.name_taken',
  tag_taken: 'web.register.error.tag_taken',
  rename_cooldown: 'web.manage.identity.error.rename_cooldown',
} as const satisfies Record<IdentityFieldError, MessageKey>;

/**
 * Who the team is, as its public page shows it, and the form to change its name, tag and
 * colours. Changes apply at once (maintainer, 3 December 2026).
 */
function identityTab(locale: Locale, data: TeamManageData, base: string): Html {
  const { team, identity } = data;
  const { values } = identity;
  const title = html`${team.name} <span class="muted">(${team.tag})</span>`;
  const sub = html`${t(locale, 'web.team.club')}
    <a href="/clubs/${team.clubSlug}">${team.clubName}</a>`;
  const fieldError = (field: string): Html | string => {
    const found = identity.errors.filter((entry) => entry.field === field);
    if (found.length === 0) return '';
    const when =
      identity.renameFrom === null ? '' : formatWhen(locale, identity.renameFrom, data.timeZone);
    return html`<p class="field-error">
      ${found.map((entry) => t(locale, IDENTITY_ERROR_KEYS[entry.error], { when })).join(' ')}
    </p>`;
  };
  const role = identity.rolePreview
    ? html`<p class="muted">
        ${t(locale, 'web.manage.identity.role', { role: identity.rolePreview })}
      </p>`
    : '';
  return html`${identityHead(title, team, sub)}
    <form class="card" method="post" action="${base}/identity">
      ${csrfField(data.csrf)}
      <fieldset ${identity.canEdit ? '' : 'disabled'}>
        <legend>${t(locale, 'web.manage.identity.legend')}</legend>
        <label for="name">${t(locale, 'web.register.roster.name')}</label>
        <input id="name" name="name" type="text" maxlength="40" required value="${values.name}" />
        ${fieldError('name')}
        <label for="tag">${t(locale, 'web.register.roster.tag')}</label>
        <input id="tag" name="tag" type="text" maxlength="12" required value="${values.tag}" />
        <p class="muted">${t(locale, 'web.register.roster.tagHint')}</p>
        ${fieldError('tag')} ${role}
        <label>${t(locale, 'web.register.roster.colors')}</label>
        <label>
          <input
            type="checkbox"
            name="club_colors"
            value="1"
            ${values.clubColors ? 'checked' : ''}
          />
          ${t(locale, 'web.manage.identity.clubColors')}
        </label>
        <p class="colors" data-colors>
          ${colorPickers(locale, values.colors)}
          <button type="button" data-add-color hidden>
            ${t(locale, 'web.register.roster.addColor')}
          </button>
        </p>
        <script src="/static/colors.js" defer></script>
        <p class="muted">${t(locale, 'web.register.roster.colorsHint')}</p>
        ${fieldError('colors')}
        <p class="muted">${t(locale, 'web.manage.identity.help')}</p>
        <button type="submit" class="btn btn-p">${t(locale, 'web.manage.identity.save')}</button>
      </fieldset>
    </form>
    <form class="card" method="post" action="${base}/logo" enctype="multipart/form-data">
      ${csrfField(data.csrf)}
      <fieldset ${identity.canEdit ? '' : 'disabled'}>
        <legend>${t(locale, 'web.manage.logo.legend')}</legend>
        <label for="logo">${t(locale, 'web.manage.logo.file')}</label>
        <input id="logo" name="logo" type="file" accept="image/png" required />
        <p class="muted">${t(locale, 'web.register.roster.logoHint')}</p>
        <button type="submit">${t(locale, 'web.manage.logo.send')}</button>
      </fieldset>
    </form>
    ${
      identity.ownLogo
        ? darkLogoForms(locale, `${base}/logo-dark`, data.csrf, {
            canEdit: identity.canEdit,
            hasDark: identity.darkLogo,
          })
        : ''
    }
    <form class="card" method="post" action="${base}/profile">
      ${csrfField(data.csrf)}
      <fieldset ${identity.canEdit ? '' : 'disabled'}>
        <legend>${t(locale, 'web.manage.profile.legend')}</legend>
        <label for="description">${t(locale, 'web.manage.profile.description')}</label>
        <textarea id="description" name="description" rows="4" maxlength="${DESCRIPTION_MAX}">
${identity.profile.description}</textarea>
        <label>
          <input
            type="checkbox"
            name="can_stream"
            value="1"
            ${identity.profile.canStream ? 'checked' : ''}
          />
          ${t(locale, 'web.register.roster.canStream')}
        </label>
        <label for="stream_url">${t(locale, 'web.manage.profile.streamUrl')}</label>
        <input
          id="stream_url"
          name="stream_url"
          type="url"
          maxlength="200"
          placeholder="https://twitch.tv/…"
          value="${identity.profile.streamUrl}"
        />
        ${accountFields(
          locale,
          'handle_',
          identity.profile.handles,
          placeholdersOf(identity.profile.clubHandles),
        )}
        <p class="muted">${t(locale, 'web.manage.profile.handleHint')}</p>
        <button type="submit">${t(locale, 'web.manage.identity.save')}</button>
      </fieldset>
    </form>
    ${
      identity.canEdit && identity.ownLogo
        ? html`<form class="card" method="post" action="${base}/logo">
            ${csrfField(data.csrf)}
            <input type="hidden" name="club_logo" value="1" />
            <button type="submit">${t(locale, 'web.manage.logo.club')}</button>
          </form>`
        : ''
    }`;
}

/** The club's account where it has one, for that is what an empty field means. */
function placeholdersOf(clubHandles: Record<SocialNetwork, string>): Record<SocialNetwork, string> {
  const of = (network: SocialNetwork) =>
    clubHandles[network] === '' ? HANDLE_EXAMPLES[network] : `@${clubHandles[network]}`;
  return { x: of('x'), instagram: of('instagram'), bluesky: of('bluesky') };
}

/** A player's place in the lineup: starter or substitute, and captain. */
function placeText(locale: Locale, place: { role: string; captain: boolean }): string {
  const role = t(
    locale,
    place.role === 'sub' ? 'web.registration.sub' : 'web.registration.starter',
  );
  return place.captain ? `${role} · ${t(locale, 'web.registration.captain')}` : role;
}

/**
 * Without mercato: a starter made a substitute or back, or named captain, at once, through the
 * mercato page's own route, which answers on this tab.
 */
function roleButtons(
  locale: Locale,
  data: TeamManageData,
  place: { playerId: number; role: string; captain: boolean; startsAt: number | null },
): Html | string {
  if (place.captain) return '';
  const action = `/teams/${data.team.slug}/mercato/role`;
  const form = (fields: Html, label: MessageKey) =>
    html`<form class="inline" method="post" action="${action}">
      ${csrfField(data.csrf)}
      <input type="hidden" name="from" value="manage" />
      ${fields}
      <button type="submit">${t(locale, label)}</button>
    </form>`;
  const to = place.role === 'player' ? 'sub' : 'player';
  return html`${form(
    html`<input type="hidden" name="player" value="${String(place.playerId)}" />
      <input type="hidden" name="role" value="${to}" />`,
    to === 'sub' ? 'web.rosterMercato.toSub' : 'web.rosterMercato.toStarter',
  )}
  ${
    place.role === 'player' && place.startsAt === null
      ? form(
          html`<input type="hidden" name="captain" value="${String(place.playerId)}" />`,
          'web.rosterMercato.makeCaptain',
        )
      : ''
  }`;
}

/** The roster's players: its own, the season's lineup, and the role invitations (M-52). */
function playersTab(locale: Locale, data: TeamManageData, base: string): Html {
  const lineup = !data.roster.inPlay
    ? ''
    : data.roster.mercatoOff
      ? data.mercato
        ? html`<p class="card">${mercatoStatusLine(locale, data.mercato)}</p>`
        : ''
      : seasonLineup(locale, data);
  return html`${openPlayers(locale, data, base)} ${lineup} ${roleInvitesView(locale, data, base)}`;
}

/** The roster's officials and the forms to change them, as `/team` offers them; leaving last. */
function officialsTab(locale: Locale, data: TeamManageData, base: string): Html {
  const { team, staff, myRole, free } = data;
  // Changes apply at once for league staff and for a roster in no competition.
  const direct = staff || free;
  const may = (kind: 'team_owner' | 'team_member_remove') =>
    staff || (myRole !== null && mayFile(kind, myRole, false).ok);
  const addRoles = ADDABLE_TEAM_ROLES.filter(
    (role) => staff || (myRole !== null && mayFile('team_member_add', myRole, false, role).ok),
  );
  const canRemove = may('team_member_remove');

  const members = html`<ul class="card">
    ${data.members.map(
      (member) =>
        html`<li>
          ${member.displayName}
          <span class="muted">· ${t(locale, ROLE_KEYS[member.role])}</span>
          ${
            canRemove && member.role !== 'owner' && member.discordUserId !== null
              ? html`<form method="post" action="${base}/remove" class="inline">
                  ${csrfField(data.csrf)}
                  <input type="hidden" name="member" value="${member.discordUserId}" />
                  <input type="hidden" name="name" value="${member.displayName}" />
                  <button type="submit">${t(locale, 'web.manage.remove')}</button>
                </form>`
              : ''
          }
        </li>`,
    )}
  </ul>`;

  const addForm =
    addRoles.length > 0
      ? html`<h2>${t(locale, 'web.manage.add')}</h2>
          <form class="card" method="post" action="${base}/add">
            ${csrfField(data.csrf)} ${usernameField(locale)}
            <label
              >${t(locale, 'web.manage.role')}
              <select name="role">
                ${addRoles.map(
                  (role) => html`<option value="${role}">${t(locale, ROLE_KEYS[role])}</option>`,
                )}
              </select></label
            >
            ${direct ? '' : noteField(locale)}
            <button type="submit">
              ${t(locale, direct ? 'web.manage.apply' : 'web.manage.ask')}
            </button>
          </form>`
      : '';

  const ownerForm = may('team_owner')
    ? html`<h3>${t(locale, 'web.manage.owner')}</h3>
        <form class="card" method="post" action="${base}/owner">
          ${csrfField(data.csrf)}
          <p class="muted">${t(locale, 'web.manage.ownerHelp')}</p>
          ${usernameField(locale)} ${direct ? '' : noteField(locale)}
          <button type="submit">
            ${t(locale, direct ? 'web.manage.apply' : 'web.manage.ask')}
          </button>
        </form>`
    : '';

  const leaveForm =
    myRole !== null && mayFile('team_member_remove', myRole, true).ok
      ? html`<h3>${t(locale, 'web.manage.leave')}</h3>
          <form class="card" method="post" action="${base}/leave">
            ${csrfField(data.csrf)}
            <label
              ><input type="checkbox" name="confirm" value="yes" required />
              ${t(locale, 'web.manage.leaveConfirm', { team: team.name })}</label
            >
            <button type="submit">${t(locale, 'web.manage.leave')}</button>
          </form>`
      : '';

  // Handing the club over and leaving cannot be undone from here: apart, at the bottom.
  const sensitive =
    ownerForm === '' && leaveForm === ''
      ? ''
      : html`<h2>${t(locale, 'web.manage.sensitive')}</h2>
          ${ownerForm} ${leaveForm}`;

  return html`<h2>${t(locale, 'web.manage.officials')}</h2>
    ${members} ${addForm} ${sensitive}`;
}

/** The requests waiting for the roster; staff answer them elsewhere, officials withdraw them. */
function requestsTab(locale: Locale, data: TeamManageData, base: string): Html {
  return html`<h2>${t(locale, 'web.manage.requests')}</h2>
    ${
      data.requests.length === 0
        ? html`<p class="muted">${t(locale, 'web.manage.noRequests')}</p>`
        : html`<ul class="card">
            ${data.requests.map(
              (request) =>
                html`<li>
                  ${requestWhat(locale, request, (person) => person.displayName)}
                  <span class="muted"
                    >·
                    ${t(locale, 'web.manage.requestedBy', {
                      name: request.requester.displayName,
                      when: formatWhen(locale, request.requestedAt, data.timeZone),
                    })}</span
                  >
                  ${
                    data.staff
                      ? ''
                      : html`<form
                          method="post"
                          action="${base}/requests/${request.id}/withdraw"
                          class="inline"
                        >
                          ${csrfField(data.csrf)}
                          <button type="submit">${t(locale, 'web.manage.withdraw')}</button>
                        </form>`
                  }
                </li>`,
            )}
          </ul>`
    }`;
}

/** One tab of the team's settings, under the links and the tab bar every tab shares. */
export function teamManagePage(locale: Locale, data: TeamManageData): Page {
  const { team, myRole } = data;
  const base = `/teams/${team.slug}/manage`;
  // How changes apply here, true of every tab.
  const intro = data.free
    ? 'web.manage.introFree'
    : data.staff
      ? 'web.manage.introStaff'
      : 'web.manage.intro';
  const body =
    data.tab === 'identity'
      ? identityTab(locale, data, base)
      : data.tab === 'players'
        ? playersTab(locale, data, base)
        : data.tab === 'officials'
          ? officialsTab(locale, data, base)
          : requestsTab(locale, data, base);
  return pageOf(
    t(locale, 'web.manage.title', { team: team.name }),
    html`<h1>${t(locale, 'web.manage.title', { team: team.name })}</h1>
      <p>
        <a href="/teams/${team.slug}">${t(locale, 'web.manage.publicPage')}</a>
        ${
          myRole === 'owner' || myRole === 'club_manager'
            ? html` ·
                <a href="/clubs/${team.clubSlug}/rosters/new"
                  >${t(locale, 'web.manage.addRoster')}</a
                >
                · <a href="/clubs/${team.clubSlug}/manage">${t(locale, 'web.manage.club')}</a>`
            : ''
        }
        ${
          data.roster.inPlay && !data.roster.mercatoOff && (data.roster.canManage || data.staff)
            ? html` ·
                <a href="/teams/${team.slug}/mercato">${t(locale, 'web.manage.mercatoLink')}</a>`
            : ''
        }
      </p>
      ${tabBar(locale, data)} ${flashView(locale, data.flash)} ${data.todo}
      <p class="muted">${t(locale, intro)}</p>
      ${body}`,
  );
}
