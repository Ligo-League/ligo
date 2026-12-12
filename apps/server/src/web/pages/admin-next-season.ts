import { html } from 'hono/html';
import type { BarrageState, MoveOutcome } from '@ligo/core';
import { t, type Locale, type MessageKey } from '../../i18n/index.ts';
import type {
  NextSeasonPlaces,
  NextSeasonView,
  PlaceChangeError,
  SetBarragesReply,
  TeamRef,
} from '../../services/next-season.ts';
import type { SettingErrors } from '../../services/settings-form.ts';
import { csrfField, pageOf, type Page } from '../layout.ts';
import { SEASON_GENERAL } from './admin-season.ts';
import { settingsSections } from './settings-fields.ts';

// A season's "Saison suivante" page (phase 6; O-38, O-43): the next season's places from the
// final tables, the barrages skipped with a reason, the next season created with each place
// reserved, then the places staff give, move or free.

type View = Extract<NextSeasonView, { ok: true }>;

export const NEXT_SEASON_DONE = ['barrages', 'created', 'places'] as const;
export type NextSeasonDone = (typeof NEXT_SEASON_DONE)[number];

type BarragesError = Exclude<Extract<SetBarragesReply, { ok: false }>['error'], 'not_found'>;
export const NEXT_SEASON_ERRORS = [
  'invalid',
  'reason_required',
  'already_created',
  'not_created',
  'not_now',
  'unknown_place',
  'unknown_division',
  'unknown_team',
  'not_reserved',
  'same_division',
  'team_has_place',
] as const satisfies readonly (BarragesError | PlaceChangeError)[];
export type NextSeasonError = (typeof NEXT_SEASON_ERRORS)[number];

const DONE_KEYS = {
  barrages: 'web.admin.next.done.barrages',
  created: 'web.admin.next.done.created',
  places: 'web.admin.next.done.places',
} as const satisfies Record<NextSeasonDone, MessageKey>;

const ERROR_KEYS = {
  invalid: 'web.admin.next.error.invalid',
  reason_required: 'web.admin.next.error.reason_required',
  already_created: 'web.admin.next.error.already_created',
  not_created: 'web.admin.next.error.not_created',
  not_now: 'web.admin.next.error.not_now',
  unknown_place: 'web.admin.next.error.unknown_place',
  unknown_division: 'web.admin.next.error.unknown_division',
  unknown_team: 'web.admin.next.error.unknown_team',
  not_reserved: 'web.admin.next.error.not_reserved',
  same_division: 'web.admin.next.error.same_division',
  team_has_place: 'web.admin.next.error.team_has_place',
} as const satisfies Record<NextSeasonError, MessageKey>;

const OUTCOME_KEYS = {
  champion: 'web.admin.next.outcome.champion',
  stays: 'web.admin.next.outcome.stays',
  promoted: 'web.admin.next.outcome.promoted',
  relegated: 'web.admin.next.outcome.relegated',
  barrage_won: 'web.admin.next.outcome.barrage_won',
  barrage_lost: 'web.admin.next.outcome.barrage_lost',
  barrage_pending: 'web.admin.next.outcome.barrage_pending',
  staff: 'web.admin.next.outcome.staff',
  tie: 'web.admin.next.outcome.tie',
  left: 'web.admin.next.outcome.left',
} as const satisfies Record<MoveOutcome, MessageKey>;

const STATE_KEYS = {
  pending: 'web.admin.next.barrage.pending',
  played: 'web.admin.next.barrage.played',
  skipped: 'web.admin.next.barrage.skipped',
  walkover: 'web.admin.next.barrage.walkover',
  tie: 'web.admin.next.barrage.tie',
} as const satisfies Record<BarrageState, MessageKey>;

const STATUS_KEYS = {
  reserved: 'web.admin.next.status.reserved',
  taken: 'web.admin.next.status.taken',
  released: 'web.admin.next.status.released',
} as const satisfies Record<
  NextSeasonPlaces['divisions'][number]['places'][number]['status'],
  MessageKey
>;

const RULE_KEYS = {
  upper_stays: 'web.admin.rules.barrageSkipped.upper_stays',
  lower_goes_up: 'web.admin.rules.barrageSkipped.lower_goes_up',
  staff: 'web.admin.rules.barrageSkipped.staff',
} as const satisfies Record<View['barrageSkipped'], MessageKey>;

export interface NextSeasonPageData {
  view: View;
  done: NextSeasonDone | null;
  error: NextSeasonError | null;
  /** The creation form as typed, with what is wrong with it. */
  typed: { values: Record<string, string>; errors: SettingErrors; unconfirmed: boolean } | null;
  csrf: string;
}

const teamName = (team: TeamRef | null) => team?.name ?? '—';
const names = (teams: readonly TeamRef[]) => teams.map((team) => team.name).join(', ');

function barragesCard(locale: Locale, base: string, data: NextSeasonPageData) {
  const { view } = data;
  const skipped = view.season.barrages === 'skipped';
  const toggle = view.created
    ? ''
    : html`<form class="stack" method="post" action="${base}/barrages">
        ${csrfField(data.csrf)}
        <input type="hidden" name="barrages" value="${skipped ? 'played' : 'skipped'}" />
        ${
          skipped
            ? ''
            : html`<label
                >${t(locale, 'web.admin.next.reason')}
                <input name="reason" maxlength="500" required
              /></label>`
        }
        <button type="submit">
          ${t(locale, skipped ? 'web.admin.next.playBarrages' : 'web.admin.next.skipBarrages')}
        </button>
      </form>`;
  return html`<section class="card stack">
    <h2>${t(locale, 'web.admin.next.barrages')}</h2>
    <p>
      ${
        skipped
          ? t(locale, 'web.admin.next.barragesSkipped', {
              reason: view.season.barragesReason ?? '—',
              rule: t(locale, RULE_KEYS[view.barrageSkipped]),
            })
          : t(locale, 'web.admin.next.barragesPlayed')
      }
    </p>
    ${
      view.barrages.length === 0
        ? html`<p class="muted">${t(locale, 'web.admin.next.noBarrage')}</p>`
        : html`<ul>
            ${view.barrages.map(
              (barrage) =>
                html`<li>
                  ${teamName(barrage.upper.team)} (${barrage.upper.division}) –
                  ${teamName(barrage.lower.team)} (${barrage.lower.division}) :
                  ${t(locale, STATE_KEYS[barrage.state])}
                </li>`,
            )}
          </ul>`
    }
    ${toggle}
  </section>`;
}

function planCard(locale: Locale, division: View['divisions'][number]) {
  const { next } = division;
  return html`<section class="card stack">
    <h2>${division.name}</h2>
    <div class="table-wrap">
      <table>
        <thead>
          <tr>
            <th>${t(locale, 'web.admin.next.place')}</th>
            <th>${t(locale, 'web.admin.next.team')}</th>
            <th>${t(locale, 'web.admin.next.outcome')}</th>
            <th>${t(locale, 'web.admin.next.nextDivision')}</th>
          </tr>
        </thead>
        <tbody>
          ${division.rows.map(
            (row) =>
              html`<tr>
                <td>${row.gone ? '—' : String(row.place)}</td>
                <td>${row.team.name}</td>
                <td>${t(locale, OUTCOME_KEYS[row.outcome])}</td>
                <td>${row.to?.name ?? '—'}</td>
              </tr>`,
          )}
        </tbody>
      </table>
    </div>
    <p>
      ${t(locale, 'web.admin.next.count', {
        teams: String(next.teams.length),
        size: String(next.size),
        free: String(next.free),
      })}
    </p>
    ${
      next.suggested.length > 0
        ? html`<p class="muted">
            ${t(locale, 'web.admin.next.suggested', { teams: names(next.suggested) })}
          </p>`
        : ''
    }
  </section>`;
}

function createCard(locale: Locale, base: string, data: NextSeasonPageData) {
  const { view } = data;
  const values = data.typed?.values ?? { name: '', starts_on: '', ends_on: '' };
  return html`<form class="card stack" method="post" action="${base}/create">
    ${csrfField(data.csrf)}
    <h2>${t(locale, 'web.admin.next.create')}</h2>
    <p class="muted">${t(locale, 'web.admin.next.createHelp')}</p>
    ${settingsSections(locale, [SEASON_GENERAL], values, data.typed?.errors ?? {})}
    ${
      view.unfinished > 0
        ? html`<p class="${data.typed?.unconfirmed ? 'flash error' : ''}">
              ${t(locale, 'web.admin.next.unfinished', { count: String(view.unfinished) })}
            </p>
            <label
              ><input type="checkbox" name="confirmed" value="yes" />
              ${t(locale, 'web.admin.next.confirmUnfinished')}</label
            >`
        : ''
    }
    <button type="submit">${t(locale, 'web.admin.next.createButton')}</button>
  </form>`;
}

function placesCards(locale: Locale, base: string, places: NextSeasonPlaces, csrf: string) {
  const reserved = places.divisions.flatMap((division) =>
    division.places
      .filter((place) => place.status === 'reserved')
      .map((place) => ({ ...place, division: division.name })),
  );
  const divisionOptions = places.divisions.map(
    (division) => html`<option value="${String(division.id)}">${division.name}</option>`,
  );
  const reason = html`<label
    >${t(locale, 'web.admin.next.reason')} <input name="reason" maxlength="500" required
  /></label>`;
  const forms = places.editable
    ? html`${
        reserved.length > 0
          ? html`<form class="card stack" method="post" action="${base}/places/change">
              ${csrfField(csrf)}
              <h2>${t(locale, 'web.admin.next.change')}</h2>
              <label
                >${t(locale, 'web.admin.next.place')}
                <select name="place" required>
                  ${reserved.map(
                    (place) =>
                      html`<option value="${String(place.id)}">
                        ${place.team.name} (${place.division})
                      </option>`,
                  )}
                </select></label
              >
              <label
                >${t(locale, 'web.admin.next.changeTo')}
                <select name="division" required>
                  ${divisionOptions}
                  <option value="release">${t(locale, 'web.admin.next.release')}</option>
                </select></label
              >
              ${reason}
              <button type="submit">${t(locale, 'web.admin.next.changeButton')}</button>
            </form>`
          : ''
      }
      ${
        places.teams.length > 0
          ? html`<form class="card stack" method="post" action="${base}/places/add">
              ${csrfField(csrf)}
              <h2>${t(locale, 'web.admin.next.add')}</h2>
              <label
                >${t(locale, 'web.admin.next.team')}
                <select name="team" required>
                  ${places.teams.map(
                    (team) => html`<option value="${String(team.id)}">${team.name}</option>`,
                  )}
                </select></label
              >
              <label
                >${t(locale, 'web.admin.next.nextDivision')}
                <select name="division" required>
                  ${divisionOptions}
                </select></label
              >
              ${reason}
              <button type="submit">${t(locale, 'web.admin.next.addButton')}</button>
            </form>`
          : ''
      }`
    : html`<p class="muted">${t(locale, 'web.admin.next.notEditable')}</p>`;
  return html`${places.divisions.map(
    (division) =>
      html`<section class="card">
        <h2>${division.name}</h2>
        <ul>
          ${division.places.map(
            (place) =>
              html`<li>
                ${place.status === 'released' ? html`<s>${place.team.name}</s>` : place.team.name} ·
                ${t(locale, OUTCOME_KEYS[place.outcome])} · ${t(locale, STATUS_KEYS[place.status])}
                ${place.releasedReason ? html`(${place.releasedReason})` : ''}
              </li>`,
          )}
        </ul>
      </section>`,
  )}
  ${forms}`;
}

/** `/admin/:org/:comp/seasons/:id/next`. */
export function nextSeasonPageView(locale: Locale, data: NextSeasonPageData): Page {
  const { view } = data;
  const { org, competition, season } = view;
  const seasonPage = `/admin/${org.slug}/${competition.slug}/seasons/${String(season.id)}`;
  const base = `${seasonPage}/next`;
  const title = t(locale, 'web.admin.next.title', { season: season.name });
  const created = view.created;
  return pageOf(
    title,
    html`<p>
        <a href="/admin/${org.slug}/${competition.slug}">${competition.name}</a> ·
        <a href="${seasonPage}">${season.name}</a>
      </p>
      <h1>${title}</h1>
      <p class="muted">${t(locale, 'web.admin.next.intro')}</p>
      ${data.done ? html`<p class="card flash">${t(locale, DONE_KEYS[data.done])}</p>` : ''}
      ${
        data.error ? html`<p class="card flash error">${t(locale, ERROR_KEYS[data.error])}</p>` : ''
      }
      ${
        created
          ? html`<p class="card">
              ${t(locale, 'web.admin.next.created')}
              <a href="/admin/${org.slug}/${competition.slug}/seasons/${String(created.id)}"
                >${created.name}</a
              >
            </p>`
          : ''
      }
      ${barragesCard(locale, base, data)}
      ${view.ties.map(
        (tie) =>
          html`<p class="card flash error">
            ${t(locale, 'web.admin.next.tie', {
              division: tie.division,
              teams: names(tie.teams),
              first: String(tie.places[0]),
              last: String(tie.places[1]),
            })}
          </p>`,
      )}
      ${view.divisions.map((division) => planCard(locale, division))}
      ${
        view.reserved
          ? placesCards(locale, base, view.reserved, data.csrf)
          : created
            ? ''
            : createCard(locale, base, data)
      }`,
  );
}
