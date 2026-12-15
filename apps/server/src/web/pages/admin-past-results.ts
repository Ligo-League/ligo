import { schema } from '@ligo/db';
import { html } from 'hono/html';
import { t, type Locale } from '../../i18n/index.ts';
import {
  DIVISION_MAX,
  type PastResultsDraft,
  type PastResultsView,
  type SavePastResultsReply,
} from '../../services/past-results.ts';
import { cupOfResult } from '../../services/team-results.ts';
import { csrfField, pageOf, type Html, type Page } from '../layout.ts';
import { cupText } from './team-results.ts';

// `/admin/:org/:comp/past-results`: a season played before Ligo, a line per team.

export interface PastResultsPageData {
  view: Extract<PastResultsView, { ok: true }>;
  /** A refused save: what was typed and what is wrong. */
  refused: {
    draft: PastResultsDraft;
    reply: Exclude<SavePastResultsReply, { ok: true }>;
  } | null;
  saved: boolean;
  csrf: string;
}

function errorText(
  locale: Locale,
  reply: NonNullable<PastResultsPageData['refused']>['reply'],
): string {
  switch (reply.error) {
    case 'invalid_row':
      return t(locale, 'web.admin.past.error.invalid_row', { team: reply.team });
    case 'no_name':
    case 'on_ligo':
    case 'season_exists':
    case 'empty':
      return t(locale, `web.admin.past.error.${reply.error}`);
    // Answered by the route with a page of their own.
    case 'not_found':
    case 'not_allowed':
      return '';
  }
}

function teamRows(locale: Locale, { view, refused }: PastResultsPageData): Html {
  const label = (key: 'web.player.division' | 'web.admin.past.rank' | 'web.team.past.cup') =>
    t(locale, key);
  return html`${view.rows.map((kept) => {
    const line = refused?.draft.rows.find((one) => one.teamId === kept.teamId) ?? kept;
    const id = String(kept.teamId);
    return html`<tr>
      <th scope="row">${kept.team}</th>
      <td>
        <input
          name="division-${id}"
          value="${line.division}"
          maxlength="${String(DIVISION_MAX)}"
          list="divisions"
          aria-label="${label('web.player.division')} · ${kept.team}"
        />
      </td>
      <td>
        <input
          type="number"
          name="rank-${id}"
          value="${line.rank}"
          min="1"
          max="999"
          aria-label="${label('web.admin.past.rank')} · ${kept.team}"
        />
      </td>
      <td>
        <select name="cup-${id}" aria-label="${label('web.team.past.cup')} · ${kept.team}">
          <option value="">–</option>
          ${schema.CUP_RESULTS.map(
            (result) =>
              html`<option value="${result}" ${line.cup === result ? 'selected' : ''}>
                ${cupText(locale, cupOfResult(result))}
              </option>`,
          )}
        </select>
      </td>
    </tr>`;
  })}`;
}

export function pastResultsView(locale: Locale, data: PastResultsPageData): Page {
  const { view, refused } = data;
  const competitionPage = `/admin/${view.org.slug}/${view.competition.slug}`;
  const path = `${competitionPage}/past-results`;
  const title = t(locale, 'web.admin.past.title');
  return pageOf(
    `${title} · ${view.competition.name}`,
    html`<p><a href="${competitionPage}">${view.competition.name}</a></p>
      <h1>${title}</h1>
      <p class="muted">${t(locale, 'web.admin.past.help')}</p>
      ${
        view.seasons.length === 0
          ? ''
          : html`<p>
              ${t(locale, 'web.admin.past.typed')}
              ${view.seasons.map(
                (name) =>
                  html`<a
                      href="${path}?season=${encodeURIComponent(name)}"
                      ${name === view.season ? html`aria-current="page"` : ''}
                      >${name}</a
                    >
                    · `,
              )}<a href="${path}">${t(locale, 'web.admin.past.new')}</a>
            </p>`
      }
      ${data.saved ? html`<p class="card flash">${t(locale, 'web.admin.past.saved')}</p>` : ''}
      ${refused ? html`<p class="card flash error">${errorText(locale, refused.reply)}</p>` : ''}
      <form class="card stack" method="post" action="${path}">
        ${csrfField(data.csrf)}
        <input type="hidden" name="was" value="${refused?.draft.was ?? view.season ?? ''}" />
        <label
          >${t(locale, 'web.admin.past.season')}
          <input
            name="season"
            value="${refused?.draft.season ?? view.season ?? ''}"
            maxlength="60"
            required
        /></label>
        <datalist id="divisions">
          ${[...new Set(view.rows.map((row) => row.division).filter((name) => name !== ''))].map(
            (name) => html`<option value="${name}"></option>`,
          )}
        </datalist>
        <div class="table-wrap">
          <table>
            <thead>
              <tr>
                <th scope="col">${t(locale, 'web.admin.past.team')}</th>
                <th scope="col">${t(locale, 'web.player.division')}</th>
                <th scope="col">${t(locale, 'web.admin.past.rank')}</th>
                <th scope="col">${t(locale, 'web.team.past.cup')}</th>
              </tr>
            </thead>
            <tbody>
              ${teamRows(locale, data)}
            </tbody>
          </table>
        </div>
        <button type="submit">${t(locale, 'web.admin.org.save')}</button>
      </form>`,
  );
}
