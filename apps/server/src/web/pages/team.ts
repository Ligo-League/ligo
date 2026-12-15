import { html } from 'hono/html';
import { t, type Locale } from '../../i18n/index.ts';
import { playerPath } from '../../services/paths.ts';
import type { TeamPage } from '../../services/site.ts';
import type { PastSeason } from '../../services/team-results.ts';
import { csrfField, panel, safeColor, type Html, type Page } from '../layout.ts';
import { matchLabel, matchRows, teamName } from '../parts.ts';
import { historyPanel } from './team-history.ts';
import { pastSeasonsPanel } from './team-results.ts';

type Data = Extract<TeamPage, { ok: true }>;

/**
 * The forms for a logo's version on dark backgrounds (M-65), on a team's or a club's settings:
 * send one, and remove it when there is one. `action` receives the file as `logo`, or `remove`.
 */
export function darkLogoForms(
  locale: Locale,
  action: string,
  csrf: string,
  state: { canEdit: boolean; hasDark: boolean },
): Html {
  return html`<form class="card" method="post" action="${action}" enctype="multipart/form-data">
      ${csrfField(csrf)}
      <fieldset ${state.canEdit ? '' : 'disabled'}>
        <legend>${t(locale, 'web.manage.logoDark.legend')}</legend>
        <label for="logo_dark">${t(locale, 'web.manage.logo.file')}</label>
        <input id="logo_dark" name="logo" type="file" accept="image/png" required />
        <p class="muted">${t(locale, 'web.manage.logoDark.hint')}</p>
        <button type="submit">${t(locale, 'web.manage.logoDark.send')}</button>
      </fieldset>
    </form>
    ${
      state.canEdit && state.hasDark
        ? html`<form class="card" method="post" action="${action}">
            ${csrfField(csrf)}
            <input type="hidden" name="remove" value="1" />
            <button type="submit">${t(locale, 'web.manage.logoDark.remove')}</button>
          </form>`
        : ''
    }`;
}
const ROLE_KEYS = {
  owner: 'team.role.owner',
  club_manager: 'team.role.club_manager',
  manager: 'team.role.manager',
  coach: 'team.role.coach',
} as const;
const roleKey = (role: string) =>
  role in ROLE_KEYS ? ROLE_KEYS[role as keyof typeof ROLE_KEYS] : null;

/** A team or club heading: its logo, its name, its colours, and a line below. */
export function identityHead(
  title: Html | string,
  look: { logoKey: string | null; colors: readonly string[] },
  sub: Html | string = '',
): Html {
  const logoName = look.logoKey?.match(/^logos\/([a-z0-9][a-z0-9_-]{0,63})\.png$/)?.[1];
  const colors = look.colors.flatMap((color) => safeColor(color) ?? []);
  return html`<div
    class="head team-head"
    ${colors[0] ? html`style="border-top: 3px solid ${colors[0]}"` : ''}
  >
    ${
      logoName
        ? html`<img class="logo-l" src="/logos/light/${logoName}.png" alt="" /><img
              class="logo-d"
              src="/logos/dark/${logoName}.png"
              alt=""
              loading="lazy"
            />`
        : ''
    }
    <div>
      <h1>${title}</h1>
      <div class="sub">${sub}</div>
      ${
        colors.length > 0
          ? html`<div class="swatches">
              ${colors.map((color) => html`<span style="background: ${color}"></span>`)}
            </div>`
          : ''
      }
    </div>
  </div>`;
}

/**
 * `/teams/:slug`: the team, its club, its officials, its matches of the latest season, and its
 * closed seasons (`past`).
 * `canManage`: the viewer is its owner or one of its managers, who get a way to its settings.
 */
export function teamPageView(
  locale: Locale,
  page: Data,
  past: readonly PastSeason[],
  viewer: { canManage: boolean } = { canManage: false },
): Page {
  const { team, season } = page;
  const title = html`${team.name} <span class="muted">(${team.tag})</span>`;
  const seasonLink = season
    ? html`<a href="${season.competition.path}/${season.season.slug}"
        >${t(locale, 'web.team.season', {
          competition: season.competition.name,
          season: season.season.name,
          division: season.division,
        })}</a
      >`
    : html`<span class="muted">${t(locale, 'web.team.noSeason')}</span>`;
  const settings = viewer.canManage
    ? html` ·
        <a class="btn btn-s" href="/teams/${team.slug}/manage"
          >${t(locale, 'web.team.settings')}</a
        >`
    : '';
  const sub = html`${t(locale, 'web.team.club')}
    <a href="/clubs/${page.club.slug}">${page.club.name}</a> · ${seasonLink}${settings}`;
  const roster =
    page.players.length > 0
      ? panel(
          t(locale, 'web.team.players'),
          html`<ul class="lu">
            ${page.players.map(
              (entry) =>
                html`<li>
                  <span
                    ><a href="${playerPath(entry.slug)}">${entry.name}</a>${
                      entry.captain
                        ? html`<span class="cap" title="${t(locale, 'web.registration.captain')}"
                            >C</span
                          >`
                        : ''
                    }</span
                  >
                  <span class="role"
                    >${t(
                      locale,
                      entry.role === 'sub' ? 'web.registration.sub' : 'web.registration.starter',
                    )}${entry.captain ? html` · ${t(locale, 'web.registration.captain')}` : ''}</span
                  >
                </li>`,
            )}
          </ul>`,
        )
      : page.members.length > 0
        ? panel(
            t(locale, 'web.team.players'),
            html`<p class="muted">${t(locale, 'web.team.membersNote')}</p>
              <ul class="lu">
                ${page.members.map(
                  (member) =>
                    html`<li><a href="${playerPath(member.slug)}">${member.name}</a></li>`,
                )}
              </ul>`,
          )
        : '';
  // Played first, latest on top; then those to play, soonest first.
  const played = page.matches.filter((line) => line.result !== null).reverse();
  const toPlay = page.matches.filter((line) => line.result === null);
  const tz = season?.competition.timeZone ?? 'Europe/Paris';
  const matches =
    page.matches.length > 0 && season
      ? html`${toPlay.length > 0 ? panel(t(locale, 'web.frame.toPlay'), matchRows(locale, toPlay, tz)) : ''}
        ${
          played.length > 0
            ? panel(
                t(locale, 'web.team.matches'),
                matchRows(locale, played, tz, matchLabel(locale)),
              )
            : ''
        }`
      : html`<p class="card muted">${t(locale, 'web.team.noMatches')}</p>`;
  const officials = panel(
    t(locale, 'web.team.officials'),
    page.officials.length > 0
      ? html`<dl class="kv">
          ${page.officials.map((official) => {
            const key = roleKey(official.role);
            return html`<dt>${key ? t(locale, key) : ''}</dt>
              <dd>${official.name}</dd>`;
          })}
        </dl>`
      : html`<p class="muted">${t(locale, 'web.team.noOfficials')}</p>`,
  );
  const { about } = page;
  const aboutPanel =
    about.description !== null || about.streamUrl !== null
      ? panel(
          t(locale, 'web.team.about'),
          html`${about.description !== null ? html`<p class="lines">${about.description}</p>` : ''}
          ${
            about.streamUrl !== null
              ? html`<p>
                  <a href="${about.streamUrl}" rel="noopener nofollow ugc" target="_blank"
                    >${t(locale, 'web.team.watch')}</a
                  >
                </p>`
              : ''
          }`,
        )
      : '';
  const siblings =
    page.siblings.length > 0
      ? panel(
          t(locale, 'web.frame.siblings'),
          html`<ul class="wl">
            ${page.siblings.map((sibling) => html`<li>${teamName(sibling)}</li>`)}
          </ul>`,
        )
      : '';
  return {
    title: team.name,
    body: html`${identityHead(title, team, sub)} ${roster} ${matches}
    ${pastSeasonsPanel(locale, past)}`,
    crumbs: [
      [page.club.name, `/clubs/${page.club.slug}`],
      [team.name, null],
    ],
    side: html`${aboutPanel} ${officials} ${siblings} ${historyPanel(locale, page)}`,
  };
}
