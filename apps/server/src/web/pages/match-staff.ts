import type { ForfeitThresholds, GameScoreSettings, MossGap } from '@ligo/core';
import type { BroadcastLive, BroadcastSettings } from '@ligo/db';
import type { UploaderConfig } from '@ligo/uploader';
import type { MossOverview } from '../../services/moss.ts';
import { html } from 'hono/html';
import { impossibleScore } from '../../discord/match-text.ts';
import { t, type Locale, type MessageKey } from '../../i18n/index.ts';
import { csrfField, formatWhen, pageOf, type Html, type Page } from '../layout.ts';
import { uploaderIsland } from './replays.ts';
import { screenshotLink } from './match-report.ts';
import { scoreFields, type SeriesMap } from './score-fields.ts';
import { vetoResetForm } from './veto.ts';
import type { OverlayScene } from './overlays.ts';
import { eventsCard, type EventsCardData } from './stream-events.ts';

// The match page's staff panel (phase 3f), for league staff only: enter or correct the result,
// validate or refuse the report waiting, record a forfeit, annul the match, and see every score
// screenshot of the match, whatever became of its report. The services check
// staff and the match's state again on every POST.

export const STAFF_DONE = [
  'entered',
  'validated',
  'rejected',
  'voided',
  'forfeited',
  'broadcast',
  'timed',
  'moss_held',
  'moss_released',
] as const;
export type StaffDone = (typeof STAFF_DONE)[number];

const ERROR_KEYS = {
  not_linked: 'match.error.not_linked',
  match_not_found: 'match.error.match_not_found',
  match_closed: 'web.staffMatch.error.match_closed',
  unsupported_series: 'match.error.unsupported_series',
  invalid_score: 'match.error.invalid_score',
  invalid_series: 'match.error.invalid_series',
  impossible_score: 'match.error.impossible_score',
  invalid_screenshot: 'match.error.invalid_screenshot',
  unknown_map: 'match.error.unknown_map',
  screenshot_unstored: 'match.error.screenshot_unstored',
  stale: 'match.error.stale',
  wrong_status: 'match.error.wrong_status',
  reason_required: 'match.error.reason_required',
  invalid_date: 'schedule.error.invalid_date',
  invalid_time: 'schedule.error.invalid_time',
  nonexistent_time: 'schedule.error.nonexistent_time',
  not_schedulable: 'schedule.error.not_schedulable',
  files_missing: 'web.staffMatch.error.files_missing',
  already_held: 'web.staffMatch.error.already_held',
  not_held: 'web.staffMatch.error.not_held',
  events_off: 'web.events.error.events_off',
  not_on_air: 'web.events.error.not_on_air',
  no_rehearsal: 'web.rehearsal.error.no_rehearsal',
  events_invalid: 'web.events.error.invalid',
} as const satisfies Record<string, MessageKey>;
export type StaffError = keyof typeof ERROR_KEYS;
export const isStaffError = (value: string | undefined): value is StaffError =>
  value !== undefined && Object.hasOwn(ERROR_KEYS, value);

export type StaffFlash = { done: StaffDone } | { error: StaffError } | null;

export interface StaffPanelData {
  matchId: number;
  names: { a: string; b: string };
  /** A series' maps to enter one by one (BO3, BO5); null in a best of 1. */
  maps: SeriesMap[] | null;
  /** Whether a result can be entered, and whether it would correct one already counted. */
  entry: { correcting: boolean } | null;
  /** The report waiting for staff, by its screenshot's evidence row. */
  report: { evidenceId: number; score: { a: number; b: number } | null } | null;
  forfeit: {
    counts: { a: number; b: number };
    thresholds: ForfeitThresholds | null;
  } | null;
  canVoid: boolean;
  /** Whether staff may set the time: the match is still to play. */
  canTime: boolean;
  /** Whether the veto has started, so staff may reset it from here: the match still to play. */
  vetoStarted: boolean;
  gameScore: GameScoreSettings | null;
  /** Every score screenshot of the match, the newest report first, each in map order. */
  screenshots: StaffScreenshot[];
  /** The league's time zone, to say when each screenshot was sent. */
  timeZone: string;
  /** The match's MOSS files, where the league asks for them or some were sent (M-47). */
  moss: MossOverview | null;
  /** The match's game has replays, which staff review on their own page. */
  replays: boolean;
  /** MOSS files are missing: validating or entering a result needs a written reason. */
  waiverNeeded: boolean;
  csrf: string;
  flash: StaffFlash;
}

export interface StaffBroadcastAddress {
  scene: OverlayScene;
  label: string;
  url: string;
}

export interface StaffBroadcastData {
  bestOf: number;
  /** Each map of the series by its name, once the veto has decided it. */
  maps: (string | null)[];
  onAir: boolean;
  canManageLinks: boolean;
  live: BroadcastLive;
  settings: BroadcastSettings;
  /** When the scenes' countdown ends, while it runs. */
  countdownAt: number | null;
  ownAddresses: StaffBroadcastAddress[];
  /** Whose addresses are active, for staff to revoke; each address is shown to its owner only. */
  activeLinks: { id: number; name: string; createdAt: number }[];
}

export interface BroadcastPanelData {
  matchId: number;
  names: { a: string; b: string };
  timeZone: string;
  csrf: string;
  broadcast: StaffBroadcastData;
  /**
   * A caster's rehearsal (`/matches/:id/rehearsal`): the same blocks post to it, with no on-air
   * switch and no address renewal, which are the league's.
   */
  rehearsal?: boolean;
  /** The stream's events (beta). */
  events?: EventsCardData;
}

export interface StaffScreenshot {
  evidenceId: number;
  n: number | null;
  map: string | null;
  uploadedBy: string;
  at: number;
  /** Whether the server kept its copy; without it, the bot's post in Discord is all there is. */
  kept: boolean;
  /** The bot's post in the staff queue, for a screenshot only Discord has. */
  url: string | null;
  staffOnly: boolean;
}

/** Discord's own addresses only: anything else stored there is not linked. */
const safeLink = (url: string | null) => (url?.startsWith('https://') ? url : null);

function screenshotsCard(locale: Locale, data: StaffPanelData): Html {
  const series = data.maps !== null;
  return html`<div class="card">
    <h3>${t(locale, 'web.screenshots.title')}</h3>
    ${
      data.screenshots.length === 0
        ? html`<p class="muted">${t(locale, 'web.screenshots.none')}</p>`
        : data.screenshots.map((shot) => {
            const by = t(locale, 'web.screenshots.by', {
              name: shot.uploadedBy,
              when: formatWhen(locale, shot.at, data.timeZone),
            });
            const link = safeLink(shot.url);
            return html`<div>
              ${
                shot.kept
                  ? screenshotLink(locale, series, shot)
                  : link
                    ? html`<p>
                        <a href="${link}" rel="noreferrer">
                          ${t(locale, 'web.screenshots.discordOnly')}</a
                        >
                      </p>`
                    : ''
              }
              <p class="muted">
                ${by}${shot.staffOnly ? ` · ${t(locale, 'web.screenshots.staffOnly')}` : ''}
              </p>
            </div>`;
          })
    }
  </div>`;
}

/** Staff's reason to validate while MOSS files are missing, kept in the audit log. */
function waiverField(locale: Locale, data: StaffPanelData): Html | string {
  return data.waiverNeeded
    ? html`<label
          >${t(locale, 'web.staffMatch.waiver')}
          <textarea name="waiver" maxlength="500" rows="2" required></textarea>
        </label>
        <p class="muted">${t(locale, 'web.staffMatch.waiverHint')}</p>`
    : '';
}

function gapText(locale: Locale, data: StaffPanelData, gap: MossGap): string | null {
  const team = data.names[gap.side];
  if (gap.kind === 'too_few_players')
    return t(locale, 'web.staffMatch.moss.tooFew', { team, seen: gap.seen });
  if (gap.kind === 'unknown_player')
    return t(locale, 'web.staffMatch.moss.unknown', { team, name: gap.name });
  return null;
}

function mossCard(locale: Locale, data: StaffPanelData, moss: MossOverview): Html {
  const side = (which: 'a' | 'b') =>
    html`<div>
      <h4>${data.names[which]}</h4>
      <ul>
        ${moss.sides[which].map(
          (row) =>
            html`<li>
              ${row.slot === null ? row.name : t(locale, 'web.staffMatch.moss.slot', { n: row.slot })}
              :
              ${
                row.evidenceId === null
                  ? html`<span class="muted">${t(locale, 'web.staffMatch.moss.missing')}</span>`
                  : html`<a href="/evidence/${String(row.evidenceId)}"
                      >${t(locale, 'web.staffMatch.moss.download')}</a
                    >`
              }
            </li>`,
        )}
      </ul>
    </div>`;
  const notes = moss.gaps.flatMap((gap) => {
    const text = gapText(locale, data, gap);
    return text === null ? [] : [text];
  });
  return html`<div class="card">
    <h3>${t(locale, 'web.staffMatch.moss.title')}</h3>
    ${moss.required ? '' : html`<p class="muted">${t(locale, 'web.staffMatch.moss.optional')}</p>`}
    ${notes.map((note) => html`<p class="flash error">${note}</p>`)}
    <div class="grid2 moss-sides">${side('a')} ${side('b')}</div>
    ${
      moss.held
        ? html`<p>${t(locale, 'web.staffMatch.moss.held', { reason: moss.held.reason })}</p>
            <form method="post" action="${action(data, 'moss-release')}">
              ${csrfField(data.csrf)}
              <button type="submit">${t(locale, 'web.staffMatch.moss.release')}</button>
            </form>`
        : html`<form method="post" action="${action(data, 'moss-hold')}">
            ${csrfField(data.csrf)}
            <label
              >${t(locale, 'web.staffMatch.moss.holdReason')}
              <textarea name="reason" maxlength="500" rows="2" required></textarea>
            </label>
            <p class="muted">${t(locale, 'web.staffMatch.moss.holdHint')}</p>
            <button type="submit">${t(locale, 'web.staffMatch.moss.hold')}</button>
          </form>`
    }
  </div>`;
}

function flashView(locale: Locale, data: StaffPanelData): Html | string {
  const { flash } = data;
  if (!flash) return '';
  if ('done' in flash) {
    return html`<p class="card flash">${t(locale, `web.staffMatch.done.${flash.done}`)}</p>`;
  }
  const text =
    flash.error === 'impossible_score' && data.gameScore
      ? impossibleScore(locale, data.gameScore)
      : t(locale, ERROR_KEYS[flash.error]);
  return html`<p class="card flash error">${text}</p>`;
}

const action = (data: StaffPanelData, what: string) =>
  `/matches/${String(data.matchId)}/staff/${what}`;

function reportForms(
  locale: Locale,
  data: StaffPanelData,
  report: NonNullable<StaffPanelData['report']>,
): Html {
  const evidence = html`<input
    type="hidden"
    name="evidence"
    value="${String(report.evidenceId)}"
  />`;
  const line = report.score
    ? t(locale, 'web.report.line', {
        a: data.names.a,
        b: data.names.b,
        scoreA: report.score.a,
        scoreB: report.score.b,
      })
    : '';
  return html`<div class="card">
    <h3>${t(locale, 'web.staffMatch.report')}</h3>
    <p><strong>${line}</strong></p>
    <form method="post" action="${action(data, 'validate')}">
      ${csrfField(data.csrf)} ${evidence} ${waiverField(locale, data)}
      <button type="submit">${t(locale, 'report.button.validate')}</button>
    </form>
    <form method="post" action="${action(data, 'reject')}">
      ${csrfField(data.csrf)} ${evidence}
      <button type="submit" class="danger">${t(locale, 'report.button.reject')}</button>
    </form>
  </div>`;
}

function entryForm(locale: Locale, data: StaffPanelData, correcting: boolean): Html {
  return html`<form
    class="card"
    method="post"
    action="${action(data, 'result')}"
    enctype="multipart/form-data"
  >
    ${csrfField(data.csrf)}
    <h3>${t(locale, correcting ? 'web.staffMatch.correct' : 'web.staffMatch.enter')}</h3>
    ${scoreFields(locale, data.names, data.maps, 'staff')}
    ${
      data.maps
        ? ''
        : html`<label
            >${t(locale, 'web.staffMatch.screenshot')}
            <input type="file" name="screenshot" accept="image/png,image/jpeg,image/webp"
          /></label>`
    }
    <p class="muted">${t(locale, 'web.staffMatch.entryHint')}</p>
    ${correcting ? '' : waiverField(locale, data)}
    <button type="submit">${t(locale, 'web.staffMatch.save')}</button>
  </form>`;
}

function forfeitForm(
  locale: Locale,
  data: StaffPanelData,
  forfeit: NonNullable<StaffPanelData['forfeit']>,
): Html {
  const warning = forfeit.thresholds?.warning_at ?? null;
  const exclusion = forfeit.thresholds?.exclusion_at ?? null;
  const rule =
    exclusion === null
      ? ''
      : warning === null
        ? t(locale, 'web.staffMatch.exclusionAt', { exclusion })
        : t(locale, 'web.staffMatch.thresholds', { warning, exclusion });
  return html`<form class="card" method="post" action="${action(data, 'forfeit')}">
    ${csrfField(data.csrf)}
    <h3>${t(locale, 'web.staffMatch.forfeit')}</h3>
    <p class="muted">
      ${t(locale, 'web.staffMatch.count', { team: data.names.a, count: forfeit.counts.a })} ·
      ${t(locale, 'web.staffMatch.count', { team: data.names.b, count: forfeit.counts.b })}
    </p>
    ${rule ? html`<p class="muted">${rule}</p>` : ''}
    <label
      >${t(locale, 'web.staffMatch.forfeitSide')}
      <select name="side" required>
        <option value="a">${data.names.a}</option>
        <option value="b">${data.names.b}</option>
        <option value="both">${t(locale, 'web.staffMatch.forfeitBoth')}</option>
      </select></label
    >
    ${
      forfeit.thresholds
        ? html`<label
              ><input type="checkbox" name="uncounted" value="yes" />
              ${t(locale, 'web.staffMatch.uncounted')}</label
            >
            <label
              >${t(locale, 'web.staffMatch.uncountedReason')}
              <input name="uncounted_reason" maxlength="500"
            /></label>
            <p class="muted">${t(locale, 'web.staffMatch.uncountedHelp')}</p>`
        : ''
    }
    <label><input type="checkbox" required /> ${t(locale, 'web.staffMatch.confirm')}</label>
    <button type="submit" class="danger">${t(locale, 'web.staffMatch.forfeitSave')}</button>
  </form>`;
}

function timeForm(locale: Locale, data: StaffPanelData): Html {
  return html`<form class="card" method="post" action="${action(data, 'time')}">
    ${csrfField(data.csrf)}
    <h3>${t(locale, 'web.staffMatch.time')}</h3>
    <label>${t(locale, 'web.staffMatch.date')} <input type="date" name="date" required /></label>
    <label>${t(locale, 'web.staffMatch.hour')} <input type="time" name="time" required /></label>
    <p class="muted">${t(locale, 'web.staffMatch.timeHint')}</p>
    <button type="submit">${t(locale, 'web.staffMatch.timeSave')}</button>
  </form>`;
}

function voidForm(locale: Locale, data: StaffPanelData): Html {
  return html`<form class="card" method="post" action="${action(data, 'void')}">
    ${csrfField(data.csrf)}
    <h3>${t(locale, 'web.staffMatch.void')}</h3>
    <label
      >${t(locale, 'web.staffMatch.voidReason')}
      <textarea name="reason" maxlength="500" rows="2" required></textarea>
    </label>
    <p class="muted">${t(locale, 'web.staffMatch.voidHint')}</p>
    <button type="submit" class="danger">${t(locale, 'web.staffMatch.voidSave')}</button>
  </form>`;
}

const broadcastAction = (data: Pick<BroadcastPanelData, 'matchId' | 'rehearsal'>, what: string) =>
  data.rehearsal
    ? `/matches/${String(data.matchId)}/rehearsal/${what}`
    : `/matches/${String(data.matchId)}/staff/broadcast/${what}`;

function option(value: string, label: string, selected: boolean): Html {
  return selected
    ? html`<option value="${value}" selected>${label}</option>`
    : html`<option value="${value}">${label}</option>`;
}

function cameraFields(
  locale: Locale,
  title: string,
  prefix: string,
  camera: BroadcastSettings['casters'][number],
  n: number | null,
): Html {
  // `data-n` lets the page hide the blocks past the chosen count (site.css, `:has`).
  return html`<fieldset class="broadcast-camera" ${n === null ? '' : html`data-n="${String(n)}"`}>
    <legend>${title}</legend>
    <div class="broadcast-pair">
      <label
        >${t(locale, 'web.staffMatch.broadcast.name')}
        <input type="text" name="${prefix}_name" value="${camera.name}" maxlength="60" />
      </label>
      <label
        >${t(locale, 'web.staffMatch.broadcast.handle')}
        <input type="text" name="${prefix}_handle" value="${camera.handle}" maxlength="60" />
      </label>
    </div>
    <details class="broadcast-advanced" ${camera.camera_url || camera.in_obs ? 'open' : ''}>
      <summary>${t(locale, 'web.staffMatch.broadcast.cameraOptional')}</summary>
      <label
        >${t(locale, 'web.staffMatch.broadcast.camera')}
        <input
          type="url"
          name="${prefix}_camera_url"
          value="${camera.camera_url ?? ''}"
          maxlength="500"
        />
      </label>
      <label class="broadcast-check"
        ><input
          type="checkbox"
          name="${prefix}_in_obs"
          value="yes"
          ${camera.in_obs ? 'checked' : ''}
        />
        ${t(locale, 'web.staffMatch.broadcast.inObs')}
      </label>
    </details>
  </fieldset>`;
}

type Side = 'a' | 'b';

/**
 * One map of the live score: a click on a team records the map and moves on to the next; the
 * rounds are optional. Sent with htmx, the page swaps the live zone without reloading.
 */
function gameRow(
  locale: Locale,
  data: Pick<BroadcastPanelData, 'matchId' | 'names' | 'csrf' | 'rehearsal'>,
  n: number,
  game: BroadcastLive['games'][number] | undefined,
  map: string | null,
  state: 'current' | 'won' | 'unplayed' | 'upcoming',
): Html {
  const winner = game?.winner ?? null;
  const target = '#broadcast-live-zone';
  const teamButton = (side: Side) => {
    const name = data.names[side];
    const won = winner === side;
    return html`<button
      type="submit"
      name="winner"
      value="${side}"
      class="broadcast-win${won ? ' won' : ''}"
      aria-pressed="${won ? 'true' : 'false'}"
      title="${t(locale, 'web.staffMatch.broadcast.wins', { team: name })}"
    >
      ${name}
    </button>`;
  };
  const rounds = (side: Side) =>
    html`<input
      type="number"
      name="score_${side}"
      min="0"
      max="99"
      inputmode="numeric"
      value="${game?.[side === 'a' ? 'score_a' : 'score_b'] ?? ''}"
      aria-label="${t(locale, 'web.staffMatch.broadcast.rounds', { team: data.names[side] })}"
    />`;
  return html`<li class="broadcast-game is-${state}">
    <form
      method="post"
      action="${broadcastAction(data, 'game')}"
      hx-post="${broadcastAction(data, 'game')}"
      hx-target="${target}"
      hx-select="${target}"
      hx-swap="outerHTML"
    >
      ${csrfField(data.csrf)}
      <input type="hidden" name="game" value="${String(n)}" />
      <!-- Enter in a rounds field saves them and keeps the winner: the first button is the default. -->
      <button
        type="submit"
        name="winner"
        value="${winner ?? 'none'}"
        class="broadcast-default"
        tabindex="-1"
        aria-hidden="true"
      ></button>
      <span class="broadcast-map">
        <span class="broadcast-n">${t(locale, 'web.staffMatch.broadcast.game', { n })}</span>
        <span class="broadcast-map-name"
          >${map ?? t(locale, 'web.staffMatch.broadcast.mapTbd')}</span
        >
        ${
          state === 'current'
            ? html`<span class="broadcast-badge"
                >${t(locale, 'web.staffMatch.broadcast.current')}</span
              >`
            : state === 'unplayed'
              ? html`<span class="broadcast-badge muted"
                  >${t(locale, 'web.staffMatch.broadcast.unplayed')}</span
                >`
              : ''
        }
      </span>
      <span class="broadcast-score">
        ${teamButton('a')} ${rounds('a')} <span aria-hidden="true">–</span> ${rounds('b')}
        ${teamButton('b')}
      </span>
      ${
        winner
          ? html`<button type="submit" name="winner" value="none" class="broadcast-undo">
              ${t(locale, 'web.staffMatch.broadcast.undo')}
            </button>`
          : html`<span class="broadcast-undo-slot"></span>`
      }
    </form>
  </li>`;
}

export function liveCard(locale: Locale, data: BroadcastPanelData): Html {
  const { broadcast } = data;
  const games = broadcast.live.games;
  const wins = (side: Side) => games.filter((game) => game.winner === side).length;
  const needed = Math.ceil(broadcast.bestOf / 2);
  const decided = wins('a') >= needed || wins('b') >= needed;
  const rows = Array.from({ length: broadcast.bestOf }, (_, index) => {
    const n = index + 1;
    const game = games[index];
    const state =
      game && game.winner !== null
        ? 'won'
        : decided
          ? 'unplayed'
          : n === broadcast.live.current
            ? 'current'
            : 'upcoming';
    return gameRow(locale, data, n, game, broadcast.maps[index] ?? null, state);
  });
  const air = data.rehearsal
    ? ''
    : html`<div class="broadcast-air ${broadcast.onAir ? 'is-on' : 'is-off'}">
        <p>
          <span class="broadcast-dot" aria-hidden="true"></span>
          <strong
            >${t(locale, broadcast.onAir ? 'web.staffMatch.broadcast.onAir' : 'web.staffMatch.broadcast.offAir')}</strong
          >
        </p>
        <form method="post" action="${broadcastAction(data, 'on-air')}">
          ${csrfField(data.csrf)}
          <input type="hidden" name="on_air" value="${broadcast.onAir ? 'no' : 'yes'}" />
          <button type="submit" class="${broadcast.onAir ? 'danger' : ''}">
            ${t(locale, broadcast.onAir ? 'web.staffMatch.broadcast.takeOffAir' : 'web.staffMatch.broadcast.putOnAir')}
          </button>
        </form>
      </div>`;
  return html`<section class="card broadcast-live">
    <h3>${t(locale, 'web.staffMatch.broadcast.liveTitle')}</h3>
    ${air}
    ${
      broadcast.onAir || data.rehearsal
        ? html`<p class="broadcast-series">
              <span>${data.names.a}</span>
              <strong>${String(wins('a'))} – ${String(wins('b'))}</strong>
              <span>${data.names.b}</span>
            </p>
            <ol class="broadcast-games">
              ${rows}
            </ol>
            <p class="muted broadcast-hint">${t(locale, 'web.staffMatch.broadcast.liveHint')}</p>`
        : html`<p class="muted broadcast-hint">
            ${t(locale, 'web.staffMatch.broadcast.offAirHint')}
          </p>`
    }
  </section>`;
}

const COUNTDOWN_MINUTES = [5, 10, 15, 30] as const;

/** The scenes' countdown, one click away: so many minutes from now, or until a time of day. */
export function countdownCard(locale: Locale, data: BroadcastPanelData): Html {
  const { countdownAt } = data.broadcast;
  // Only this card is swapped: names typed in the settings below and not saved yet stay.
  const target = '#broadcast-countdown';
  const form = (content: Html | Html[]) =>
    html`<form
      method="post"
      action="${broadcastAction(data, 'countdown')}"
      hx-post="${broadcastAction(data, 'countdown')}"
      hx-target="${target}"
      hx-select="${target}"
      hx-swap="outerHTML"
    >
      ${csrfField(data.csrf)} ${content}
    </form>`;
  return html`<section class="card broadcast-countdown" id="broadcast-countdown">
    <h3>${t(locale, 'web.staffMatch.broadcast.countdown')}</h3>
    ${
      countdownAt === null
        ? ''
        : html`<div class="broadcast-air is-on">
            <p>
              <span class="broadcast-dot" aria-hidden="true"></span>
              <strong
                >${t(locale, 'web.staffMatch.broadcast.countdownUntil', {
                  when: formatWhen(locale, countdownAt, data.timeZone),
                })}</strong
              >
            </p>
            ${form(
              html`<button type="submit" name="stop" value="yes" class="danger">
                ${t(locale, 'web.staffMatch.broadcast.countdownStop')}
              </button>`,
            )}
          </div>`
    }
    <div class="broadcast-countdown-start">
      ${form(
        COUNTDOWN_MINUTES.map(
          (minutes) =>
            html`<button type="submit" name="minutes" value="${String(minutes)}">
              ${t(locale, 'web.staffMatch.broadcast.countdownMinutes', { n: minutes })}
            </button>`,
        ),
      )}
      ${form(
        html`<label
            >${t(locale, 'web.staffMatch.broadcast.countdownTime')}
            <input type="time" name="time" required />
          </label>
          <button type="submit">${t(locale, 'web.staffMatch.broadcast.countdownStart')}</button>`,
      )}
    </div>
    <p class="muted broadcast-hint">
      ${t(locale, data.rehearsal ? 'web.rehearsal.countdownHint' : 'web.staffMatch.broadcast.countdownHint')}
    </p>
  </section>`;
}

function count(name: string, values: readonly number[], selected: number): Html {
  return html`<select name="${name}">
    ${values.map((value) => option(String(value), String(value), value === selected))}
  </select>`;
}

export function settingsCard(
  locale: Locale,
  data: Pick<BroadcastPanelData, 'matchId' | 'csrf' | 'rehearsal'>,
  settings: BroadcastSettings,
  open: boolean,
): Html {
  const blankCamera: BroadcastSettings['casters'][number] = {
    name: '',
    handle: '',
    camera_url: null,
    in_obs: false,
  };
  const cameras = (kind: 'caster' | 'host') =>
    Array.from({ length: 3 }, (_, index) =>
      cameraFields(
        locale,
        t(locale, `web.staffMatch.broadcast.${kind}`, { n: index + 1 }),
        `${kind}_${String(index)}`,
        (kind === 'caster' ? settings.casters : settings.hosts)[index] ?? blankCamera,
        index + 1,
      ),
    );
  return html`<details class="card broadcast-prep" ${open ? 'open' : ''}>
    <summary>${t(locale, 'web.staffMatch.broadcast.settingsTitle')}</summary>
    <form class="broadcast-settings" method="post" action="${broadcastAction(data, 'settings')}">
      ${csrfField(data.csrf)}
      <p class="muted">
        ${t(locale, data.rehearsal ? 'web.rehearsal.settingsScope' : 'web.staffMatch.broadcast.settingsScope')}
      </p>
      <div class="broadcast-pair">
        <label class="broadcast-check"
          ><input
            type="checkbox"
            name="show_maps"
            value="yes"
            ${settings.show_maps ? 'checked' : ''}
          />
          ${t(locale, 'web.staffMatch.broadcast.showMaps')}
        </label>
      </div>
      <section class="broadcast-group broadcast-casters">
        <h4>${t(locale, 'web.staffMatch.broadcast.casters')}</h4>
        <p class="muted broadcast-hint">${t(locale, 'web.staffMatch.broadcast.cameraHint')}</p>
        <label class="broadcast-count"
          >${t(locale, 'web.staffMatch.broadcast.casterCount')}
          ${count('caster_count', [1, 2, 3], settings.caster_count)}
        </label>
        <div class="broadcast-cameras">${cameras('caster')}</div>
      </section>
      <section class="broadcast-group broadcast-hosts">
        <h4>${t(locale, 'web.staffMatch.broadcast.interview')}</h4>
        ${cameraFields(
          locale,
          t(locale, 'web.staffMatch.broadcast.guest'),
          'guest',
          settings.guest ?? blankCamera,
          null,
        )}
        <label class="broadcast-count"
          >${t(locale, 'web.staffMatch.broadcast.hostCount')}
          ${count('host_count', [0, 1, 2, 3], settings.host_count)}
        </label>
        <div class="broadcast-cameras">${cameras('host')}</div>
      </section>
      <p><button type="submit">${t(locale, 'web.staffMatch.broadcast.saveSettings')}</button></p>
    </form>
  </details>`;
}

/** One line per scene: its name opens it, the button copies its address for OBS. */
export function obsCard(locale: Locale, data: BroadcastPanelData): Html {
  const { ownAddresses } = data.broadcast;
  return html`<section class="card broadcast-obs">
    <h3>
      ${t(locale, data.rehearsal ? 'web.rehearsal.obsTitle' : 'web.staffMatch.broadcast.myObs')}
    </h3>
    <p class="muted broadcast-hint">
      ${t(locale, data.rehearsal ? 'web.rehearsal.obsHint' : 'web.staffMatch.broadcast.obsHint')}
    </p>
    <p class="muted broadcast-hint">${t(locale, 'web.staffMatch.broadcast.obsKeep')}</p>
    <ul class="broadcast-addresses">
      ${ownAddresses.map(
        (address) =>
          html`<li>
            <a href="${address.url}" target="_blank" rel="noopener noreferrer">${address.label}</a>
            <input type="hidden" id="obs-${address.scene}" value="${address.url}" />
            <button type="button" class="btn btn-s" data-copy="obs-${address.scene}">
              ${t(locale, 'web.staffMatch.broadcast.copy')}
            </button>
            <input type="hidden" id="obs-${address.scene}-beta" value="${address.url}?beta=1" />
            <button type="button" class="btn btn-s" data-copy="obs-${address.scene}-beta">
              ${t(locale, 'web.staffMatch.broadcast.copyBeta')}
            </button>
          </li>`,
      )}
    </ul>
    <p class="muted broadcast-hint">${t(locale, 'web.staffMatch.broadcast.betaHint')}</p>
    ${
      data.rehearsal
        ? ''
        : html`<form
            method="post"
            action="${broadcastAction(data, 'renew')}"
            class="broadcast-renew"
          >
            ${csrfField(data.csrf)}
            <button type="submit" class="btn btn-s">
              ${t(locale, 'web.staffMatch.broadcast.renew')}
            </button>
            <span class="muted">${t(locale, 'web.staffMatch.broadcast.renewHint')}</span>
          </form>`
    }
    <script src="/static/share.js" defer></script>
  </section>`;
}

function activeLinksCard(locale: Locale, data: BroadcastPanelData): Html {
  const { activeLinks } = data.broadcast;
  return html`<section class="card broadcast-active">
    <h3>${t(locale, 'web.staffMatch.broadcast.activeLinks')}</h3>
    ${
      activeLinks.length === 0
        ? html`<p class="muted">${t(locale, 'web.staffMatch.broadcast.noLinks')}</p>`
        : html`<ul class="broadcast-links">
            ${activeLinks.map(
              (link) =>
                html`<li>
                  <span
                    >${t(locale, 'web.staffMatch.broadcast.linkOwner', {
                      name: link.name,
                      when: formatWhen(locale, link.createdAt, data.timeZone),
                    })}</span
                  >
                  <form method="post" action="${broadcastAction(data, 'revoke')}">
                    ${csrfField(data.csrf)}
                    <input type="hidden" name="link_id" value="${String(link.id)}" />
                    <button type="submit" class="danger btn-s">
                      ${t(locale, 'web.staffMatch.broadcast.revoke')}
                    </button>
                  </form>
                </li>`,
            )}
          </ul>`
    }
  </section>`;
}

/** The way to the caster's rehearsal, on the broadcast page. */
function rehearsalLink(locale: Locale, matchId: number): Html {
  return html`<p class="rehearsal-link">
    <a href="/matches/${String(matchId)}/rehearsal">${t(locale, 'web.rehearsal.open')}</a>
  </p>`;
}

/** The casters' tab: the link to the broadcast page, on the match page. */
export function broadcastLinkCard(locale: Locale, matchId: number): Html {
  return html`<div class="card broadcast-panel">
    <h3>${t(locale, 'web.staffMatch.broadcast.title')}</h3>
    <p>
      <a href="/matches/${String(matchId)}/broadcast"
        >${t(locale, 'web.staffMatch.broadcast.open')}</a
      >
    </p>
  </div>`;
}

/** The casters' own recording of the map that just ended, for the MVP (17 December 2026). */
const replaysCard = (locale: Locale, config: UploaderConfig | null): Html =>
  html`<section class="card broadcast-replays">
    <h3>${t(locale, 'web.staffMatch.broadcast.replaysTitle')}</h3>
    <p class="muted broadcast-hint">${t(locale, 'web.staffMatch.broadcast.replaysHint')}</p>
    ${uploaderIsland(locale, config)}
  </section>`;

/** `/matches/:id/broadcast`: the casters' page, for league staff and commentators. */
export function broadcastPage(
  locale: Locale,
  data: BroadcastPanelData & {
    flash: StaffFlash;
    /** The casters' replay upload; undefined for a match that takes none, null when it is down. */
    uploader?: UploaderConfig | null | undefined;
    /** The casters' leaderboard, for a game with replays. */
    mvp: Html | string;
  },
): Page {
  const title = t(locale, 'web.staffMatch.broadcast.pageTitle', data.names);
  const { flash } = data;
  const notice = !flash
    ? ''
    : 'done' in flash
      ? html`<p class="card flash">${t(locale, `web.staffMatch.done.${flash.done}`)}</p>`
      : html`<p class="card flash error">${t(locale, ERROR_KEYS[flash.error])}</p>`;
  // The live zone is what a score click swaps: the notice comes with it.
  return pageOf(
    title,
    html`<p>
        <a href="/matches/${String(data.matchId)}">${t(locale, 'web.staffMatch.broadcast.back')}</a>
      </p>
      <h1>${title}</h1>
      ${rehearsalLink(locale, data.matchId)} ${data.mvp}
      <div class="broadcast-grid" id="broadcast">
        <div class="broadcast-col">
          <div id="broadcast-live-zone">${notice} ${liveCard(locale, data)}</div>
          ${data.uploader === undefined ? '' : replaysCard(locale, data.uploader)}
          ${countdownCard(locale, data)}
          ${settingsCard(locale, data, data.broadcast.settings, !data.broadcast.onAir)}
        </div>
        <div class="broadcast-col">
          ${obsCard(locale, data)} ${data.events ? eventsCard(locale, data.events) : ''}
          ${data.broadcast.canManageLinks ? activeLinksCard(locale, data) : ''}
        </div>
      </div>`,
  );
}

/** What waits for staff on this match, so the tab answers "anything to do?" before any form. */
function todoCard(locale: Locale, data: StaffPanelData): Html {
  // Files go missing only once there is a result to back: before the match, none is late.
  const played = data.report !== null || data.entry?.correcting === true;
  const missing =
    played && data.waiverNeeded && data.moss
      ? [...data.moss.sides.a, ...data.moss.sides.b].filter((row) => row.evidenceId === null).length
      : 0;
  const items = [
    data.report
      ? html`<li><a href="#st-report">${t(locale, 'web.staffMatch.todo.report')}</a></li>`
      : '',
    missing > 0
      ? html`<li>
          <a href="#st-moss">${t(locale, 'web.staffMatch.todo.moss', { count: missing })}</a>
        </li>`
      : '',
  ].filter((item) => item !== '');
  return items.length === 0
    ? html`<p class="note ok st-todo">${t(locale, 'web.staffMatch.todo.none')}</p>`
    : html`<div class="card todo st-todo">
        <p><strong>${t(locale, 'web.staffMatch.todo.title')}</strong></p>
        <ul>
          ${items}
        </ul>
      </div>`;
}

/** A group of the Staff tab: its own heading, its cards one under the other. */
function group(title: string, content: readonly (Html | string)[], id?: string): Html | string {
  const filled = content.filter((part) => part !== '');
  if (filled.length === 0) return '';
  return html`<section class="st-group" ${id ? html`id="${id}"` : ''}>
    <h3 class="st-h">${title}</h3>
    ${filled}
  </section>`;
}

export function staffPanel(locale: Locale, data: StaffPanelData): Html {
  const replays = data.replays
    ? html`<p class="card">
        <a href="/matches/${String(data.matchId)}/staff/replays"
          >${t(locale, 'web.replayReview.link')}</a
        >
      </p>`
    : '';
  // Forfeit, annulment and the veto's reset undo what teams did: closed until staff open them.
  const danger = [
    data.forfeit ? forfeitForm(locale, data, data.forfeit) : '',
    data.canVoid ? voidForm(locale, data) : '',
    data.canTime && data.vetoStarted ? vetoResetForm(locale, data) : '',
  ].filter((part) => part !== '');
  return html`<section id="staff" class="st">
    <h2>${t(locale, 'web.staffMatch.title')}</h2>
    ${flashView(locale, data)} ${todoCard(locale, data)}
    <div class="grid2 st-cols">
      <div class="st-col">
        ${group(
          t(locale, 'web.staffMatch.group.result'),
          [
            data.report ? reportForms(locale, data, data.report) : '',
            data.entry ? entryForm(locale, data, data.entry.correcting) : '',
          ],
          'st-report',
        )}
        ${group(
          t(locale, 'web.staffMatch.group.evidence'),
          [
            screenshotsCard(locale, data),
            data.moss ? mossCard(locale, data, data.moss) : '',
            replays,
          ],
          'st-moss',
        )}
      </div>
      <div class="st-col">
        ${group(t(locale, 'web.staffMatch.group.match'), [
          data.canTime ? timeForm(locale, data) : '',
          broadcastLinkCard(locale, data.matchId),
        ])}
        ${
          danger.length === 0
            ? ''
            : html`<details class="st-danger">
                <summary>${t(locale, 'web.staffMatch.group.danger')}</summary>
                ${danger}
              </details>`
        }
      </div>
    </div>
  </section>`;
}
