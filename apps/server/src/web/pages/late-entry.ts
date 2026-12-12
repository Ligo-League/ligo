import { html } from 'hono/html';
import { t, type Locale, type MessageKey } from '../../i18n/index.ts';
import type { LateEntryDraft, LateEntryError } from '../../services/late-entry.ts';
import { csrfField, formatDay, pageOf, type Page } from '../layout.ts';

// A team entering a published division late (M-68): its matches as they would be created, the
// weeks staff may add, another draw, then confirming.

export const LATE_ENTRY_ERRORS = [
  'not_published',
  'already_entered',
  'too_late',
  'too_many_weeks',
  'does_not_fit',
  'overrun',
] as const satisfies readonly LateEntryError[];
export type LateEntryPageError = (typeof LATE_ENTRY_ERRORS)[number];

const ERROR_KEYS = {
  not_published: 'web.admin.late.error.not_published',
  already_entered: 'web.admin.late.error.already_entered',
  too_late: 'web.admin.late.error.too_late',
  too_many_weeks: 'web.admin.late.error.too_many_weeks',
  does_not_fit: 'web.admin.late.error.does_not_fit',
  overrun: 'web.admin.schedule.error.overrun',
} as const satisfies Record<LateEntryPageError, MessageKey>;

const day = (locale: Locale, date: string) =>
  formatDay(locale, Date.parse(`${date}T12:00:00Z`), 'UTC');

export interface LateEntryPageData {
  /** The schedule page, to go back to, and this page's address. */
  schedule: string;
  action: string;
  draft: LateEntryDraft;
  /** A refusal of the last confirmation, shown above the draft. */
  error: LateEntryPageError | null;
  addedWeeks: number;
  seed: number;
  reroll: boolean;
  csrf: string;
}

export function lateEntryPageView(locale: Locale, data: LateEntryPageData): Page {
  const { draft } = data;
  const team = draft.ok ? draft.team.name : '';
  const title = draft.ok
    ? t(locale, 'web.admin.late.title', { team })
    : t(locale, 'web.admin.late.titleNone');
  const refused = draft.ok ? data.error : draft.error;
  const flash =
    refused && refused !== 'not_found' && refused !== 'not_allowed'
      ? html`<p class="card flash error">${t(locale, ERROR_KEYS[refused])}</p>`
      : '';
  const link = (weeks: number, seed: number) =>
    `${data.action}?weeks=${String(weeks)}&seed=${String(seed)}&reroll=${data.reroll ? '1' : '0'}`;
  const body = !draft.ok
    ? ''
    : html`<p class="muted">
          ${t(locale, 'web.admin.late.intro', {
            division: draft.division.name,
            first: `w${String(draft.firstWeek)}`,
            latest: `w${String(draft.latestWeek)}`,
          })}
        </p>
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
        ${
          draft.reroll
            ? html`<h2>${t(locale, 'web.admin.late.moves')}</h2>
                ${
                  draft.moves.length === 0
                    ? html`<p class="muted">${t(locale, 'web.admin.late.noMoves')}</p>`
                    : html`<ul>
                        ${draft.moves.map(
                          (move) =>
                            html`<li>
                              ${t(locale, 'web.admin.late.move', {
                                a: move.a,
                                b: move.b,
                                from: `w${String(move.from)}`,
                                to: `w${String(move.to)}`,
                              })}
                            </li>`,
                        )}
                      </ul>`
                }`
            : ''
        }
        <p>${t(locale, 'web.admin.schedule.lastDay', { day: day(locale, draft.lastDay) })}</p>
        <form class="stack" method="get" action="${data.action}">
          <input type="hidden" name="seed" value="${String(data.seed)}" />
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
          <label
            ><input type="checkbox" name="reroll" value="1" ${data.reroll ? 'checked' : ''} />
            ${t(locale, 'web.admin.late.reroll')}</label
          >
          <p class="muted">${t(locale, 'web.admin.late.rerollHelp')}</p>
          <button type="submit">${t(locale, 'web.admin.late.show')}</button>
        </form>
        <p>
          <a href="${link(data.addedWeeks, data.seed + 1)}"
            >${t(locale, 'web.admin.late.redraw')}</a
          >
        </p>
        <form class="stack" method="post" action="${data.action}">
          ${csrfField(data.csrf)}
          <input type="hidden" name="weeks" value="${String(data.addedWeeks)}" />
          <input type="hidden" name="seed" value="${String(data.seed)}" />
          <input type="hidden" name="reroll" value="${data.reroll ? '1' : '0'}" />
          ${
            draft.overrun
              ? html`<p class="card flash error">${t(locale, 'web.admin.schedule.overrun')}</p>
                  <label
                    ><input type="checkbox" name="accept_overrun" value="yes" />
                    ${t(locale, 'web.admin.schedule.acceptOverrun')}</label
                  >`
              : ''
          }
          <p class="muted">${t(locale, 'web.admin.late.enterHelp')}</p>
          <button type="submit">${t(locale, 'web.admin.late.enter')}</button>
        </form>`;
  return pageOf(
    title,
    html`<p><a href="${data.schedule}">${t(locale, 'web.admin.late.back')}</a></p>
      <h1>${title}</h1>
      ${flash} ${body}`,
  );
}
