import { html } from 'hono/html';
import { t, type Locale, type MessageKey } from '../../i18n/index.ts';
import type { RosterJoinRefusal, RosterJoinView } from '../../services/rosters.ts';
import { csrfField, pageOf, type Html, type Page } from '../layout.ts';
import { PLAYER_GAP_KEYS } from './register.ts';

// `/invite/:id/:token`: a roster's invitation (M-33). The player sees the roster and joins with
// their own account, once their game account and nationality are on `/me`; in a league without
// mercato, joining is entering the season's lineup, so the league's own conditions hold too.

type JoinData = Extract<RosterJoinView, { ok: true }>;

const REFUSED_KEYS = {
  already_on_roster: 'web.rosterJoin.already',
  roster_full: 'web.rosterJoin.full',
  incomplete_profile: 'web.join.complete',
  in_other_lineup: 'web.rosterJoin.inOtherLineup',
} as const satisfies Record<RosterJoinRefusal, MessageKey>;

/** The nationality's form of `/me`, sending the player back to the invitation once saved. */
function nationalityForm(
  locale: Locale,
  form: { action: string; csrf: string; countries?: readonly { code: string; name: string }[] },
): Html | string {
  if (!form.countries || form.countries.length === 0) return '';
  return html`<form class="card" method="post" action="/me/nationality">
    ${csrfField(form.csrf)}
    <input type="hidden" name="back" value="${form.action}" />
    <label for="nationality">${t(locale, 'web.me.nationality')}</label>
    <select id="nationality" name="nationality" required>
      <option value="">${t(locale, 'web.me.nationality.none')}</option>
      ${form.countries.map((country) => html`<option value="${country.code}">${country.name}</option>`)}
    </select>
    <button type="submit">${t(locale, 'web.me.save')}</button>
  </form>`;
}

export function rosterJoinPage(
  locale: Locale,
  data: JoinData,
  form: {
    action: string;
    csrf: string;
    /** The game account's form, when the link needs it. */
    gameForm?: Html | string;
    /** The nationality list, when the link needs it. */
    countries?: readonly { code: string; name: string }[];
  },
): Page {
  const { team, verdict } = data;
  const title = t(locale, 'web.rosterJoin.title', { roster: team.name });
  const state = verdict.ok
    ? html`<form method="post" action="${form.action}">
        ${csrfField(form.csrf)}
        <button type="submit">${t(locale, 'web.rosterJoin.submit', { roster: team.name })}</button>
      </form>`
    : verdict.error === 'incomplete_profile'
      ? html`<div class="card flash">
            <p>${t(locale, 'web.join.complete')}</p>
            <ul>
              ${data.gaps.map((gap) => html`<li>${t(locale, PLAYER_GAP_KEYS[gap])}</li>`)}
            </ul>
          </div>
          ${form.gameForm ?? ''} ${nationalityForm(locale, form)}
          <p class="muted">${t(locale, 'web.join.later')}</p>`
      : html`<p class="card flash${verdict.error === 'already_on_roster' ? '' : ' error'}">
          ${t(locale, REFUSED_KEYS[verdict.error])}
          <a href="/teams/${team.slug}">${team.name}</a>
        </p>`;
  return pageOf(
    title,
    html`<h1>${title}</h1>
      <p>${t(locale, 'web.rosterJoin.intro', { roster: team.name, tag: team.tag })}</p>
      ${state}`,
  );
}
