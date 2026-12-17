import type { UploaderConfig } from '@ligo/uploader';
import { html } from 'hono/html';
import { t, type Locale } from '../../i18n/index.ts';
import type { LinkError, TeamAccounts } from '../../services/replay-accounts.ts';
import { csrfField, pageOf, type Html, type Page } from '../layout.ts';

// `/matches/:id/replays` (design doc section 8, upload flow): the explanation, and the uploader
// island (`/static/uploader.js`), which reads its configuration from the page. Without scripts,
// or while the server has no parser build, the page says so.

export const LINK_ERRORS = [
  'no_links',
  'same_player',
  'two_teams',
  'wrong_status',
] as const satisfies readonly LinkError[];
export type LinkFlash = { done: true } | { error: LinkError } | null;

/** Who played: the team says which of its players each name of the replays is (M-64). */
function playersCard(
  locale: Locale,
  action: string,
  team: TeamAccounts,
  flash: LinkFlash,
  csrf: string,
): Html | string {
  if (team.accounts.length === 0 && team.waiting === 0) return '';
  const { players } = team;
  const choice = (row: TeamAccounts['accounts'][number]) =>
    html`<select name="player_${row.key}" aria-label="${row.name}">
        <option value="">${t(locale, 'web.replayReview.players.unknown')}</option>
        ${players.map(
          (entry) =>
            html`<option
              value="${String(entry.playerId)}"
              ${row.suggested === entry.playerId ? 'selected' : ''}
            >
              ${entry.name}
            </option>`,
        )}
      </select>
      ${
        row.suggested === null
          ? ''
          : html`<span class="muted">${t(locale, 'web.replayReview.players.suggested')}</span>`
      }`;
  const open = players.length > 0 && team.accounts.some((row) => row.linked === null);
  const group = (index: 0 | 1) => {
    const rows = team.accounts.filter((row) => row.group === index);
    if (rows.length === 0) return '';
    return html`<h3>${t(locale, 'web.replayReview.players.group', { n: index + 1 })}</h3>
      <table>
        <thead>
          <tr>
            <th>${t(locale, 'web.replayReview.players.name')}</th>
            <th>${t(locale, 'web.replayReview.players.player')}</th>
          </tr>
        </thead>
        <tbody>
          ${rows.map(
            (row) =>
              html`<tr>
                <td>${row.name}</td>
                <td>
                  ${
                    row.linked !== null
                      ? html`<strong>${row.linked}</strong>`
                      : open
                        ? choice(row)
                        : t(locale, 'web.replayReview.players.unknown')
                  }
                </td>
              </tr>`,
          )}
        </tbody>
      </table>`;
  };
  return html`<form id="players" class="card" method="post" action="${action}">
    ${csrfField(csrf)}
    <h2>${t(locale, 'web.replayReview.players.title')}</h2>
    <p class="muted">${t(locale, 'web.replays.players.help')}</p>
    ${
      flash === null
        ? ''
        : 'done' in flash
          ? html`<p class="flash">${t(locale, 'web.replayReview.done.linked')}</p>`
          : html`<p class="flash error">${t(locale, `web.replayReview.error.${flash.error}`)}</p>`
    }
    ${
      team.waiting > 0
        ? html`<p class="flash">
            ${t(locale, 'web.replayReview.players.waiting', { count: team.waiting })}
          </p>`
        : ''
    }
    ${group(0)} ${group(1)}
    ${
      open
        ? html`<button type="submit">${t(locale, 'web.replayReview.players.save')}</button>`
        : players.length === 0
          ? html`<p class="muted">${t(locale, 'web.replays.players.none')}</p>`
          : ''
    }
  </form>`;
}

/** The uploader island and its script, or why it cannot run. */
export const uploaderIsland = (locale: Locale, config: UploaderConfig | null): Html =>
  config
    ? html`<div id="replay-uploader" data-config="${JSON.stringify(config)}">
          <noscript><p class="card flash error">${t(locale, 'web.replays.noscript')}</p></noscript>
        </div>
        <script src="/static/uploader.js" defer></script>`
    : html`<p class="card flash error">${t(locale, 'web.replays.unavailable')}</p>`;

export function replaysPage(
  locale: Locale,
  match: { id: number; a: string; b: string },
  config: UploaderConfig | null,
  players: {
    /** The game has replays; without (Valorant), the page takes MOSS files alone. */
    replays: boolean;
    team: TeamAccounts | null;
    staff: boolean;
    flash: LinkFlash;
    csrf: string;
  },
): Page {
  const names = { a: match.a, b: match.b };
  const title = t(locale, players.replays ? 'web.replays.title' : 'web.moss.title', names);
  return pageOf(
    title,
    html`<h1>${title}</h1>
      <p><a href="/matches/${String(match.id)}">${t(locale, 'web.replays.ui.back')}</a></p>
      <p>${t(locale, players.replays ? 'web.replays.intro' : 'web.moss.intro')}</p>
      ${uploaderIsland(locale, config)}
      ${
        players.team
          ? playersCard(
              locale,
              `/matches/${String(match.id)}/replays/players`,
              players.team,
              players.flash,
              players.csrf,
            )
          : ''
      }
      ${
        players.staff && players.replays
          ? html`<p>
              <a href="/matches/${String(match.id)}/staff/replays"
                >${t(locale, 'web.replayReview.link')}</a
              >
            </p>`
          : ''
      }`,
  );
}

/**
 * The match page's link, for the teams' players and officials and league staff; to MOSS files
 * alone for a game without replays.
 */
export const replaysLink = (locale: Locale, matchId: number, replays: boolean): Html =>
  html`<p>
    <a href="/matches/${String(matchId)}/replays"
      >${t(locale, replays ? 'web.replays.link' : 'web.moss.link')}</a
    >
  </p>`;
