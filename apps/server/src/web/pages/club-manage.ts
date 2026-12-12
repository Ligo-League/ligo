import type { FieldErrors } from '@ligo/core';
import { html } from 'hono/html';
import { t, type Locale, type MessageKey } from '../../i18n/index.ts';
import type { ClubDetailsError } from '../../services/club-identity.ts';
import { csrfField, pageOf, type Html, type Page } from '../layout.ts';
import { clubFields, colorPickers, type RegisterValues } from './register.ts';
import { darkLogoForms, identityHead } from './team.ts';

// `/clubs/:slug/manage`: the club's own settings, for its owner and managers and the group's
// admins (maintainer, 3 December 2026). Its rosters' settings are each roster's.

export const CLUB_DONE = ['details', 'unchanged', 'logo', 'logo_dark'] as const;
export type ClubDone = (typeof CLUB_DONE)[number];

const LOGO_ERROR_KEYS = {
  invalid_logo: 'web.register.error.invalid_logo',
  logo_too_big: 'web.register.error.logo_too_big',
  logo_not_transparent: 'web.register.error.logo_not_transparent',
  logo_dimensions: 'web.register.error.logo_dimensions',
  logo_not_stored: 'web.register.error.logo_not_stored',
  no_own_logo: 'web.manage.logoDark.error.no_own_logo',
} as const satisfies Record<string, MessageKey>;
export type ClubLogoError = keyof typeof LOGO_ERROR_KEYS;
export const isClubLogoError = (value: string | undefined): value is ClubLogoError =>
  value !== undefined && Object.hasOwn(LOGO_ERROR_KEYS, value);

export type ClubSettingsValues = Pick<
  RegisterValues,
  | 'clubName'
  | 'clubCity'
  | 'clubLegalStatus'
  | 'clubHandles'
  | 'clubSocials'
  | 'clubDiscord'
  | 'colors'
>;

export interface ClubManageData {
  club: {
    name: string;
    slug: string;
    logoKey: string | null;
    /** Its logo's version for dark backgrounds (M-65). */
    logoDarkKey: string | null;
    colors: string[];
  };
  values: ClubSettingsValues;
  errors: FieldErrors<ClubDetailsError>;
  flash: { done: ClubDone } | { error: ClubLogoError } | null;
  csrf: string;
}

export function clubManagePage(locale: Locale, data: ClubManageData): Page {
  const { club } = data;
  const base = `/clubs/${club.slug}/manage`;
  const fieldError = (...fields: string[]): Html | string => {
    const found = data.errors.filter((entry) => fields.includes(entry.field));
    return found.length === 0
      ? ''
      : html`<p class="field-error">
          ${found.map((entry) => t(locale, `web.register.error.${entry.error}`)).join(' ')}
        </p>`;
  };
  const flash = !data.flash
    ? ''
    : 'done' in data.flash
      ? html`<p class="card flash">${t(locale, `web.club.manage.done.${data.flash.done}`)}</p>`
      : html`<p class="card flash error">${t(locale, LOGO_ERROR_KEYS[data.flash.error])}</p>`;
  const title = t(locale, 'web.manage.title', { team: club.name });
  return pageOf(
    title,
    html`<h1>${title}</h1>
      <p><a href="/clubs/${club.slug}">${t(locale, 'web.club.manage.publicPage')}</a></p>
      ${flash}
      <p class="muted">${t(locale, 'web.club.manage.intro')}</p>
      ${identityHead(club.name, club)}
      <form class="card" method="post" action="${base}">
        ${csrfField(data.csrf)}
        <fieldset>
          <legend>${t(locale, 'web.club.manage.details')}</legend>
          ${clubFields(locale, data.values, fieldError)}
          <label>${t(locale, 'web.register.roster.colors')}</label>
          <p class="colors" data-colors>
            ${colorPickers(locale, data.values.colors)}
            <button type="button" data-add-color hidden>
              ${t(locale, 'web.register.roster.addColor')}
            </button>
          </p>
          <script src="/static/colors.js" defer></script>
          <p class="muted">${t(locale, 'web.club.manage.colorsHint')}</p>
          ${fieldError('colors')}
          <button type="submit" class="btn btn-p">${t(locale, 'web.manage.identity.save')}</button>
        </fieldset>
      </form>
      <form class="card" method="post" action="${base}/logo" enctype="multipart/form-data">
        ${csrfField(data.csrf)}
        <fieldset>
          <legend>${t(locale, 'web.manage.logo.legend')}</legend>
          <label for="logo">${t(locale, 'web.manage.logo.file')}</label>
          <input id="logo" name="logo" type="file" accept="image/png" required />
          <p class="muted">${t(locale, 'web.register.roster.logoHint')}</p>
          <button type="submit">${t(locale, 'web.manage.logo.send')}</button>
        </fieldset>
      </form>
      ${
        data.club.logoKey
          ? darkLogoForms(locale, `${base}/logo-dark`, data.csrf, {
              canEdit: true,
              hasDark: data.club.logoDarkKey !== null,
            })
          : ''
      }`,
  );
}
