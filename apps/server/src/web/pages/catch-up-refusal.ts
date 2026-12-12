import { html } from 'hono/html';
import { t, type Locale } from '../../i18n/index.ts';
import { reasonLabel, type CatchUpView } from '../../services/catch-up-refusals.ts';
import { csrfField, type Html } from '../layout.ts';

// A catch-up match on its page (M-68): what it is and what became of a refusal, for everyone;
// the form to refuse it for the team asked to play it; staff's answer to a refusal.

export const REFUSAL_ERRORS = [
  'not_catch_up',
  'not_scheduled',
  'not_your_match',
  'already_refused',
  'unknown_reason',
  'details_required',
  'not_pending',
  'no_other_week',
  'note_required',
] as const;
export type RefusalPageError = (typeof REFUSAL_ERRORS)[number];

export interface CatchUpPanelData {
  view: CatchUpView;
  names: { a: string; b: string };
  scheduled: boolean;
  /** The viewer may refuse it for this side. */
  refusingSide: 'a' | 'b' | null;
  staff: boolean;
  flash: { done: 'filed' | 'decided' } | { error: RefusalPageError } | null;
  csrf: string;
}

export function catchUpPanel(locale: Locale, data: CatchUpPanelData): Html {
  const { view } = data;
  const base = `/matches/${String(view.matchId)}/catch-up`;
  const asked = view.side === null ? null : data.names[view.side];
  const { refusal } = view;
  const reason = (key: string) =>
    reasonLabel(view.reasons, key, locale) ?? t(locale, 'web.catchUp.other');
  const state = !refusal
    ? ''
    : html`<p>
        ${t(locale, `web.catchUp.status.${refusal.status}`, {
          team: data.names[refusal.side],
          reason: reason(refusal.reasonKey),
          note: refusal.note ?? '',
        })}
      </p>`;
  const flash =
    data.flash === null
      ? ''
      : 'done' in data.flash
        ? html`<p class="flash">${t(locale, `web.catchUp.done.${data.flash.done}`)}</p>`
        : html`<p class="flash error">${t(locale, `web.catchUp.error.${data.flash.error}`)}</p>`;
  const refuse =
    data.refusingSide && !refusal && data.scheduled
      ? html`<form class="stack" method="post" action="${base}/refuse">
          ${csrfField(data.csrf)}
          <p class="muted">${t(locale, 'web.catchUp.refuseHelp')}</p>
          <label
            >${t(locale, 'web.catchUp.reason')}
            <select name="reason" required>
              ${view.reasons.map(
                (entry) => html`<option value="${entry.key}">${reason(entry.key)}</option>`,
              )}
              <option value="other">${t(locale, 'web.catchUp.other')}</option>
            </select></label
          >
          <label
            >${t(locale, 'web.catchUp.details')}
            <textarea name="details" maxlength="500" rows="3"></textarea>
          </label>
          <label
            ><input type="checkbox" name="another_week" value="1" />
            ${t(locale, 'web.catchUp.anotherWeek')}</label
          >
          <button type="submit">${t(locale, 'web.catchUp.refuse')}</button>
        </form>`
      : '';
  const decide =
    data.staff && refusal?.status === 'pending' && data.scheduled
      ? html`<div class="stack">
          ${refusal.details ? html`<p class="muted">« ${refusal.details} »</p>` : ''}
          <p class="muted">
            ${t(
              locale,
              refusal.anotherWeek ? 'web.catchUp.agreesLater' : 'web.catchUp.refusesLater',
            )}
          </p>
          ${
            refusal.anotherWeek && view.laterWeeks.length > 0
              ? html`<form
                  class="stack"
                  method="post"
                  action="${base}/${String(refusal.id)}/decide"
                >
                  ${csrfField(data.csrf)}
                  <input type="hidden" name="decision" value="postpone" />
                  <label
                    >${t(locale, 'web.catchUp.week')}
                    <select name="week">
                      ${view.laterWeeks.map(
                        (week) => html`<option value="${String(week)}">w${String(week)}</option>`,
                      )}
                    </select></label
                  >
                  <button type="submit">${t(locale, 'web.catchUp.postpone')}</button>
                </form>`
              : ''
          }
          <form class="stack" method="post" action="${base}/${String(refusal.id)}/decide">
            ${csrfField(data.csrf)}
            <input type="hidden" name="decision" value="cancel" />
            <p class="muted">${t(locale, 'web.catchUp.cancelHelp')}</p>
            <button type="submit">${t(locale, 'web.catchUp.cancel')}</button>
          </form>
          <form class="stack" method="post" action="${base}/${String(refusal.id)}/decide">
            ${csrfField(data.csrf)}
            <input type="hidden" name="decision" value="reject" />
            <label
              >${t(locale, 'web.catchUp.note')} <input name="note" maxlength="500" required
            /></label>
            <button type="submit">${t(locale, 'web.catchUp.reject')}</button>
          </form>
        </div>`
      : '';
  return html`<section class="panel" id="catch-up">
    <h2>${t(locale, 'web.catchUp.title')}</h2>
    <p class="muted">
      ${
        asked === null
          ? t(locale, 'web.catchUp.introBoth')
          : t(locale, 'web.catchUp.intro', { team: asked })
      }
    </p>
    ${flash} ${state} ${refuse} ${decide}
  </section>`;
}
