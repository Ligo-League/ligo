import { html, raw } from 'hono/html';
import { t, type Locale, type MessageKey } from '../../i18n/index.ts';
import { operatorKey } from '../../services/operator-icons.ts';
import { playerPath } from '../../services/paths.ts';
import type {
  OperatorCount,
  PlayerOperators,
  RoundEvent,
  RoundLine,
  RoundPlayer,
} from '../../services/rounds.ts';
import type { MatchPage } from '../../services/site.ts';
import type { Html } from '../layout.ts';

// A map's rounds (maintainer, 14 December 2026): the strip of who won each round, and under it
// the round chosen in it: how it ended, the kill feed, what else happened, who played what. The
// round's MVP joins it later.

type Data = Extract<MatchPage, { ok: true }>;
type Side = 'a' | 'b';

/** A cell of the strip: who won the round, and how, as the replay says. */
export interface StripCell {
  /** Null for a round counted without a winner Ligo knows. */
  winner: Side | null;
  /** The replay's win condition; null for a round staff awarded, or a file that does not say. */
  how: string | null;
}

const END_KEYS: Readonly<Record<string, MessageKey>> = {
  KilledOpponents: 'web.rounds.end.killed',
  Time: 'web.rounds.end.time',
  DefusedBomb: 'web.rounds.end.bomb',
  DisabledDefuser: 'web.rounds.end.disabled',
  SecuredArea: 'web.rounds.end.secured',
};

// How a round was won, drawn in the winner's cell (maintainer, 14 December 2026: an icon, not a
// dot). Inline, in the text's colour, so the stylesheet alone sizes them.
const ICONS: Readonly<Record<string, string>> = {
  // A sight: the other team eliminated.
  KilledOpponents:
    '<circle cx="8" cy="8" r="4.6" fill="none" stroke="currentColor" stroke-width="1.6"/><path d="M8 1v4M8 11v4M1 8h4M11 8h4" stroke="currentColor" stroke-width="1.6"/>',
  // A clock: the time ran out.
  Time: '<circle cx="8" cy="8" r="6" fill="none" stroke="currentColor" stroke-width="1.6"/><path d="M8 4.5V8l2.6 1.6" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/>',
  // A blast: the attackers' defuser went off.
  DefusedBomb:
    '<path d="M8 1l1.6 4.4 4.7-1.3-2.9 3.9 2.9 3.9-4.7-1.3L8 15l-1.6-4.4-4.7 1.3 2.9-3.9-2.9-3.9 4.7 1.3z" fill="currentColor"/>',
  // A shield: the defenders disabled it.
  DisabledDefuser:
    '<path d="M8 1.5l5.2 2v4.1c0 3.2-2.2 5.6-5.2 6.9-3-1.3-5.2-3.7-5.2-6.9V3.5z" fill="none" stroke="currentColor" stroke-width="1.5"/><path d="M5.5 8.1l1.8 1.8 3.3-3.5" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/>',
  // A flag: the area secured.
  SecuredArea:
    '<path d="M4 14.5V2" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/><path d="M4.8 2.5h8l-2 2.9 2 2.8h-8z" fill="currentColor"/>',
};
/** A round won without a replay saying how: staff awarded it, or the file is silent. */
const DOT = '<circle cx="8" cy="8" r="2.4" fill="currentColor"/>';

function roundIcon(how: string | null): Html {
  // The shapes are this file's constants, never a replay's text.
  const body = how === null ? DOT : (ICONS[how] ?? DOT);
  return html`<svg class="ri" viewBox="0 0 16 16" aria-hidden="true" focusable="false">
    ${raw(body)}
  </svg>`;
}

/** What a round's icon means, in words: for the cell's label and the key. */
function howLabel(locale: Locale, how: string | null): string | null {
  const key = how === null ? undefined : END_KEYS[how];
  return key ? t(locale, key) : null;
}

/**
 * A game's rounds as E's strip: a row per team, the winner's cell showing how the round was won.
 * With `href`, each winner's cell opens its round; `current` is the round shown under it.
 */
export function roundStrip(
  locale: Locale,
  page: Data,
  cells: readonly StripCell[],
  options: { href?: (n: number) => string; current?: number } = {},
): Html {
  const { a, b } = page.match;
  const cell = (side: Side, entry: StripCell, index: number) => {
    const n = index + 1;
    const won = entry.winner === side;
    const classes = `rs-c ${won ? `w ${side === 'a' ? 'def' : 'atk'}` : ''}${
      options.current === n ? ' is-cur' : ''
    }`;
    const how = howLabel(locale, entry.how);
    const label = t(locale, 'web.rounds.title', { n }) + (how ? ` : ${how}` : '');
    if (!won) return html`<span class="${classes}"></span>`;
    return options.href
      ? html`<a
          class="${classes}"
          href="${options.href(n)}"
          title="${label}"
          aria-label="${label}"
          ${options.current === n ? html`aria-current="true"` : ''}
          >${roundIcon(entry.how)}</a
        >`
      : html`<span class="${classes}" title="${label}">${roundIcon(entry.how)}</span>`;
  };
  return html`<div class="rs">
    <div class="rs-row">
      <span class="rs-l">${a.tag}</span>
      ${cells.map((entry, index) => cell('a', entry, index))}
    </div>
    <div class="rs-row">
      <span class="rs-l">${b.tag}</span>
      ${cells.map((entry, index) => cell('b', entry, index))}
    </div>
    <div class="rs-row nums">
      <span class="rs-l"></span>
      ${cells.map(
        (_, index) =>
          html`<span class="rs-n ${options.current === index + 1 ? 'is-cur' : ''}"
            >${index + 1}</span
          >`,
      )}
    </div>
    <p class="vh">
      ${t(locale, 'web.match.rounds', {
        list: cells
          .map((entry) => (entry.winner === null ? '?' : page.match[entry.winner].tag))
          .join(' · '),
      })}
    </p>
  </div>`;
}

/** The key to the icons the strips show, those only. */
export function roundKey(locale: Locale, hows: readonly (string | null)[]): Html | '' {
  const shown = Object.keys(END_KEYS).filter((how) => hows.includes(how));
  if (shown.length === 0) return '';
  return html`<p class="rs-key">
    ${shown.map((how) => html`<span>${roundIcon(how)}${howLabel(locale, how)}</span>`)}
  </p>`;
}

/** Seconds since the action phase began, as the game's clock reads them: 1:05. */
function clock(seconds: number): string {
  const whole = Math.max(0, Math.floor(seconds));
  return `${String(Math.floor(whole / 60))}:${String(whole % 60).padStart(2, '0')}`;
}

type ReplayRound = Extract<RoundLine, { kind: 'replay' }>;

/** A player's name in a feed, in their team's colour, as the strip's rows. */
function who(someone: RoundPlayer | undefined): Html {
  if (!someone) return html`<span class="kf-p">?</span>`;
  return html`<span class="kf-p t${someone.side}"
    >${someone.name}${someone.operator ? html` <span class="kf-op">${someone.operator}</span>` : ''}</span
  >`;
}

function killLine(locale: Locale, round: ReplayRound, event: RoundEvent): Html {
  const byIdx = (idx: number | null) =>
    idx === null ? undefined : round.players.find((p) => p.idx === idx);
  const time = html`<span class="kf-t"
    >${event.elapsedS === null ? '' : clock(event.elapsedS)}</span
  >`;
  const target = byIdx(event.target);
  if (event.kind === 'leave') {
    return html`<li class="kf-leave">
      ${time}<span class="kf-w"
        >${t(locale, 'web.rounds.leave', { name: target?.name ?? '?' })}</span
      >
    </li>`;
  }
  const actor = byIdx(event.actor);
  if (event.kind === 'death' || !actor) {
    return html`<li>
      ${time}<span class="kf-w"
        >${t(locale, 'web.rounds.died', { name: target?.name ?? '?' })}</span
      >
    </li>`;
  }
  const tags = [
    event.headshot ? t(locale, 'web.rounds.headshot') : '',
    event.trade ? t(locale, 'web.rounds.trade') : '',
    event.teamKill ? t(locale, 'web.rounds.teamKill') : '',
  ].filter((tag) => tag !== '');
  return html`<li class="${event.teamKill ? 'kf-tk' : ''}">
    ${time}<span class="kf-w"
      >${who(actor)}<span class="kf-x" aria-hidden="true">›</span
      ><span class="vh">${t(locale, 'web.rounds.eliminates')}</span> ${who(target)}</span
    >${tags.length > 0 ? html`<span class="kf-tags">${tags.map((tag) => html`<span class="kf-tag">${tag}</span>`)}</span>` : ''}
  </li>`;
}

/** What else the round tells: its opening, its clutch, the defuser, who left, how it ended. */
function actionLines(locale: Locale, page: Data, round: ReplayRound): string[] {
  const lines: string[] = [];
  const opener = round.players.find((p) => p.openingKill);
  const opened = round.players.find((p) => p.openingDeath);
  if (opener && opened) {
    lines.push(t(locale, 'web.rounds.opening', { killer: opener.name, victim: opened.name }));
  }
  if (round.planted) lines.push(t(locale, 'web.rounds.planted'));
  for (const p of round.players.filter((entry) => entry.clutchVs > 0)) {
    lines.push(
      t(locale, p.clutchWon ? 'web.rounds.clutchWon' : 'web.rounds.clutchLost', {
        name: p.name,
        n: p.clutchVs,
      }),
    );
  }
  for (const p of round.players.filter((entry) => entry.left)) {
    lines.push(t(locale, 'web.rounds.leave', { name: p.name }));
  }
  const end = round.winCondition === null ? undefined : END_KEYS[round.winCondition];
  if (round.winner !== null) {
    lines.push(
      t(locale, 'web.rounds.won', { team: page.match[round.winner].tag }) +
        (end ? ` (${t(locale, end).toLowerCase()})` : ''),
    );
  }
  return lines;
}

function sidePlayers(locale: Locale, page: Data, round: ReplayRound, side: Side): Html {
  const players = round.players.filter((p) => p.side === side);
  const role =
    round.attacker === null
      ? ''
      : t(locale, round.attacker === side ? 'web.rounds.attack' : 'web.rounds.defense');
  return html`<table class="stat-grid rd-team">
    <caption>
      ${page.match[side].name}${role ? html` <span class="muted">· ${role}</span>` : ''}
    </caption>
    <thead>
      <tr>
        <th scope="col">${t(locale, 'web.stats.player')}</th>
        <th scope="col">${t(locale, 'web.rounds.operator')}</th>
        <th scope="col">
          <abbr title="${t(locale, 'web.rounds.kdaLong')}">${t(locale, 'web.rounds.kda')}</abbr>
        </th>
      </tr>
    </thead>
    <tbody>
      ${players.map(
        (p) =>
          html`<tr class="${p.died || p.left ? 'is-dead' : ''}">
            <th scope="row">
              ${p.slug ? html`<a href="${playerPath(p.slug)}">${p.name}</a>` : p.name}
            </th>
            <td>
              ${
                p.operator
                  ? html`<span class="opc"
                      >${operatorChip(
                        page.operatorIcons,
                        p.operator,
                        round.attacker === null ? null : round.attacker === side ? 'atk' : 'def',
                      )}${p.operator}</span
                    >`
                  : '–'
              }
            </td>
            <td>${p.kills} / ${p.died ? 1 : 0} / ${p.assists}</td>
          </tr>`,
      )}
    </tbody>
  </table>`;
}

/** One round, as the strip opened it. */
function roundDetail(
  locale: Locale,
  page: Data,
  round: RoundLine,
  nav: { prev: string | null; next: string | null; total: number },
): Html {
  const winner = round.winner === null ? null : page.match[round.winner];
  const end =
    round.kind === 'replay' && round.winCondition !== null
      ? END_KEYS[round.winCondition]
      : undefined;
  const head = html`<div class="ph">
    <h2>${t(locale, 'web.rounds.title', { n: round.n })}</h2>
    <div class="ph-x rd-nav">
      ${nav.prev ? html`<a href="${nav.prev}" rel="prev">${t(locale, 'web.rounds.prev')}</a>` : ''}
      <span class="muted">${round.n} / ${nav.total}</span>
      ${nav.next ? html`<a href="${nav.next}" rel="next">${t(locale, 'web.rounds.next')}</a>` : ''}
    </div>
  </div>`;
  const summary = html`<p class="rd-sum">
    ${winner ? html`<strong>${t(locale, 'web.rounds.won', { team: winner.name })}</strong>` : ''}
    ${end ? html`<span class="kf-tag">${t(locale, end)}</span>` : ''}
    ${
      round.kind === 'replay' && round.attacker !== null
        ? html`<span class="muted"
            >${t(locale, 'web.rounds.attacking', { team: page.match[round.attacker].tag })}${
              round.site ? html` · ${t(locale, 'web.rounds.site', { site: round.site })}` : ''
            }</span
          >`
        : ''
    }
  </p>`;
  if (round.kind === 'awarded') {
    return html`<section class="panel rd" id="manche">
      ${head}
      <div class="pad">
        ${summary}
        <p class="muted">
          ${t(locale, 'web.rounds.awarded')}${
            round.reason ? html` ${t(locale, 'web.rounds.reason', { reason: round.reason })}` : ''
          }
        </p>
      </div>
    </section>`;
  }
  const actions = actionLines(locale, page, round);
  return html`<section class="panel rd" id="manche">
    ${head}
    <div class="pad">
      ${summary}
      <div class="grid2 rd-g">
        <div>
          <h3 class="rd-h">${t(locale, 'web.rounds.killFeed')}</h3>
          ${
            round.events.length > 0
              ? html`<ol class="kf">
                  ${round.events.map((event) => killLine(locale, round, event))}
                </ol>`
              : html`<p class="muted">${t(locale, 'web.rounds.noKills')}</p>`
          }
        </div>
        <div>
          <h3 class="rd-h">${t(locale, 'web.rounds.actions')}</h3>
          <ul class="rd-acts">
            ${actions.map((line) => html`<li>${line}</li>`)}
          </ul>
        </div>
      </div>
      <div class="grid2 rd-g">
        ${sidePlayers(locale, page, round, 'a')} ${sidePlayers(locale, page, round, 'b')}
      </div>
    </div>
  </section>`;
}

/**
 * The Manches tab of a map: the strip, each column a link, for the map's panel; and the round it
 * opened, a panel of its own under it.
 */
export function roundsTab(
  locale: Locale,
  page: Data,
  rounds: readonly RoundLine[],
  current: number,
  href: (n: number) => string,
): { strip: Html; detail: Html | '' } {
  const cells = rounds.map((round): StripCell => ({
    winner: round.winner,
    how: round.kind === 'replay' ? round.winCondition : null,
  }));
  const shown = rounds.find((round) => round.n === current);
  const total = rounds.length;
  return {
    strip: html`${roundStrip(locale, page, cells, { href, current })}
    ${roundKey(
      locale,
      cells.map((entry) => entry.how),
    )}`,
    detail: shown
      ? roundDetail(locale, page, shown, {
          prev: current > 1 ? href(current - 1) : null,
          next: current < total ? href(current + 1) : null,
          total,
        })
      : '',
  };
}

/**
 * An operator's mark: their icon, which the Ligo admin uploads, or else proposal E's chip, their
 * initials on their side's colour. Decorative: the name beside it says who.
 */
function operatorChip(
  icons: Readonly<Record<string, string>>,
  name: string,
  role: 'atk' | 'def' | null,
): Html {
  const icon = icons[operatorKey(name)];
  if (icon) {
    return html`<img
      class="op op-s op-img"
      src="${icon}"
      alt=""
      width="20"
      height="20"
      loading="lazy"
    />`;
  }
  const initials = name
    .normalize('NFD')
    .replace(/[^A-Za-z]/g, '')
    .slice(0, 2)
    .toUpperCase();
  return html`<span class="op op-s ${role === null ? '' : `op-${role}`}" aria-hidden="true"
    >${initials}</span
  >`;
}

/** An operator with the rounds a player played them, in the summary's panel. */
function operatorCount(
  locale: Locale,
  icons: Readonly<Record<string, string>>,
  entry: OperatorCount,
  role: 'atk' | 'def',
): Html {
  return html`<span
    class="opc"
    title="${t(locale, 'web.rounds.operators.rounds', { n: entry.rounds })}"
    >${operatorChip(icons, entry.operator, role)}${entry.operator}
    <span class="op-n">${entry.rounds}</span></span
  >`;
}

/**
 * Each player's two most played operators of the match, on attack and on defence (maintainer,
 * 14 December 2026): a table per team, under the summary's maps.
 */
export function operatorsPanel(
  locale: Locale,
  page: Data,
  operators: Readonly<Record<Side, readonly PlayerOperators[]>>,
): Html | '' {
  if (operators.a.length === 0 && operators.b.length === 0) return '';
  const list = (entries: readonly OperatorCount[], role: 'atk' | 'def') =>
    entries.length === 0
      ? html`<span class="muted">–</span>`
      : entries.map((entry) => operatorCount(locale, page.operatorIcons, entry, role));
  const table = (side: Side) =>
    html`<table class="stat-grid rd-team ops">
      <caption>
        ${page.match[side].name}
      </caption>
      <thead>
        <tr>
          <th scope="col">${t(locale, 'web.stats.player')}</th>
          <th scope="col">${t(locale, 'web.rounds.operators.attack')}</th>
          <th scope="col">${t(locale, 'web.rounds.operators.defense')}</th>
        </tr>
      </thead>
      <tbody>
        ${operators[side].map(
          (p) =>
            html`<tr>
              <th scope="row">
                ${p.slug ? html`<a href="${playerPath(p.slug)}">${p.name}</a>` : p.name}
              </th>
              <td>${list(p.attack, 'atk')}</td>
              <td>${list(p.defense, 'def')}</td>
            </tr>`,
        )}
      </tbody>
    </table>`;
  return html`<section class="panel">
    <div class="ph"><h2>${t(locale, 'web.rounds.operators.title')}</h2></div>
    <div class="pad grid2 rd-g">${table('a')} ${table('b')}</div>
  </section>`;
}
