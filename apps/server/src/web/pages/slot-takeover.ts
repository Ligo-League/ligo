import { html } from 'hono/html';
import { t, type Locale, type MessageKey } from '../../i18n/index.ts';
import type { TakeoverDraft, TakeoverError } from '../../services/slot-takeover.ts';
import { csrfField, formatDay, pageOf, type Page } from '../layout.ts';

// A team taking over a place withdrawn or excluded before mid-season (M-68): the old team's
// results annulled, the matches passed on, the replays week by week, then confirming.

export const TAKEOVER_ERRORS = [
  'not_published',
  'not_free',
  'unknown_team',
  'team_has_place',
  'too_late',
  'too_many_weeks',
  'does_not_fit',
  'overrun',
] as const satisfies readonly TakeoverError[];
export type TakeoverPageError = (typeof TAKEOVER_ERRORS)[number];

const ERROR_KEYS = {
  not_published: 'web.admin.late.error.not_published',
  not_free: 'web.admin.takeover.error.not_free',
  unknown_team: 'web.admin.takeover.error.unknown_team',
  team_has_place: 'web.admin.places.error.team_has_place',
  too_late: 'web.admin.takeover.error.too_late',
  too_many_weeks: 'web.admin.late.error.too_many_weeks',
  does_not_fit: 'web.admin.late.error.does_not_fit',
  overrun: 'web.admin.schedule.error.overrun',
} as const satisfies Record<TakeoverPageError, MessageKey>;

const day = (locale: Locale, date: string) =>
  formatDay(locale, Date.parse(`${date}T12:00:00Z`), 'UTC');
const weekOf = (week: number | null) => (week === null ? '' : `w${String(week)}`);

export interface TakeoverPageData {
  places: string;
  action: string;
  draft: TakeoverDraft;
  error: TakeoverPageError | null;
  teamId: number | null;
  addedWeeks: number;
  seed: number;
  csrf: string;
}

export function takeoverPageView(locale: Locale, data: TakeoverPageData): Page {
  const { draft } = data;
  const title = draft.ok
    ? t(locale, 'web.admin.takeover.title', { team: draft.place.team })
    : t(locale, 'web.admin.takeover.titleNone');
  const refused = draft.ok ? data.error : draft.error;
  const flash =
    refused && refused !== 'not_found' && refused !== 'not_allowed'
      ? html`<p class="card flash error">${t(locale, ERROR_KEYS[refused])}</p>`
      : '';
  const team = draft.ok && draft.team ? draft.team.name : t(locale, 'web.admin.takeover.newTeam');
  const list = (rows: { opponent: string; week: number | null }[]) =>
    rows.length === 0
      ? html`<p class="muted">${t(locale, 'web.admin.takeover.none')}</p>`
      : html`<ul>
          ${rows.map((row) => html`<li>${weekOf(row.week)} · ${row.opponent}</li>`)}
        </ul>`;
  const body = !draft.ok
    ? ''
    : html`<p class="muted">
          ${t(locale, 'web.admin.takeover.intro', {
            division: draft.division.name,
            latest: `w${String(draft.latestWeek)}`,
          })}
        </p>
        <form class="stack" method="get" action="${data.action}">
          <input type="hidden" name="seed" value="${String(data.seed)}" />
          <label
            >${t(locale, 'web.admin.takeover.team')}
            <select name="team">
              <option value="">–</option>
              ${draft.teams.map(
                (option) =>
                  html`<option
                    value="${String(option.id)}"
                    ${option.id === data.teamId ? 'selected' : ''}
                  >
                    ${option.name}
                  </option>`,
              )}
            </select></label
          >
          <label
            >${t(locale, 'web.admin.late.addWeeks')}
            <select name="weeks">
              ${Array.from({ length: draft.maxAddedWeeks + 1 }, (_, weeks) => weeks).map(
                (weeks) =>
                  html`<option
                    value="${String(weeks)}"
                    ${weeks === data.addedWeeks ? 'selected' : ''}
                  >
                    ${String(weeks)}
                  </option>`,
              )}
            </select></label
          >
          <button type="submit">${t(locale, 'web.admin.late.show')}</button>
        </form>
        <h2>${t(locale, 'web.admin.takeover.voided', { team: draft.place.team })}</h2>
        ${list(draft.voided)}
        <h2>${t(locale, 'web.admin.takeover.kept', { team })}</h2>
        ${list(draft.kept)}
        <h2>${t(locale, 'web.admin.takeover.replays', { team })}</h2>
        <ol class="stack">
          ${draft.weeks
            .filter((week) => week.matches.length > 0)
            .map(
              (week) =>
                html`<li>
                  <strong
                    >${t(locale, 'web.admin.schedule.week', {
                      week: String(week.week),
                      day: day(locale, week.firstDay),
                    })}</strong
                  >
                  ${week.added ? html`<span class="muted">${t(locale, 'web.admin.late.added')}</span>` : ''}
                  <ul>
                    ${week.matches.map(
                      (entry) =>
                        html`<li>
                          ${team} – ${entry.opponent.name}
                          ${
                            entry.catchUp
                              ? html`<span class="muted"
                                  >${t(locale, 'web.admin.late.catchUp', {
                                    team: entry.opponent.name,
                                  })}</span
                                >`
                              : ''
                          }
                        </li>`,
                    )}
                  </ul>
                </li>`,
            )}
        </ol>
        <p>
          <a
            href="${data.action}?team=${data.teamId === null ? '' : String(data.teamId)}&weeks=${String(
              data.addedWeeks,
            )}&seed=${String(data.seed + 1)}"
            >${t(locale, 'web.admin.late.redraw')}</a
          >
        </p>
        ${
          draft.team
            ? html`<form class="stack" method="post" action="${data.action}">
                ${csrfField(data.csrf)}
                <input type="hidden" name="team" value="${String(draft.team.id)}" />
                <input type="hidden" name="weeks" value="${String(data.addedWeeks)}" />
                <input type="hidden" name="seed" value="${String(data.seed)}" />
                ${
                  draft.overrun
                    ? html`<p class="card flash error">
                          ${t(locale, 'web.admin.schedule.overrun')}
                        </p>
                        <label
                          ><input type="checkbox" name="accept_overrun" value="yes" />
                          ${t(locale, 'web.admin.schedule.acceptOverrun')}</label
                        >`
                    : ''
                }
                <p class="muted">${t(locale, 'web.admin.takeover.confirmHelp')}</p>
                <button type="submit">${t(locale, 'web.admin.takeover.confirm')}</button>
              </form>`
            : html`<p class="muted">${t(locale, 'web.admin.takeover.chooseTeam')}</p>`
        }`;
  return pageOf(
    title,
    html`<p><a href="${data.places}">${t(locale, 'web.admin.takeover.back')}</a></p>
      <h1>${title}</h1>
      ${flash} ${body}`,
  );
}
