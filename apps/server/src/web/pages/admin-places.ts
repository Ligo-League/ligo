import { html } from 'hono/html';
import { t, type Locale, type MessageKey } from '../../i18n/index.ts';
import type { PlacesAdminView, SlotTeamError } from '../../services/slot-team.ts';
import { csrfField, pageOf, type Page } from '../layout.ts';

// A season's places in the admin panel (maintainer, 2 December 2026): each division's places and
// their teams, and, when the league's setting allows it at this point of the season, a form to
// give a place to another team of the organisation. The matches already played keep their team.

type View = Extract<PlacesAdminView, { ok: true }>;

export const PLACES_ERRORS = [
  'not_now',
  'unknown_team',
  'same_team',
  'team_has_place',
  'reason_required',
] as const satisfies readonly SlotTeamError[];
export type PlacesError = (typeof PLACES_ERRORS)[number];

const ERROR_KEYS = {
  not_now: 'web.admin.places.error.not_now',
  unknown_team: 'web.admin.places.error.unknown_team',
  same_team: 'web.admin.places.error.same_team',
  team_has_place: 'web.admin.places.error.team_has_place',
  reason_required: 'web.admin.places.error.reason_required',
} as const satisfies Record<PlacesError, MessageKey>;

const SETTING_KEYS = {
  never: 'web.admin.settings.slotTeamChange.never',
  after_regular_season: 'web.admin.settings.slotTeamChange.after_regular_season',
  any_time: 'web.admin.settings.slotTeamChange.any_time',
} as const satisfies Record<string, MessageKey>;

export interface PlacesPageData {
  view: View;
  done: boolean;
  /** A team just took a place over (M-68). */
  taken: boolean;
  error: PlacesError | null;
  csrf: string;
}

/** `/admin/:org/:comp/seasons/:id/places`. */
export function placesPageView(locale: Locale, data: PlacesPageData): Page {
  const { org, competition, season, divisions, teams } = data.view;
  const seasonPage = `/admin/${org.slug}/${competition.slug}/seasons/${String(season.id)}`;
  const title = t(locale, 'web.admin.places.title', { season: season.name });
  const setting =
    data.view.setting in SETTING_KEYS
      ? t(locale, SETTING_KEYS[data.view.setting as keyof typeof SETTING_KEYS])
      : data.view.setting;
  const form =
    data.view.allowedNow && teams.length > 0
      ? html`<form class="card stack" method="post" action="${seasonPage}/places">
          ${csrfField(data.csrf)}
          <h2>${t(locale, 'web.admin.places.change')}</h2>
          <p class="muted">${t(locale, 'web.admin.places.changeHelp')}</p>
          <label
            >${t(locale, 'web.admin.places.place')}
            <select name="slot" required>
              ${divisions.map(
                (division) =>
                  html`<optgroup label="${division.name}">
                    ${division.places.map(
                      (place) =>
                        html`<option value="${String(place.slotId)}">${place.team.name}</option>`,
                    )}
                  </optgroup>`,
              )}
            </select></label
          >
          <label
            >${t(locale, 'web.admin.places.newTeam')}
            <select name="team" required>
              ${teams.map((team) => html`<option value="${String(team.id)}">${team.name}</option>`)}
            </select></label
          >
          <label
            >${t(locale, 'web.admin.places.reason')} <input name="reason" maxlength="500" required
          /></label>
          <button type="submit">${t(locale, 'web.admin.places.save')}</button>
        </form>`
      : html`<p class="muted">
          ${
            data.view.allowedNow
              ? t(locale, 'web.admin.places.noTeams')
              : t(locale, 'web.admin.places.notNow')
          }
        </p>`;
  return pageOf(
    title,
    html`<p>
        <a href="/admin/${org.slug}/${competition.slug}">${competition.name}</a> ·
        <a href="${seasonPage}">${season.name}</a>
      </p>
      <h1>${title}</h1>
      <p class="muted">${t(locale, 'web.admin.places.setting', { setting })}</p>
      ${data.done ? html`<p class="card flash">${t(locale, 'web.admin.places.done')}</p>` : ''}
      ${data.taken ? html`<p class="card flash">${t(locale, 'web.admin.takeover.done')}</p>` : ''}
      ${
        data.error ? html`<p class="card flash error">${t(locale, ERROR_KEYS[data.error])}</p>` : ''
      }
      ${divisions.map(
        (division) =>
          html`<section class="card">
            <h2>${division.name}</h2>
            <ul>
              ${division.places.map(
                (place) =>
                  html`<li>
                    ${place.team.name}
                    ${
                      place.excluded
                        ? html`<span class="muted">(${t(locale, 'web.standings.excluded')})</span>`
                        : place.free
                          ? html`<span class="muted"
                              >(${t(locale, 'web.admin.takeover.withdrawn')})</span
                            >`
                          : ''
                    }
                    ${
                      place.free
                        ? html`<a href="${seasonPage}/places/${String(place.slotId)}/takeover"
                            >${t(locale, 'web.admin.takeover.open')}</a
                          >`
                        : ''
                    }
                  </li>`,
              )}
            </ul>
          </section>`,
      )}
      ${form}`,
  );
}
