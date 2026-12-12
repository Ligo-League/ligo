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

/** One game: its map, its score, its bans, its rounds and its scoreboard. */
function gamePanel(
  locale: Locale,
  page: Data,
  game: Data['games'][number],
  board: Html | undefined,
): Html {
  const title = game.map
    ? t(locale, 'web.match.game', { n: game.n, map: game.map })
    : t(locale, 'web.match.gameNoMap', { n: game.n });
  return html`<section class="panel">
    <div class="ph">
      <h2>${title}</h2>
      ${
        game.score
          ? html`<div class="ph-x"><span class="sc">${game.score.a}–${game.score.b}</span></div>`
          : ''
      }
    </div>
    <div class="game-g">
      ${game.map ? html`<div class="game-map">${mapPicture(game.map, '', page.mapPictures)}</div>` : ''}
      <div class="game-info">${gameVeto(locale, page, game)}</div>
    </div>
    ${game.rounds.length > 0 ? roundStrip(locale, page, game.rounds) : ''}
    ${board ? html`<div class="pad">${board}</div>` : ''}
  </section>`;
}

/**
 * `/matches/:id`: the teams, the time or the result, and each game's map and bans. `panels` are
 * what the viewer's own team may do in the match, when they act for a side.
 */
export function matchPageView(
  locale: Locale,
  page: Data,
  panels: readonly (Html | string)[] = [],
  scoreboard: Scoreboard | null = null,
): Page {
  const { match, league } = page;
  const { timeZone } = league.competition;
  const title = t(locale, 'web.match.title', { a: match.a.name, b: match.b.name });
  const boards = new Map(
    (scoreboard?.games ?? []).map((entry) => [
      entry.n,
      gameScoreboard(locale, scoreboard?.columns ?? [], entry.sides),
    ]),
  );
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
  const firstMap = page.games.find((game) => game.map !== null)?.map ?? null;
  const header = html`<section class="hx">
    ${
      firstMap && result
        ? html`<div class="hx-banner">
            ${mapPicture(firstMap, 'banner', page.mapPictures)}<span class="hx-map"
              >${firstMap}</span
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
  const body = html`<h1 class="vh">${title}</h1>
    ${header} ${panels} ${page.veto.length > 0 ? vetoPanel(locale, page) : ''}
    ${
      page.games.length > 0
        ? page.games.map((game) => gamePanel(locale, page, game, boards.get(game.n)))
        : html`<p class="card muted">${t(locale, 'web.match.noGames')}</p>`
    }`;
  const crumbs: Crumb[] = [
    [page.bar.org.name, null],
    [league.competition.name, seasonPath],
    [league.season.name, seasonPath],
    [title, null],
  ];
  return {
    title,
    body,
    league: { ...page.bar, tab: cup ? 'cup' : 'calendar' },
    crumbs,
  };
}
