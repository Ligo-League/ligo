import type { VetoTeam } from '@ligo/core';
import { html } from 'hono/html';
import { sideLabel, vetoChoiceLabel, vetoTeamName } from '../../discord/veto-message.ts';
import { t, type Locale, type MessageKey } from '../../i18n/index.ts';
import type { VetoView } from '../../services/veto.ts';
import { csrfField, formatWhen, type Html } from '../layout.ts';
import { mapPicture } from '../parts.ts';

// The map veto on the website (phase 3e): what the Discord message shows, as a page. It asks
// the server every few seconds whether the veto moved (htmx), and stops once it is over. Choices
// are forms: they work without JavaScript, and the service checks each one again.

export const VETO_DONE = ['started', 'started_unposted', 'chosen', 'reset'] as const;
export type VetoDone = (typeof VETO_DONE)[number];

const ERROR_KEYS = {
  not_linked: 'veto.error.not_linked',
  no_team: 'veto.error.no_team',
  match_not_found: 'veto.error.match_not_found',
  not_your_match: 'veto.error.not_your_match',
  not_schedulable: 'veto.error.not_schedulable',
  team_excluded: 'veto.error.team_excluded',
  already_started: 'veto.error.already_started',
  no_format: 'veto.error.no_format',
  pool_size: 'veto.error.pool_size',
  no_ranks: 'veto.error.no_ranks',
  not_started: 'veto.error.not_started',
  stale: 'veto.error.stale',
  finished: 'veto.error.finished',
  not_your_turn: 'veto.error.not_your_turn',
  invalid_choice: 'veto.error.invalid_choice',
  not_staff: 'veto.error.not_staff',
  reason_required: 'veto.error.reason_required',
  has_uploads: 'veto.error.has_uploads',
} as const satisfies Record<string, MessageKey>;
export type VetoError = keyof typeof ERROR_KEYS;
export const isVetoError = (value: string | undefined): value is VetoError =>
  value !== undefined && Object.hasOwn(ERROR_KEYS, value);

export type VetoFlash = { done: VetoDone } | { error: VetoError } | null;

/** The longest reason staff may give for a reset; it is shown in Discord. */
export const VETO_RESET_REASON_MAX = 200;

/** How often the page asks whether the veto moved. */
export const VETO_POLL_SECONDS = 3;

export interface VetoSectionData {
  matchId: number;
  names: { a: string; b: string };
  bestOf: number;
  /** Null until the veto starts. */
  view: VetoView | null;
  /** The sides the viewer acts for: their turns get the choices. */
  sides: ('a' | 'b')[];
  /** Whether the viewer is staff with no part in the match, who may choose for either team. */
  staffActs: boolean;
  /** Whether the viewer may start the veto: a side or league staff, the match still to play. */
  canStart: boolean;
  /** Whether the viewer may reset the veto: league or division staff, the veto started. */
  canReset: boolean;
  /** Whether the viewer asked to start the veto, and is asked to confirm it (M-59). */
  confirmStart: boolean;
  /** The match's agreed time, if any, said when the start is confirmed. */
  scheduledAt: number | null;
  timeZone: string;
  csrf: string;
  flash: VetoFlash;
  /** Whether the viewer is the match's staff: the match's frame then shows its staff tab. */
  staff?: boolean;
  /** The pictures the league uploaded for its maps, by map key; the bundled ones otherwise. */
  pictures: Readonly<Record<string, string>>;
}

/** What the page last showed: the number of steps, or -1 before the start. */
export const vetoMarker = (view: VetoView | null): number => view?.steps.length ?? -1;

function clock(locale: Locale, at: number, timeZone: string): string {
  return new Intl.DateTimeFormat(locale === 'fr' ? 'fr-FR' : 'en-GB', {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    timeZone,
  }).format(at);
}

/** The steps so far, line by line, as the Discord message gives them. */
function stepLines(locale: Locale, view: VetoView): string[] {
  const name = (team: VetoTeam | null) => vetoTeamName(view, team);
  const { match } = view;
  const lines =
    view.byCoin || view.host === null
      ? [t(locale, 'web.veto.coin', { winner: name('A') })]
      : [
          t(locale, 'veto.roles', {
            chooser: name('A'),
            other: name('B'),
            host: match[view.host].name,
          }),
        ];
  for (const step of view.steps) {
    const late = step.timedOut ? t(locale, 'veto.timedOut') : '';
    if (
      step.action === 'toss_choice' &&
      (step.choice === 'side_selection' || step.choice === 'first_ban')
    ) {
      lines.push(t(locale, `veto.tossChoice.${step.choice}`, { team: name(step.team) }) + late);
    } else if (step.action === 'first_ban' && (step.choice === 'A' || step.choice === 'B')) {
      lines.push(t(locale, 'veto.firstBan', { team: name(step.choice) }) + late);
    }
  }
  const bans = view.steps
    .filter((step) => step.action === 'ban')
    .map((step) =>
      t(locale, step.timedOut ? 'veto.ban.timedOut' : 'veto.ban', {
        map: step.map ?? '?',
        team: name(step.team),
      }),
    );
  if (bans.length > 0) lines.push(t(locale, 'veto.bans', { list: bans.join(', ') }));
  for (const step of view.steps) {
    if (step.action !== 'pick' && step.action !== 'decider') continue;
    const game = { n: step.game ?? 1, map: step.map ?? '?', team: name(step.team) };
    const key: MessageKey =
      match.bestOf === 1
        ? 'web.veto.game'
        : step.action === 'decider'
          ? 'web.veto.game.decider'
          : 'web.veto.game.picked';
    const parts = [t(locale, key, game)];
    const toss = view.steps.find((s) => s.action === 'toss' && s.game === step.game);
    if (toss) parts.push(t(locale, 'veto.deciderToss', { team: name(toss.team) }));
    const side = view.steps.find((s) => s.action === 'side' && s.game === step.game);
    const otSide = view.steps.find((s) => s.action === 'ot_side' && s.game === step.game);
    if (side?.side && otSide?.side) {
      parts.push(
        t(locale, 'veto.sides', {
          team: name(side.team),
          side: sideLabel(locale, side.side),
          otTeam: name(otSide.team),
          otSide: sideLabel(locale, otSide.side),
        }),
      );
    } else if (side?.side) {
      parts.push(
        t(locale, 'veto.sides.start', {
          team: name(side.team),
          side: sideLabel(locale, side.side),
        }),
      );
    } else if (step.action === 'decider' && view.state.status === 'done') {
      parts.push(t(locale, 'veto.sides.later'));
    }
    lines.push(parts.join(' — '));
  }
  return lines;
}

function flashView(locale: Locale, flash: VetoFlash): Html | string {
  if (!flash) return '';
  return 'done' in flash
    ? html`<p class="card flash">${t(locale, `web.veto.done.${flash.done}`)}</p>`
    : html`<p class="card flash error">${t(locale, ERROR_KEYS[flash.error])}</p>`;
}

/** The step under way against the clock (M-59): its end, or why it has none yet. */
function timerText(locale: Locale, view: VetoView, timeZone: string): string {
  const { timer } = view;
  if (timer === null) return '';
  if (timer.kind === 'running') {
    return t(locale, 'web.veto.deadline', { time: clock(locale, timer.deadline, timeZone) });
  }
  if (timer.kind === 'waiting') {
    return t(locale, 'web.veto.timer.waiting', { when: formatWhen(locale, timer.from, timeZone) });
  }
  return t(locale, 'web.veto.timer.noTime');
}

/**
 * The pool as cards with their pictures (proposal E's veto): banned maps greyed with who banned
 * them, picked maps with their game, who picked and the starting side. On the viewer's turn to ban
 * or pick, the open cards are the choices: one form, each card's button its map.
 */
export function vetoCards(
  locale: Locale,
  view: VetoView,
  pictures: Readonly<Record<string, string>>,
  act: { matchId: number; csrf: string } | null,
): Html {
  const name = (team: VetoTeam | null) => vetoTeamName(view, team);
  const { state } = view;
  const settled = view.steps.filter(
    (step) =>
      (step.action === 'ban' || step.action === 'pick' || step.action === 'decider') &&
      step.map !== null,
  );
  const choosing =
    act !== null && state.status === 'turn' && (state.action === 'ban' || state.action === 'pick')
      ? state
      : null;
  const card = (map: string) => {
    const at = settled.findIndex((step) => step.map === map);
    const step = settled[at];
    const picture = mapPicture(map, '', pictures);
    if (step === undefined) {
      const open = choosing?.choices.includes(map) === true;
      const label = choosing?.action === 'ban' ? 'web.veto.button.ban' : 'web.veto.button.pick';
      return html`<li class="vc is-open">
        ${picture}
        <div class="vc-f">
          <strong class="vc-n">${map}</strong>
          ${
            open
              ? html`<button
                  type="submit"
                  name="choice"
                  value="${map}"
                  class="${label === 'web.veto.button.ban' ? 'btn-ban' : 'btn-p'}"
                  aria-label="${map} : ${t(locale, label)}"
                >
                  ${t(locale, label)}
                </button>`
              : ''
          }
        </div>
      </li>`;
    }
    const n = html`<span class="vc-s">${String(at + 1)}</span>`;
    if (step.action === 'ban') {
      return html`<li class="vc is-ban">
        ${picture}
        <div class="vc-f">
          ${n}<span class="vc-n">${map}</span>
          <span class="vc-who"
            >${
              step.timedOut
                ? t(locale, 'web.veto.card.banTimedOut')
                : t(locale, 'web.veto.card.ban', { team: name(step.team) })
            }</span
          >
        </div>
      </li>`;
    }
    const game = step.game ?? 1;
    const side = view.steps.find((other) => other.action === 'side' && other.game === game);
    const who =
      step.action === 'decider'
        ? t(locale, 'web.veto.card.decider', { n: game })
        : t(locale, 'web.veto.card.pick', { n: game, team: name(step.team) });
    return html`<li class="vc is-pick">
      ${picture}
      <div class="vc-f">
        ${n}<strong class="vc-n">${map}</strong>
        <span class="vc-who"
          >${who}${
            side?.side
              ? html`<br />${t(locale, 'web.veto.card.side', {
                    team: name(side.team),
                    side: sideLabel(locale, side.side),
                  })}`
              : ''
          }</span
        >
      </div>
    </li>`;
  };
  const grid = html`<ul class="vcards">
    ${view.pool.map(card)}
  </ul>`;
  return html`<section class="panel">
    <div class="ph"><h2>${t(locale, 'web.veto.pool')}</h2></div>
    ${
      choosing && act
        ? html`<form method="post" action="/matches/${String(act.matchId)}/veto/choose">
            ${csrfField(act.csrf)}
            <input type="hidden" name="step" value="${String(choosing.step)}" />
            ${grid}
          </form>`
        : grid
    }
  </section>`;
}

/**
 * A veto that is over, as the stream's veto scene shows it (maintainer, 14 December 2026): one
 * slanted slice per map in the order the veto settled it, bans greyed, then the maps played with
 * who picked them and the side each starts on.
 */
export function vetoBand(
  locale: Locale,
  view: VetoView,
  pictures: Readonly<Record<string, string>>,
): Html {
  const tag = (side: 'a' | 'b' | null) => (side === null ? '' : view.match[side].tag);
  const settled = view.steps.filter(
    (step) =>
      (step.action === 'ban' || step.action === 'pick' || step.action === 'decider') &&
      step.map !== null,
  );
  return html`<section class="panel">
    <div class="ph"><h2>${t(locale, 'web.veto.pool')}</h2></div>
    <ol class="vband">
      ${settled.map((step) => {
        const map = step.map ?? '';
        const game = step.game ?? 1;
        const label =
          step.action === 'ban'
            ? t(locale, 'overlay.action.ban')
            : step.action === 'decider'
              ? t(locale, 'overlay.action.decider')
              : t(locale, 'overlay.action.map', { n: game });
        const by =
          step.action === 'decider' || step.matchSide === null
            ? ''
            : t(locale, 'overlay.action.by', { tag: tag(step.matchSide) });
        const side =
          step.action === 'ban'
            ? undefined
            : view.steps.find((other) => other.action === 'side' && other.game === game);
        return html`<li class="vb ${step.action}">
          ${mapPicture(map, '', pictures)}
          <span class="vb-l">${label}${by ? html`<br />${by}` : ''}</span>
          <span class="vb-b">
            <strong class="vb-n">${map}</strong>
            ${
              side?.side && side.matchSide
                ? html`<span class="vb-side"
                    >${t(locale, 'web.veto.card.side', {
                      team: tag(side.matchSide),
                      side: sideLabel(locale, side.side),
                    })}</span
                  >`
                : ''
            }
          </span>
        </li>`;
      })}
    </ol>
  </section>`;
}

/** The veto's roles and its course in words, as the Discord message gives them. */
export function vetoSequence(locale: Locale, view: VetoView): Html {
  return html`<section class="panel">
    <div class="ph"><h2>${t(locale, 'web.veto.sequence')}</h2></div>
    <div class="pad">${stepLines(locale, view).map((line) => html`<p>${line}</p>`)}</div>
  </section>`;
}

/**
 * For whom the viewer takes the step under way: their own team, or the team whose turn it is as
 * staff; null when it is not theirs to take.
 */
function viewersTurn(data: VetoSectionData, view: VetoView): 'team' | 'staff' | null {
  const { state } = view;
  if (state.status === 'done') return null;
  const turnSide = state.team === 'A' ? view.teamA : view.teamA === 'a' ? 'b' : 'a';
  if (data.sides.includes(turnSide)) return 'team';
  return data.staffActs ? 'staff' : null;
}

function turnView(locale: Locale, data: VetoSectionData, view: VetoView): Html | string {
  const { state } = view;
  if (state.status === 'done') return html`<p class="note ok">${t(locale, 'veto.done')}</p>`;
  const mine = viewersTurn(data, view);
  const onCards = state.action === 'ban' || state.action === 'pick';
  // A side, a coin toss's choice or who bans first: no map to show them on, so buttons.
  const choices =
    mine && !onCards
      ? html`<form
          class="veto-choices"
          method="post"
          action="/matches/${String(data.matchId)}/veto/choose"
        >
          ${csrfField(data.csrf)}
          <input type="hidden" name="step" value="${String(state.step)}" />
          ${state.choices.map(
            (choice) =>
              html`<button type="submit" name="choice" value="${choice}">
                ${vetoChoiceLabel(locale, view, choice)}
              </button>`,
          )}
        </form>`
      : '';
  return html`<div class="vturn">
    <div class="vt-who">
      <div>
        <strong
          >${t(locale, `web.veto.turn.${state.action}`, {
            team: vetoTeamName(view, state.team),
            map: state.map ?? '?',
          })}</strong
        >
        ${mine ? '' : html`<br /><span class="muted">${t(locale, 'web.veto.waiting')}</span>`}
        ${
          mine === 'staff'
            ? html`<br /><span class="muted"
                  >${t(locale, 'web.veto.asStaff', {
                    team: vetoTeamName(view, state.team),
                  })}</span
                >`
            : ''
        }
      </div>
    </div>
    <div class="vt-timer">${timerText(locale, view, data.timeZone)}</div>
    ${choices}
    <p class="muted">${t(locale, 'veto.timeoutRule')}</p>
  </div>`;
}

/**
 * Starting the veto, in two steps (M-59, two teams asked): the button asks first, with the match's
 * time, then the form starts it. Served by the page, so it works without JavaScript.
 */
function startView(locale: Locale, data: VetoSectionData): Html {
  const page = `/matches/${String(data.matchId)}/veto`;
  if (!data.confirmStart) {
    return html`<p>
      <a class="btn btn-p" href="${page}?confirm=start">${t(locale, 'web.veto.start')}</a>
    </p>`;
  }
  return html`<form class="card" method="post" action="${page}/start">
    ${csrfField(data.csrf)}
    <p><strong>${t(locale, 'web.veto.start.confirm')}</strong></p>
    <p>
      ${
        data.scheduledAt === null
          ? t(locale, 'web.veto.start.noTime')
          : t(locale, 'web.veto.start.when', {
              when: formatWhen(locale, data.scheduledAt, data.timeZone),
            })
      }
      ${t(locale, 'web.veto.start.final')}
    </p>
    <button type="submit">${t(locale, 'web.veto.start.yes')}</button>
    <a href="${page}">${t(locale, 'web.veto.start.cancel')}</a>
  </form>`;
}

/**
 * The part of the page that follows the veto: the whole of it, replaced each time it moves. While
 * the veto is under way or still to start, it asks again every few seconds.
 */
export function vetoSection(locale: Locale, data: VetoSectionData): Html {
  const { view } = data;
  const live =
    view?.state.status === 'done'
      ? ''
      : html` hx-get="/matches/${String(data.matchId)}/veto/live?step=${String(vetoMarker(view))}"
        hx-trigger="every ${String(VETO_POLL_SECONDS)}s" hx-swap="outerHTML"`;
  const body = view
    ? html`${turnView(locale, data, view)}
      ${
        view.state.status === 'done'
          ? vetoBand(locale, view, data.pictures)
          : vetoCards(locale, view, data.pictures, viewersTurn(data, view) ? data : null)
      }
      ${vetoSequence(locale, view)}`
    : html`<p class="muted">${t(locale, 'web.veto.notStarted')}</p>
        ${data.canStart ? startView(locale, data) : ''}`;
  return html`<section id="veto" ${live}>${flashView(locale, data.flash)} ${body}</section>`;
}

/**
 * Staff's reset, outside the section the page redraws while the veto moves, so a reason being
 * typed is not wiped. The match page's staff panel shows it too, so staff reset without looking
 * for the veto's page (M-59).
 */
export function vetoResetForm(locale: Locale, data: { matchId: number; csrf: string }): Html {
  return html`<form class="card" method="post" action="/matches/${String(data.matchId)}/veto/reset">
    ${csrfField(data.csrf)}
    <p class="muted">${t(locale, 'web.veto.reset.help')}</p>
    <label
      >${t(locale, 'web.veto.reset.reason')}
      <input type="text" name="reason" required maxlength="${String(VETO_RESET_REASON_MAX)}"
    /></label>
    <button type="submit" class="danger">${t(locale, 'web.veto.reset')}</button>
  </form>`;
}

/** The match's Veto tab for those who take part in it: the choices, and staff's reset. */
export function vetoTab(locale: Locale, data: VetoSectionData): Html {
  return html`${vetoSection(locale, data)} ${data.canReset ? vetoResetForm(locale, data) : ''}`;
}

/** The match page's link to the veto, for those who follow it. */
export function vetoLink(locale: Locale, matchId: number): Html {
  return html`<p>
    <a href="/matches/${String(matchId)}/veto">${t(locale, 'web.veto.title')}</a>
  </p>`;
}
