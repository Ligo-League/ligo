import { STREAM_EVENT_FORMS, type StreamEventSettings, type StreamEventsLive } from '@ligo/db';
import type { WatcherConfig } from '@ligo/uploader';
import { html } from 'hono/html';
import { t, type Locale, type MessageKey } from '../../i18n/index.ts';
import { csrfField, type Html } from '../layout.ts';
import { CUSTOM_ROWS, SET_KINDS } from '../stream-event-forms.ts';

// The stream's events (beta, maintainer, 19 December 2026) on the broadcast and rehearsal pages:
// what the scenes know, the casters' controls (sync, nudge, pause, test, a league's message), the
// MatchReplay watcher, and league staff's settings, on the broadcast page only.

export interface EventsCardData {
  matchId: number;
  csrf: string;
  timeZone: string;
  rehearsal: boolean;
  /** League staff, on the broadcast page: the settings and presets. */
  canSet: boolean;
  settings: StreamEventSettings;
  live: StreamEventsLive;
  /** The stream's offset the scenes use now; null before any round. */
  offsetMs: number | null;
  /** The watcher's configuration; null while the server has no parser build. */
  watcher: WatcherConfig | null;
}

const action = (data: EventsCardData, what: string) =>
  data.rehearsal
    ? `/matches/${String(data.matchId)}/rehearsal/${what}`
    : `/matches/${String(data.matchId)}/staff/broadcast/${what}`;

const option = (value: string, label: string, selected: boolean): Html =>
  selected
    ? html`<option value="${value}" selected>${label}</option>`
    : html`<option value="${value}">${label}</option>`;

const kindLabel = (locale: Locale, kind: string) =>
  t(locale, `web.events.kind.${kind}` as MessageKey);
const formLabel = (locale: Locale, form: string) =>
  t(locale, `web.events.form.${form}` as MessageKey);

const seconds = (ms: number) => String(Math.round(ms / 1000));

function stateList(locale: Locale, data: EventsCardData): Html {
  const { live } = data;
  const last = live.rounds.reduce<number | null>(
    (latest, round) => (latest === null || round.arrived_at > latest ? round.arrived_at : latest),
    null,
  );
  const time = new Intl.DateTimeFormat(locale, { timeStyle: 'medium', timeZone: data.timeZone });
  const offset =
    data.offsetMs === null
      ? t(locale, 'web.events.offset.none')
      : t(
          locale,
          live.offset_ms === null ? 'web.events.offset.guess' : 'web.events.offset.synced',
          {
            s: seconds(data.offsetMs),
          },
        );
  return html`<ul class="events-state">
    <li>
      ${t(locale, 'web.events.rounds', { n: live.rounds.length })}
      ${last === null ? '' : t(locale, 'web.events.lastRound', { time: time.format(last) })}
    </li>
    <li>
      ${offset}
      ${
        live.nudge_ms === 0
          ? ''
          : t(locale, 'web.events.nudged', {
              s: `${live.nudge_ms > 0 ? '+' : ''}${seconds(live.nudge_ms)}`,
            })
      }
    </li>
    ${live.sync_at === null ? '' : html`<li>${t(locale, 'web.events.syncWaiting')}</li>`}
    ${live.paused ? html`<li><strong>${t(locale, 'web.events.paused')}</strong></li>` : ''}
  </ul>`;
}

function controls(locale: Locale, data: EventsCardData): Html {
  const form = (what: string, content: Html | Html[]) =>
    html`<form method="post" action="${action(data, what)}">
      ${csrfField(data.csrf)} ${content}
    </form>`;
  return html`<div class="events-controls">
      ${form('events-sync', html`<button type="submit">${t(locale, 'web.events.sync')}</button>`)}
      ${form('events-nudge', [
        html`<button type="submit" class="btn btn-s" name="ms" value="-2000">
          ${t(locale, 'web.events.nudgeLess')}
        </button>`,
        html`<button type="submit" class="btn btn-s" name="ms" value="2000">
          ${t(locale, 'web.events.nudgeMore')}
        </button>`,
      ])}
      ${form(
        'events-pause',
        data.live.paused
          ? html`<button type="submit" name="paused" value="no">
              ${t(locale, 'web.events.resume')}
            </button>`
          : html`<button type="submit" class="danger" name="paused" value="yes">
              ${t(locale, 'web.events.pause')}
            </button>`,
      )}
    </div>
    <p class="muted broadcast-hint">${t(locale, 'web.events.syncHint')}</p>
    ${form(
      'events-test',
      html`<div class="events-controls">
        <label
          >${t(locale, 'web.events.testKind')}
          <select name="event">
            ${SET_KINDS.map((kind) => option(kind, kindLabel(locale, kind), false))}
          </select>
        </label>
        <label
          >${t(locale, 'web.events.testForm')}
          <select name="form">
            ${STREAM_EVENT_FORMS.map((shape) =>
              option(shape, formLabel(locale, shape), shape === 'lower'),
            )}
          </select>
        </label>
        <button type="submit" class="btn btn-s">${t(locale, 'web.events.test')}</button>
      </div>`,
    )}
    ${
      data.settings.custom.length === 0
        ? ''
        : html`<h4>${t(locale, 'web.events.customTitle')}</h4>
            <div class="events-controls">
              ${data.settings.custom.map((custom) =>
                form(
                  'events-show',
                  html`<input type="hidden" name="custom" value="${custom.id}" />
                    <button type="submit" class="btn btn-s">${custom.title}</button>`,
                ),
              )}
            </div>
            <p class="muted broadcast-hint">${t(locale, 'web.events.showHint')}</p>`
    }`;
}

function watcherBlock(locale: Locale, config: WatcherConfig | null): Html {
  return html`<section class="broadcast-group">
    <h4>${t(locale, 'web.events.watchTitle')}</h4>
    ${
      config
        ? html`<div id="stream-watcher" data-config="${JSON.stringify(config)}">
              <noscript><p class="flash error">${t(locale, 'web.replays.noscript')}</p></noscript>
            </div>
            <script src="/static/stream-watcher.js" defer></script>`
        : html`<p class="muted">${t(locale, 'web.events.watchUnavailable')}</p>`
    }
  </section>`;
}

const numberField = (name: string, value: number | null, min: number, max: number) =>
  html`<input
    type="number"
    name="${name}"
    value="${value === null ? '' : String(value)}"
    min="${String(min)}"
    max="${String(max)}"
  />`;

function settingsForm(locale: Locale, data: EventsCardData): Html {
  const { settings } = data;
  const kindRow = (kind: (typeof SET_KINDS)[number]) => {
    const setting = settings.kinds[kind];
    const hasMin = kind === 'multi_kill' || kind === 'clutch';
    return html`<tr>
      <th scope="row">${kindLabel(locale, kind)}</th>
      <td>
        <input
          type="checkbox"
          name="kind_${kind}_on"
          value="on"
          aria-label="${t(locale, 'web.events.on')}"
          ${setting.on ? 'checked' : ''}
        />
      </td>
      <td>
        ${
          hasMin
            ? html`<input
                type="number"
                name="kind_${kind}_min"
                value="${String(setting.min)}"
                min="${kind === 'multi_kill' ? '2' : '1'}"
                max="5"
                aria-label="${t(locale, `web.events.min.${kind}`)}"
              />`
            : html`<input type="hidden" name="kind_${kind}_min" value="${String(setting.min)}" />`
        }
      </td>
      <td>
        <select name="kind_${kind}_form" aria-label="${t(locale, 'web.events.formField')}">
          ${STREAM_EVENT_FORMS.map((shape) =>
            option(shape, formLabel(locale, shape), shape === setting.form),
          )}
        </select>
      </td>
    </tr>`;
  };
  // The league's own messages, then empty rows to add some, up to the most kept.
  const rows = Array.from({ length: Math.min(settings.custom.length + 1, CUSTOM_ROWS) }, (_, i) => {
    const custom = settings.custom[i];
    const prefix = `custom_${String(i)}`;
    return html`<fieldset class="broadcast-camera">
      <legend>${custom?.title ?? t(locale, 'web.events.customNew')}</legend>
      <input type="hidden" name="${prefix}_id" value="${custom?.id ?? ''}" />
      <div class="broadcast-pair">
        <label
          >${t(locale, 'web.events.customTitleField')}
          <input type="text" name="${prefix}_title" value="${custom?.title ?? ''}" maxlength="40" />
        </label>
        <label
          >${t(locale, 'web.events.customLine')}
          <input type="text" name="${prefix}_line" value="${custom?.line ?? ''}" maxlength="80" />
        </label>
        <label
          >${t(locale, 'web.events.formField')}
          <select name="${prefix}_form">
            ${(['corner', 'lower', 'full'] as const).map((shape) =>
              option(shape, formLabel(locale, shape), shape === (custom?.form ?? 'corner')),
            )}
          </select>
        </label>
        <label
          >${t(locale, 'web.events.trigger')}
          <select name="${prefix}_trigger">
            ${(['manual', 'every', 'map_end'] as const).map((trigger) =>
              option(
                trigger,
                t(locale, `web.events.trigger.${trigger}`),
                trigger === (custom?.trigger ?? 'manual'),
              ),
            )}
          </select>
        </label>
        <label
          >${t(locale, 'web.events.every')}
          ${numberField(`${prefix}_every`, custom?.every_min ?? 15, 5, 180)}
        </label>
      </div>
    </fieldset>`;
  });
  return html`<details class="broadcast-prep events-settings" ${settings.enabled ? '' : 'open'}>
    <summary>${t(locale, 'web.events.settingsTitle')}</summary>
    <form class="events-presets" method="post" action="${action(data, 'events-preset')}">
      ${csrfField(data.csrf)}
      <span>${t(locale, 'web.events.presets')}</span>
      ${(['quiet', 'normal', 'all'] as const).map(
        (preset) =>
          html`<button type="submit" class="btn btn-s" name="preset" value="${preset}">
            ${t(locale, `web.events.preset.${preset}`)}
          </button>`,
      )}
    </form>
    <p class="muted broadcast-hint">${t(locale, 'web.events.presetHint')}</p>
    <form class="broadcast-settings" method="post" action="${action(data, 'events-settings')}">
      ${csrfField(data.csrf)}
      <p class="muted">${t(locale, 'web.events.settingsScope')}</p>
      <label class="broadcast-check"
        ><input type="checkbox" name="enabled" value="on" ${settings.enabled ? 'checked' : ''} />
        ${t(locale, 'web.events.enabled')}
      </label>
      <div class="broadcast-pair">
        <label
          >${t(locale, 'web.events.gap')} ${numberField('gap_s', settings.gap_s, 5, 600)}</label
        >
        <label
          >${t(locale, 'web.events.perRound')} ${numberField('per_round', settings.per_round, 1, 5)}
        </label>
        <label
          >${t(locale, 'web.events.delay')} ${numberField('delay_s', settings.delay_s, 0, 900)}
        </label>
        <label
          >${t(locale, 'web.events.window')}
          ${numberField('multi_kill_window_s', settings.multi_kill_window_s, 1, 60)}
        </label>
      </div>
      <p class="muted broadcast-hint">${t(locale, 'web.events.settingsHint')}</p>
      <section class="broadcast-group">
        <h4>${t(locale, 'web.events.kindsTitle')}</h4>
        <table class="events-kinds">
          <thead>
            <tr>
              <th scope="col"></th>
              <th scope="col">${t(locale, 'web.events.on')}</th>
              <th scope="col">${t(locale, 'web.events.min')}</th>
              <th scope="col">${t(locale, 'web.events.formField')}</th>
            </tr>
          </thead>
          <tbody>
            ${SET_KINDS.map(kindRow)}
          </tbody>
        </table>
        <p class="muted broadcast-hint">${t(locale, 'web.events.formHint')}</p>
      </section>
      <section class="broadcast-group">
        <h4>${t(locale, 'web.events.customTitle')}</h4>
        <p class="muted broadcast-hint">${t(locale, 'web.events.customHint')}</p>
        ${rows}
      </section>
      <p><button type="submit">${t(locale, 'web.events.save')}</button></p>
    </form>
  </details>`;
}

/** The « Événements (bêta) » card. */
export function eventsCard(locale: Locale, data: EventsCardData): Html {
  const { enabled } = data.settings;
  return html`<section class="card broadcast-events" id="events">
    <h3>${t(locale, 'web.events.title')}</h3>
    <p class="muted broadcast-hint">${t(locale, 'web.events.intro')}</p>
    ${
      enabled
        ? html`${stateList(locale, data)} ${controls(locale, data)}
          ${watcherBlock(locale, data.watcher)}`
        : html`<p class="muted">
            ${t(locale, 'web.events.off')} ${data.canSet ? t(locale, 'web.events.offStaff') : ''}
          </p>`
    }
    ${data.canSet ? settingsForm(locale, data) : ''}
  </section>`;
}
