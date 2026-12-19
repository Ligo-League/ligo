import type { VetoState } from '@ligo/core';
import { html } from 'hono/html';
import { sideLabel } from '../../discord/veto-message.ts';
import { t, type Locale, type MessageKey } from '../../i18n/index.ts';
import type { RehearsalError, RehearsalTeam } from '../../services/rehearsals.ts';
import { csrfField, pageOf, type Html, type Page } from '../layout.ts';
import {
  countdownCard,
  liveCard,
  obsCard,
  settingsCard,
  type BroadcastPanelData,
} from './match-staff.ts';
import { eventsCard } from './stream-events.ts';

// A caster's rehearsal (maintainer, 13 December 2026): a made-up match of two of the league's
// teams, on their own rehearsal scenes. The caster plays the veto for both teams, then tries the
// live score and the scenes' settings with the same blocks as the broadcast page.

export const REHEARSAL_DONE = ['started', 'settings'] as const;
export type RehearsalDone = (typeof REHEARSAL_DONE)[number];
const ERROR_KEYS = {
  invalid: 'web.rehearsal.error.invalid',
  no_format: 'web.rehearsal.error.no_format',
  pool_size: 'web.rehearsal.error.pool_size',
  no_rehearsal: 'web.rehearsal.error.no_rehearsal',
  stale: 'web.rehearsal.error.stale',
  finished: 'web.rehearsal.error.finished',
  invalid_choice: 'web.rehearsal.error.invalid_choice',
  events_off: 'web.events.error.events_off',
  not_on_air: 'web.events.error.not_on_air',
  events_invalid: 'web.events.error.invalid',
} as const satisfies Partial<Record<RehearsalError | 'events_off' | 'events_invalid', MessageKey>>;
export type RehearsalPageError = keyof typeof ERROR_KEYS;
export const isRehearsalPageError = (value: string | undefined): value is RehearsalPageError =>
  value !== undefined && Object.hasOwn(ERROR_KEYS, value);
export type RehearsalFlash = { done: RehearsalDone } | { error: RehearsalPageError } | null;

/** One ban or pick of the rehearsal's veto, once made, with its team's and map's names. */
export interface RehearsalVetoLine {
  action: 'ban' | 'pick' | 'decider';
  team: string | null;
  map: string;
}

export interface RehearsalPageData extends BroadcastPanelData {
  /** The season's teams, and those the form shows chosen. */
  teams: RehearsalTeam[];
  chosen: { a: number; b: number; bestOf: number };
  /** The formats the competition has a veto sequence for. */
  formats: number[];
  started: boolean;
  /** Null when the competition's veto no longer fits the rehearsal: it is to start again. */
  veto: VetoState | null;
  vetoLines: RehearsalVetoLine[];
  /** A map's name by its key in the pool, as the veto offers it. */
  mapNames: Record<string, string>;
  flash: RehearsalFlash;
}

const action = (data: Pick<RehearsalPageData, 'matchId'>, what: string) =>
  `/matches/${String(data.matchId)}/rehearsal/${what}`;

function setupCard(locale: Locale, data: RehearsalPageData): Html {
  const teamSelect = (name: string, selected: number) =>
    html`<select name="${name}">
      ${data.teams.map((team) =>
        team.teamId === selected
          ? html`<option value="${String(team.teamId)}" selected>${team.name}</option>`
          : html`<option value="${String(team.teamId)}">${team.name}</option>`,
      )}
    </select>`;
  return html`<section class="card rehearsal-setup">
    <h3>${t(locale, 'web.rehearsal.setupTitle')}</h3>
    <form method="post" action="${action(data, 'start')}">
      ${csrfField(data.csrf)}
      <div class="broadcast-pair">
        <label>${t(locale, 'web.rehearsal.teamA')} ${teamSelect('team_a', data.chosen.a)}</label>
        <label>${t(locale, 'web.rehearsal.teamB')} ${teamSelect('team_b', data.chosen.b)}</label>
        <label
          >${t(locale, 'web.rehearsal.format')}
          <select name="best_of">
            ${data.formats.map((bestOf) =>
              bestOf === data.chosen.bestOf
                ? html`<option value="${String(bestOf)}" selected>BO${String(bestOf)}</option>`
                : html`<option value="${String(bestOf)}">BO${String(bestOf)}</option>`,
            )}
          </select>
        </label>
      </div>
      <p class="rehearsal-start">
        <button type="submit">
          ${t(locale, data.started ? 'web.rehearsal.restart' : 'web.rehearsal.start')}
        </button>
        ${
          data.started
            ? html`<span class="muted">${t(locale, 'web.rehearsal.restartHint')}</span>`
            : ''
        }
      </p>
    </form>
  </section>`;
}

/** The veto's turn, played for whichever team it is: a click is that team's choice. */
function vetoCard(locale: Locale, data: RehearsalPageData): Html {
  const { veto } = data;
  const target = '#broadcast-live-zone';
  const turn = (() => {
    if (veto === null) return html`<p class="muted">${t(locale, 'web.rehearsal.vetoBroken')}</p>`;
    if (veto.status === 'done') return html`<p><strong>${t(locale, 'veto.done')}</strong></p>`;
    const team = veto.team === 'A' ? data.names.a : data.names.b;
    const label = (choice: string) => {
      if (veto.action === 'side' || veto.action === 'ot_side') return sideLabel(locale, choice);
      return data.mapNames[choice] ?? choice;
    };
    const map = veto.map === null ? '?' : (data.mapNames[veto.map] ?? veto.map);
    return html`<p>
        <strong>${t(locale, `web.veto.turn.${veto.action}`, { team, map })}</strong>
      </p>
      <form
        class="rehearsal-choices"
        method="post"
        action="${action(data, 'step')}"
        hx-post="${action(data, 'step')}"
        hx-target="${target}"
        hx-select="${target}"
        hx-swap="outerHTML"
      >
        ${csrfField(data.csrf)}
        <input type="hidden" name="step" value="${String(veto.step)}" />
        ${veto.choices.map(
          (choice) =>
            html`<button
              type="submit"
              name="choice"
              value="${choice}"
              class="${veto.action === 'ban' ? 'danger' : ''}"
            >
              ${label(choice)}
            </button>`,
        )}
      </form>`;
  })();
  const lines = data.vetoLines.map((line) => {
    const text =
      line.action === 'decider'
        ? t(locale, 'web.rehearsal.decider', { map: line.map })
        : t(locale, `web.rehearsal.${line.action}`, { team: line.team ?? '?', map: line.map });
    return html`<li class="is-${line.action}">${text}</li>`;
  });
  return html`<section class="card rehearsal-veto">
    <h3>${t(locale, 'web.rehearsal.vetoTitle')}</h3>
    ${turn}
    ${
      lines.length > 0
        ? html`<ol class="rehearsal-steps">
            ${lines}
          </ol>`
        : ''
    }
  </section>`;
}

/** `/matches/:id/rehearsal`: the caster's rehearsal, for league staff and commentators. */
export function rehearsalPage(
  locale: Locale,
  data: RehearsalPageData & { mvp: Html | string },
): Page {
  const title = t(locale, 'web.rehearsal.pageTitle');
  const { flash } = data;
  const notice = !flash
    ? ''
    : 'done' in flash
      ? html`<p class="card flash">${t(locale, `web.rehearsal.done.${flash.done}`)}</p>`
      : html`<p class="card flash error">${t(locale, ERROR_KEYS[flash.error])}</p>`;
  // A veto click or a score click swaps the live zone: the notice comes with it.
  return pageOf(
    title,
    html`<p>
        <a href="/matches/${String(data.matchId)}/broadcast">${t(locale, 'web.rehearsal.back')}</a>
      </p>
      <h1>${title}</h1>
      <p class="muted rehearsal-intro">${t(locale, 'web.rehearsal.intro')}</p>
      ${data.mvp}
      <div class="broadcast-grid" id="rehearsal">
        <div class="broadcast-col">
          ${setupCard(locale, data)}
          ${
            data.started
              ? html`<div id="broadcast-live-zone">
                    ${notice} ${vetoCard(locale, data)} ${liveCard(locale, data)}
                  </div>
                  ${countdownCard(locale, data)}
                  ${settingsCard(locale, data, data.broadcast.settings, false)}`
              : notice
          }
        </div>
        <div class="broadcast-col">
          ${obsCard(locale, data)}
          ${data.started && data.events ? eventsCard(locale, data.events) : ''}
        </div>
      </div>`,
  );
}
