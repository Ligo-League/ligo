import { html } from 'hono/html';
import { t, type Locale } from '../../i18n/index.ts';
import { playerPath } from '../../services/paths.ts';
import type { Scoreboard } from '../../services/scoreboard.ts';
import type { MatchPage } from '../../services/site.ts';
import { formatWhen, matchOutcome, type Crumb, type Html, type Page } from '../layout.ts';
import { badge, mapPicture } from '../parts.ts';

type Data = Extract<MatchPage, { ok: true }>;
type Column = Scoreboard['columns'][number];

/** A stat as the scoreboard and the player page show it. */
export function figure(
  locale: Locale,
  column: Pick<Column, 'format'>,
  value: number | null | undefined,
): string {
  if (value === null || value === undefined) return '–';
  const number = (options: Intl.NumberFormatOptions) =>
    new Intl.NumberFormat(locale === 'fr' ? 'fr-FR' : 'en-GB', options).format(value);
  switch (column.format) {
    case 'count':
      return number({ maximumFractionDigits: 0 });
    case 'ratio':
      return number({ minimumFractionDigits: 2, maximumFractionDigits: 2 });
    case 'percent':
      return number({ style: 'percent', maximumFractionDigits: 0 });
    case 'signed':
      return number({ maximumFractionDigits: 0, signDisplay: 'exceptZero' });
  }
}

/** One game's figures, a table per side (M-39), every player's: they are part of the result. */
function gameScoreboard(
  locale: Locale,
  columns: readonly Column[],
  sides: Scoreboard['games'][number]['sides'],
): Html {
  return html`${sides.map(
    (entry) =>
      html`<table class="stat-grid scoreboard">
        <caption>
          ${entry.team}
        </caption>
        <thead>
          <tr>
            <th scope="col">${t(locale, 'web.stats.player')}</th>
            ${columns.map((column) => html`<th scope="col">${column.label[locale]}</th>`)}
          </tr>
        </thead>
        <tbody>
          ${
            entry.rows.length === 0
              ? html`<tr>
                  <td colspan="${String(columns.length + 1)}" class="muted">
                    ${t(locale, 'web.match.noStats')}
                  </td>
                </tr>`
              : entry.rows.map(
                  (row) =>
                    html`<tr>
                      <th scope="row"><a href="${playerPath(row.slug)}">${row.name}</a></th>
                      ${columns.map(
                        (column) =>
                          html`<td>${figure(locale, column, row.values[column.key])}</td>`,
                      )}
                    </tr>`,
                )
          }
        </tbody>
      </table>`,
  )}
  ${
    columns.some((column) => column.key === 'kost')
      ? html`<p class="muted">${t(locale, 'web.scoreboard.kostNote')}</p>`
      : ''
  }`;
}

/** A game's rounds as E's strip: one cell per round, the winner's tag, a break at half-time. */
function roundStrip(locale: Locale, page: Data, rounds: readonly ('a' | 'b')[]): Html {
  const { a, b } = page.match;
  return html`<div class="rs">
    <div class="rs-row">
      <span class="rs-l">${a.tag}</span>
      ${rounds.map(
        (side) =>
          html`<span class="rs-c ${side === 'a' ? 'w def' : ''}">${side === 'a' ? '●' : ''}</span>`,
      )}
    </div>
    <div class="rs-row">
      <span class="rs-l">${b.tag}</span>
      ${rounds.map(
        (side) =>
          html`<span class="rs-c ${side === 'b' ? 'w atk' : ''}">${side === 'b' ? '●' : ''}</span>`,
      )}
    </div>
    <div class="rs-row nums">
      <span class="rs-l"></span>
      ${rounds.map((_, index) => html`<span class="rs-n">${index + 1}</span>`)}
    </div>
    <p class="vh">
      ${t(locale, 'web.match.rounds', {
        list: rounds.map((side) => page.match[side].tag).join(' · '),
      })}
    </p>
  </div>`;
}

type VetoLine = Data['veto'][number];

/** How a played map came to be: its game and who picked it, or the decider. */
function pickLabel(locale: Locale, page: Data, line: VetoLine): string {
  if (page.bestOf === 1) return t(locale, 'web.frame.played');
  const n = line.game ?? 0;
  return line.action === 'pick'
    ? t(locale, 'web.match.veto.pick', { n, team: line.team ?? '' })
    : t(locale, 'web.match.veto.decider', { n });
}

function vetoItem(locale: Locale, page: Data, line: VetoLine): Html {
  return line.action === 'ban'
    ? html`<li class="ban">
        ${mapPicture(line.map, 'thumb', page.mapPictures)}<span class="vm-map">${line.map}</span
        ><span class="vm-who">${line.team ?? ''}</span>
      </li>`
    : html`<li class="pick">
        ${mapPicture(line.map, 'thumb', page.mapPictures)}<strong>${line.map}</strong
        ><span class="vm-who">${pickLabel(locale, page, line)}</span>
      </li>`;
}

/**
 * The veto once, in its own order (M-59): for a BO3, four bans, a pick each, two bans and the
 * decider, as BLAST's rulebook lays it out (2025, 5.1.3.2), rather than every ban by every map.
 */
function vetoPanel(locale: Locale, page: Data): Html {
  return html`<section class="panel">
    <div class="ph"><h2>${t(locale, 'web.match.veto')}</h2></div>
    <ol class="vmini vflow">
      ${page.veto.map((line) => vetoItem(locale, page, line))}
    </ol>
  </section>`;
}

/** A game's bans: its own map's line of the veto, or, without one on Ligo, the bans it stored. */
function gameVeto(locale: Locale, page: Data, game: Data['games'][number]): Html | string {
  if (page.veto.length > 0) {
    const line = page.veto.find((entry) => entry.action !== 'ban' && entry.game === game.n);
    return line
      ? html`<ul class="vmini">
          ${vetoItem(locale, page, line)}
        </ul>`
      : '';
  }
  if (game.bans.length === 0) return '';
  return html`<ul class="vmini">
    ${game.bans.map(
      (ban) =>
        html`<li class="ban">
          ${mapPicture(ban.map, 'thumb', page.mapPictures)}<span class="vm-map">${ban.map}</span
          ><span class="vm-who">${ban.team}</span>
        </li>`,
    )}
    ${
      game.map
        ? html`<li class="pick">
            ${mapPicture(game.map, 'thumb', page.mapPictures)}<strong>${game.map}</strong
            ><span class="vm-who">${t(locale, 'web.frame.played')}</span>
          </li>`
        : ''
    }
  </ul>`;
}

/** Which tab of a match is shown (maintainer, 14 December 2026: tabs of tabs, one concern each). */
export type MatchTab =
  | { kind: 'summary' }
  | { kind: 'map'; n: number; view: 'scoreboard' | 'rounds' }
  | { kind: 'veto' }
  | { kind: 'staff' };

export const matchPath = (id: number) => `/matches/${String(id)}`;
const mapPath = (id: number, n: number, view: 'scoreboard' | 'rounds') =>
  `${matchPath(id)}/map/${String(n)}${view === 'rounds' ? '/rounds' : ''}`;

function tabLink(href: string, label: Html | string, current: boolean): Html {
  return html`<li>
    <a href="${href}" ${current ? html`aria-current="page"` : ''}>${label}</a>
  </li>`;
}

/**
 * The match's tabs: Résumé, then its maps, then the veto and, for staff, the staff's own tab. A
 * best of 1 has one map: its two views sit in the first row. A series gives each map a tab, and
 * the map's views a second row under it.
 */
function matchTabs(locale: Locale, page: Data, tab: MatchTab, staff: boolean): Html {
  const id = page.match.id;
  const games = page.games.filter((game) => game.map !== null || game.score !== null);
  const onMap = (n: number) => tab.kind === 'map' && tab.n === n;
  const single = page.bestOf === 1;
  const mapTabs = single
    ? games.flatMap((game) => [
        tabLink(
          mapPath(id, game.n, 'scoreboard'),
          t(locale, 'web.match.tab.scoreboard'),
          onMap(game.n) && tab.kind === 'map' && tab.view === 'scoreboard',
        ),
        tabLink(
          mapPath(id, game.n, 'rounds'),
          t(locale, 'web.match.tab.rounds'),
          onMap(game.n) && tab.kind === 'map' && tab.view === 'rounds',
        ),
      ])
    : games.map((game) =>
        tabLink(
          mapPath(id, game.n, 'scoreboard'),
          html`${t(locale, 'web.match.tab.map', { n: game.n })}${
            game.map ? html`<span class="mt-map">${game.map}</span>` : ''
          }${game.score ? html`<span class="cnt">${game.score.a}–${game.score.b}</span>` : ''}`,
          onMap(game.n),
        ),
      );
  const first = html`<nav class="tabs boxed mt" aria-label="${t(locale, 'web.match.tabs')}">
    <ul>
      ${tabLink(matchPath(id), t(locale, 'web.match.tab.summary'), tab.kind === 'summary')}
      ${mapTabs}
      ${tabLink(`${matchPath(id)}/veto`, t(locale, 'web.match.tab.veto'), tab.kind === 'veto')}
      ${staff ? tabLink(`${matchPath(id)}/staff`, t(locale, 'web.match.tab.staff'), tab.kind === 'staff') : ''}
    </ul>
  </nav>`;
  if (single || tab.kind !== 'map') return first;
  return html`${first}
    <nav class="tabs mt sub" aria-label="${t(locale, 'web.match.mapTabs', { n: tab.n })}">
      <ul>
        ${tabLink(mapPath(id, tab.n, 'scoreboard'), t(locale, 'web.match.tab.scoreboard'), tab.view === 'scoreboard')}
        ${tabLink(mapPath(id, tab.n, 'rounds'), t(locale, 'web.match.tab.rounds'), tab.view === 'rounds')}
      </ul>
    </nav>`;
}

function gameTitle(locale: Locale, game: Data['games'][number]): string {
  return game.map
    ? t(locale, 'web.match.game', { n: game.n, map: game.map })
    : t(locale, 'web.match.gameNoMap', { n: game.n });
}

/** A map on the summary: its picture, its score, how it was chosen, a link to each view. */
function gameSummary(locale: Locale, page: Data, game: Data['games'][number]): Html {
  const id = page.match.id;
  return html`<section class="panel">
    <div class="ph">
      <h2><a href="${mapPath(id, game.n, 'scoreboard')}">${gameTitle(locale, game)}</a></h2>
      ${
        game.score
          ? html`<div class="ph-x"><span class="sc">${game.score.a}–${game.score.b}</span></div>`
          : ''
      }
    </div>
    <div class="game-g">
      ${game.map ? html`<div class="game-map">${mapPicture(game.map, '', page.mapPictures)}</div>` : ''}
      <div class="game-info">
        ${gameVeto(locale, page, game)}
        <p class="game-links">
          <a href="${mapPath(id, game.n, 'scoreboard')}"
            >${t(locale, 'web.match.tab.scoreboard')}</a
          >
          · <a href="${mapPath(id, game.n, 'rounds')}">${t(locale, 'web.match.tab.rounds')}</a>
        </p>
      </div>
    </div>
    ${game.rounds.length > 0 ? roundStrip(locale, page, game.rounds) : ''}
  </section>`;
}

/** A map's own tab: its scoreboard, or its rounds. */
function gameView(
  locale: Locale,
  page: Data,
  game: Data['games'][number],
  view: 'scoreboard' | 'rounds',
  board: Html | undefined,
): Html {
  const body =
    view === 'rounds'
      ? game.rounds.length > 0
        ? roundStrip(locale, page, game.rounds)
        : html`<p class="pad muted">${t(locale, 'web.match.noRounds')}</p>`
      : (board ?? html`<p class="pad muted">${t(locale, 'web.match.noStats')}</p>`);
  return html`<section class="panel">
    <div class="ph">
      <h2>${gameTitle(locale, game)}</h2>
      ${
        game.score
          ? html`<div class="ph-x"><span class="sc">${game.score.a}–${game.score.b}</span></div>`
          : ''
      }
    </div>
    ${view === 'rounds' ? body : html`<div class="pad">${body}</div>`}
  </section>`;
}

/** The veto as it went, for anyone: the match's Veto tab when the viewer takes no part in it. */
export function vetoSummary(locale: Locale, page: Data): Html {
  if (page.veto.length > 0) return vetoPanel(locale, page);
  const withBans = page.games.filter((game) => game.bans.length > 0 || game.map !== null);
  return withBans.length > 0
    ? html`${withBans.map(
        (game) =>
          html`<section class="panel">
            <div class="ph"><h2>${gameTitle(locale, game)}</h2></div>
            <div class="pad">${gameVeto(locale, page, game)}</div>
          </section>`,
      )}`
    : html`<p class="card muted">${t(locale, 'web.match.noVeto')}</p>`;
}

/**
 * The frame every tab of a match shares: the teams, the time or the result, then the tabs. The
 * content is the tab's; `staff` shows the staff's tab to those who hold it.
 */
export function matchFrame(
  locale: Locale,
  page: Data,
  tab: MatchTab,
  content: Html | string,
  options: { staff: boolean },
): Page {
  const { match, league } = page;
  const { timeZone } = league.competition;
  const title = t(locale, 'web.match.title', { a: match.a.name, b: match.b.name });
  const when = match.scheduledAt === null ? null : formatWhen(locale, match.scheduledAt, timeZone);
  // A match with neither division nor week is the season's cup's: it links to the bracket.
  const cup = match.division === null && match.week === null;
  const seasonPath = `${league.competition.path}/${league.season.slug}`;
  const context = cup
    ? html`<a href="${seasonPath}/bracket"
        >${t(locale, 'web.match.cupContext', {
          competition: league.competition.name,
          season: league.season.name,
        })}</a
      >`
    : html`<a href="${seasonPath}/calendar"
        >${t(locale, 'web.match.context', {
          competition: league.competition.name,
          season: league.season.name,
          division: match.division ?? '',
          week: match.week ?? '',
        })}</a
      >`;
  const result = match.result;
  const winner =
    result?.kind === 'score'
      ? result.a > result.b
        ? 'a'
        : result.b > result.a
          ? 'b'
          : null
      : result?.kind === 'forfeit' && result.by !== 'both'
        ? result.by === 'a'
          ? 'b'
          : 'a'
        : null;
  const side = (key: 'a' | 'b') => {
    const team = match[key];
    const inner = html`${badge(team, 48)}
      <span class="hx-txt"
        ><span class="hx-n">${team.name}</span><span class="hx-m">${team.tag}</span></span
      >`;
    return team.slug
      ? html`<a class="hx-team ${key}" href="/teams/${team.slug}">${inner}</a>`
      : html`<span class="hx-team ${key}">${inner}</span>`;
  };
  const middle =
    result?.kind === 'score'
      ? html`<div class="hx-score">
          <span class="${winner === 'a' ? 'w' : ''}">${result.a}</span><span class="sep">:</span
          ><span class="${winner === 'b' ? 'w' : ''}">${result.b}</span>
        </div>`
      : result?.kind === 'forfeit'
        ? html`<div class="hx-score forfeit">${matchOutcome(locale, match, timeZone)}</div>`
        : html`<div class="hx-score time">${when ?? t(locale, 'web.match.noTime')}</div>`;
  const shownMap =
    (tab.kind === 'map' ? page.games.find((game) => game.n === tab.n)?.map : null) ??
    page.games.find((game) => game.map !== null)?.map ??
    null;
  const header = html`<section class="hx">
    ${
      shownMap && result
        ? html`<div class="hx-banner">
            ${mapPicture(shownMap, 'banner', page.mapPictures)}<span class="hx-map"
              >${shownMap}</span
            >
          </div>`
        : ''
    }
    <div class="hx-ctx">${context}</div>
    <div class="hx-body">
      ${side('a')}
      <div class="hx-mid">
        ${middle}
        <span class="pill pill-${result ? 'done' : match.status === 'disputed' ? 'danger' : 'info'}"
          >${t(locale, `web.match.status.${match.status}`)}</span
        >
      </div>
      ${side('b')}
    </div>
    <div class="hx-line">
      <span>${t(locale, 'web.frame.bestOf', { n: page.bestOf })}</span>
      ${result && when ? html`<span>${when}</span>` : ''}
      ${page.host ? html`<span>${t(locale, 'web.match.host', { team: page.host })}</span>` : ''}
    </div>
  </section>`;
  const crumbs: Crumb[] = [
    [page.bar.org.name, null],
    [league.competition.name, seasonPath],
    [league.season.name, seasonPath],
    [title, null],
  ];
  return {
    title,
    body: html`<h1 class="vh">${title}</h1>
      ${header} ${matchTabs(locale, page, tab, options.staff)}
      <div class="mt-body">${content}</div>`,
    league: { ...page.bar, tab: cup ? 'cup' : 'calendar' },
    crumbs,
  };
}

/**
 * `/matches/:id` and its maps' tabs. On the summary, `panels` come first: what the viewer's own
 * team may do in the match now (maintainer, 14 December 2026), then each map's result.
 */
export function matchPageView(
  locale: Locale,
  page: Data,
  options: {
    tab: Exclude<MatchTab, { kind: 'veto' } | { kind: 'staff' }>;
    panels?: readonly (Html | string)[];
    scoreboard?: Scoreboard | null;
    staff?: boolean;
  },
): Page | null {
  const { tab } = options;
  const staff = options.staff ?? false;
  if (tab.kind === 'map') {
    const game = page.games.find((entry) => entry.n === tab.n);
    if (!game) return null;
    const sides = options.scoreboard?.games.find((entry) => entry.n === tab.n)?.sides;
    const board = sides
      ? gameScoreboard(locale, options.scoreboard?.columns ?? [], sides)
      : undefined;
    return matchFrame(locale, page, tab, gameView(locale, page, game, tab.view, board), { staff });
  }
  const games = page.games.filter((game) => game.map !== null || game.score !== null);
  const content = html`${options.panels ?? []}
  ${
    games.length > 0
      ? games.map((game) => gameSummary(locale, page, game))
      : html`<p class="card muted">${t(locale, 'web.match.noGames')}</p>`
  }`;
  return matchFrame(locale, page, tab, content, { staff });
}
