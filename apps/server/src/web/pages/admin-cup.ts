import { singleElimination } from '@ligo/core';
import { html } from 'hono/html';
import { t, type Locale, type MessageKey } from '../../i18n/index.ts';
import type { CreateCupError, CupAdminView, CupCandidate } from '../../services/cup.ts';
import { csrfField, pageOf, type Html, type Page } from '../layout.ts';
import { roundName } from './bracket.ts';

// A season's cup in the admin panel (Coupe de France, maintainer, 1 and 2 December 2026): the
// seed order, prefilled with each division's official table, where any row can name another
// team (an invited one), and each round's format and days. Creating it publishes the bracket.

type View = Extract<CupAdminView, { ok: true }>;

/** What staff typed, kept when the form is refused. */
export interface CupForm {
  seeds: string[];
  /** Draw the seeds at random instead of the order above. */
  draw: boolean;
  rounds: {
    best_of: string;
    starts_on: string;
    ends_on: string;
    agree_days: string;
    fixed_time: string;
  }[];
}

export interface CupAdminPageData {
  view: View;
  typed: CupForm | null;
  /** The number of teams staff asked for (`?teams=`), which sizes the seeds and the rounds. */
  teams?: number | null;
  error: Exclude<CreateCupError, 'not_found' | 'not_allowed'> | null;
  csrf: string;
}

const ERROR_KEYS = {
  cup_exists: 'web.admin.cup.error.cup_exists',
  too_few_teams: 'web.admin.cup.error.too_few_teams',
  unknown_team: 'web.admin.cup.error.unknown_team',
  duplicate_team: 'web.admin.cup.error.duplicate_team',
  wrong_round_count: 'web.admin.cup.error.wrong_round_count',
  invalid_rounds: 'web.admin.cup.error.invalid_rounds',
} as const satisfies Record<CupAdminPageData['error'] & string, MessageKey>;

/** Rows for seeds: the suggestion and two spare ones, for a team to add. */
const SPARE_SEEDS = 2;
/** A cup of 128 teams at most: seven rounds. */
export const MAX_CUP_TEAMS = 128;

/**
 * How many teams the form is laid out for: the number asked, else the teams typed in a refused
 * form, else the suggested ones.
 */
function teamCount(data: CupAdminPageData): number {
  if (data.teams) return data.teams;
  if (data.typed) return data.typed.seeds.filter((value) => value !== '').length;
  return data.view.suggested.length;
}

function candidateLabel(locale: Locale, candidate: CupCandidate): string {
  if (!candidate.place) return t(locale, 'web.admin.cup.invited', { team: candidate.name });
  return t(
    locale,
    candidate.place.excluded ? 'web.admin.cup.placeExcluded' : 'web.admin.cup.place',
    {
      team: candidate.name,
      division: candidate.place.division,
      rank: String(candidate.place.rank),
    },
  );
}

function seedRows(locale: Locale, data: CupAdminPageData): Html {
  const { view } = data;
  const chosen = (data.typed?.seeds ?? view.suggested).filter((value) => value !== '');
  const rows = data.teams
    ? Math.max(data.teams, chosen.length)
    : Math.max(chosen.length, view.suggested.length) + SPARE_SEEDS;
  return html`<ol class="stack">
    ${Array.from({ length: rows }, (_, index) => {
      const value = chosen[index] ?? '';
      return html`<li>
        <select
          name="seed[]"
          aria-label="${t(locale, 'web.admin.cup.seed', { n: String(index + 1) })}"
        >
          <option value="">${t(locale, 'web.admin.cup.noTeam')}</option>
          ${view.candidates.map(
            (candidate) =>
              html`<option
                value="${candidate.value}"
                ${candidate.value === value ? 'selected' : ''}
              >
                ${candidateLabel(locale, candidate)}
              </option>`,
          )}
        </select>
      </li>`;
    })}
  </ol>`;
}

function roundRows(locale: Locale, data: CupAdminPageData): Html {
  const built = singleElimination(teamCount(data));
  if (!built.ok)
    return html`<p class="muted">${t(locale, 'web.admin.cup.error.too_few_teams')}</p>`;
  const firstRound = built.matches.filter((node) => node.round === 1).length;
  return html`<table>
    <thead>
      <tr>
        <th>${t(locale, 'web.cup.roundHead')}</th>
        <th>${t(locale, 'web.cup.formatHead')}</th>
        <th>${t(locale, 'web.admin.cup.startsOn')}</th>
        <th>${t(locale, 'web.admin.cup.endsOn')}</th>
        <th>${t(locale, 'web.admin.cup.agreeDays')}</th>
        <th>${t(locale, 'web.admin.cup.fixedTime')}</th>
      </tr>
    </thead>
    <tbody>
      ${Array.from({ length: built.rounds }, (_, index) => {
        const typed = data.typed?.rounds[index];
        const name = roundName(locale, {
          fromEnd: built.rounds - index - 1,
          partial: index === 0 && firstRound < 2 ** (built.rounds - 1),
        });
        const bestOf = typed?.best_of ?? '';
        return html`<tr>
          <td>${name}</td>
          <td>
            <select name="best_of[]" aria-label="${t(locale, 'web.cup.formatHead')} · ${name}">
              ${['1', '3', '5'].map(
                (n) => html`<option value="${n}" ${bestOf === n ? 'selected' : ''}>BO${n}</option>`,
              )}
            </select>
          </td>
          <td>
            <input
              type="date"
              name="starts_on[]"
              value="${typed?.starts_on ?? ''}"
              required
              aria-label="${t(locale, 'web.admin.cup.startsOn')} · ${name}"
            />
          </td>
          <td>
            <input
              type="date"
              name="ends_on[]"
              value="${typed?.ends_on ?? ''}"
              required
              aria-label="${t(locale, 'web.admin.cup.endsOn')} · ${name}"
            />
          </td>
          <td>
            <input
              type="number"
              name="agree_days[]"
              min="1"
              max="14"
              value="${typed?.agree_days ?? '3'}"
              aria-label="${t(locale, 'web.admin.cup.agreeDays')} · ${name}"
            />
          </td>
          <td>
            <input
              type="time"
              name="fixed_time[]"
              value="${typed?.fixed_time ?? ''}"
              aria-label="${t(locale, 'web.admin.cup.fixedTime')} · ${name}"
            />
          </td>
        </tr>`;
      })}
    </tbody>
  </table>`;
}

/** `/admin/:org/:comp/seasons/:id/cup`. */
export function cupAdminPageView(locale: Locale, data: CupAdminPageData): Page {
  const { org, competition, season, cupStageId, bracketPath } = data.view;
  const seasonPage = `/admin/${org.slug}/${competition.slug}/seasons/${String(season.id)}`;
  const title = t(locale, 'web.admin.cup.title', { season: season.name });
  const body =
    cupStageId !== null
      ? html`<p class="card flash">
          ${t(locale, 'web.admin.cup.created')}
          <a href="${bracketPath}">${t(locale, 'web.admin.cup.bracketLink')}</a>
        </p>`
      : html`${data.error ? html`<p class="card flash error">${t(locale, ERROR_KEYS[data.error])}</p>` : ''}
          <form class="card inline" method="get" action="${seasonPage}/cup">
            <label
              >${t(locale, 'web.admin.cup.teams')}
              <input
                type="number"
                name="teams"
                min="2"
                max="${String(MAX_CUP_TEAMS)}"
                value="${String(teamCount(data))}"
            /></label>
            <button type="submit">${t(locale, 'web.admin.cup.teamsApply')}</button>
          </form>
          <form class="stack" method="post" action="${seasonPage}/cup">
            ${csrfField(data.csrf)}
            <h2>${t(locale, 'web.admin.cup.seeds')}</h2>
            <p class="muted">${t(locale, 'web.admin.cup.seedsHelp')}</p>
            ${seedRows(locale, data)}
            <p class="muted">${t(locale, 'web.admin.cup.teamsHelp')}</p>
            <label class="check"
              ><input type="checkbox" name="draw" value="1" ${data.typed?.draw ? 'checked' : ''} />
              ${t(locale, 'web.admin.cup.draw')}</label
            >
            <p class="muted">${t(locale, 'web.admin.cup.drawHelp')}</p>
            <h2>${t(locale, 'web.admin.cup.rounds')}</h2>
            <p class="muted">${t(locale, 'web.admin.cup.roundsHelp')}</p>
            <div class="table-wrap">${roundRows(locale, data)}</div>
            <p class="muted">${t(locale, 'web.admin.cup.createHelp')}</p>
            <button type="submit">${t(locale, 'web.admin.cup.create')}</button>
          </form>`;
  return pageOf(
    title,
    html`<p>
        <a href="/admin/${org.slug}/${competition.slug}">${competition.name}</a> ·
        <a href="${seasonPage}">${season.name}</a>
      </p>
      <h1>${title}</h1>
      ${body}`,
  );
}
