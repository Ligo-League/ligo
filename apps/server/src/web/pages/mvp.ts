import { html } from 'hono/html';
import { t, type Locale, type MessageKey } from '../../i18n/index.ts';
import type {
  MatchMvp,
  MvpBoard,
  MvpPlayerRow,
  MvpReason,
  MvpShown,
} from '../../services/match-mvp.ts';
import { csrfField, type Html } from '../layout.ts';

// The casters' leaderboard (maintainer, 17 December 2026): a tab per map and one for the match,
// best score first, with why each player stands out, so a caster knows who to show and what to say.
// One click puts a player on the MVP scene, another brings the MVP back. Private: it is on the
// broadcast and rehearsal pages only.

export type MvpTab = number | 'match';

export interface MvpCardData {
  /** The page it is on (`/matches/3/broadcast`), and where its clicks are posted. */
  page: string;
  action: string;
  csrf: string;
  names: { a: string; b: string };
  tags: { a: string; b: string };
  mvp: MatchMvp;
  tab: MvpTab | null;
  /** Who each scene shows now. */
  shown: { map: MvpShown | null; match: MvpShown | null };
  /** The map's rounds as the casters typed its score, by game; null where they did not. */
  typed: (number | null)[];
  /** Whether a click changes a scene: the match is on air, or it is a rehearsal. */
  canShow: boolean;
  mapName: (map: string | null) => string;
}

const REASONS = {
  kills: 'mvp.reason.kills',
  kd: 'mvp.reason.kd',
  opening: 'mvp.reason.opening',
  clutch: 'mvp.reason.clutch',
  kost: 'mvp.reason.kost',
  hs: 'mvp.reason.hs',
} as const satisfies Record<MvpReason, MessageKey>;

export const mvpReason = (locale: Locale, reason: MvpReason): string => t(locale, REASONS[reason]);

const number = (locale: Locale, value: number, digits: number) =>
  new Intl.NumberFormat(locale, { maximumFractionDigits: digits }).format(value);
export const mvpScoreText = (locale: Locale, score: number) => number(locale, score, 2);
export const mvpRatio = (locale: Locale, value: number | null) =>
  value === null ? '–' : number(locale, value, 2);
export const mvpPercent = (value: number | null) =>
  value === null ? '–' : `${String(Math.round(value * 100))} %`;
const total = (row: MvpPlayerRow, metric: string) => row.totals[metric] ?? 0;

/** The tab asked for in the page's address, if there is one. */
export function mvpTabOf(value: string | undefined): MvpTab | null {
  if (value === 'match') return 'match';
  return value !== undefined && /^[1-5]$/.test(value) ? Number(value) : null;
}

function table(locale: Locale, data: MvpCardData, board: MvpBoard, tab: MvpTab): Html {
  const scope = tab === 'match' ? 'match' : 'map';
  const live = data.shown[scope];
  const onScreen = (key: string) =>
    live?.row.key === key && (tab === 'match' || live.game?.n === tab);
  const rows = board.players.map((row, index) => {
    const title =
      row.key === board.mvp
        ? t(locale, 'mvp.mvp')
        : row.key === board.svp
          ? t(locale, 'mvp.svp')
          : null;
    const best = (reason: MvpReason, text: string) =>
      row.best.includes(reason) ? html`<strong>${text}</strong>` : text;
    return html`<tr class="${onScreen(row.key) ? 'is-shown' : ''}">
      <td>${String(index + 1)}</td>
      <th scope="row">
        ${row.name} <span class="muted">${data.tags[row.side]}</span>
        <span class="mvp-why">
          ${title ? html`<span class="mvp-title">${title}</span>` : ''}
          ${row.best.map((reason) => html`<span>${mvpReason(locale, reason)}</span>`)}
        </span>
      </th>
      <td class="mvp-score">${mvpScoreText(locale, row.score)}</td>
      <td>
        ${best('kills', String(total(row, 'kills')))} / ${String(total(row, 'deaths'))} /
        ${String(total(row, 'assists'))}
      </td>
      <td>${best('kd', mvpRatio(locale, row.kd))}</td>
      <td>${best('kost', mvpPercent(row.kost))}</td>
      <td>${best('hs', mvpPercent(row.hs))}</td>
      <td>
        ${best('opening', String(total(row, 'opening_kills')))} –
        ${String(total(row, 'opening_deaths'))}
      </td>
      <td>
        ${best('clutch', String(total(row, 'clutch_wins')))} /
        ${String(total(row, 'clutch_attempts'))}
      </td>
      <td>${[row.attack, row.defense].filter((operator) => operator !== null).join(' · ')}</td>
      <td>
        ${
          onScreen(row.key)
            ? html`<span class="mvp-live"
                ><span class="broadcast-dot" aria-hidden="true"></span> ${t(
                  locale,
                  'web.mvp.shown',
                )}</span
              >`
            : data.canShow
              ? html`<button type="submit" name="player" value="${row.key}" class="btn btn-s">
                  ${t(locale, 'web.mvp.show')}<span class="vh"> ${row.name}</span>
                </button>`
              : ''
        }
      </td>
    </tr>`;
  });
  return html`<div class="table-scroll">
    <table class="mvp-table">
      <thead>
        <tr>
          <th scope="col">#</th>
          <th scope="col">${t(locale, 'web.mvp.player')}</th>
          <th scope="col">${t(locale, 'mvp.score')}</th>
          <th scope="col">K / D / A</th>
          <th scope="col">K/D</th>
          <th scope="col">KOST</th>
          <th scope="col">HS</th>
          <th scope="col">${t(locale, 'web.mvp.opening')}</th>
          <th scope="col">${t(locale, 'web.mvp.clutch')}</th>
          <th scope="col">${t(locale, 'web.mvp.operators')}</th>
          <td></td>
        </tr>
      </thead>
      <tbody>
        ${rows}
      </tbody>
    </table>
  </div>`;
}

export function mvpCard(locale: Locale, data: MvpCardData): Html {
  const { mvp } = data;
  const latest = mvp.games.at(-1)?.n ?? null;
  const game = mvp.games.find((entry) => entry.n === data.tab) ?? null;
  const tab: MvpTab | null = data.tab === 'match' ? 'match' : (game?.n ?? latest);
  const address = (to: MvpTab) => `${data.page}?mvp=${String(to)}`;
  const swap = html`hx-target="#broadcast-mvp" hx-select="#broadcast-mvp" hx-swap="outerHTML"`;
  const link = (to: MvpTab, text: string) =>
    html`<a
      href="${address(to)}#broadcast-mvp"
      hx-get="${address(to)}"
      ${swap}
      ${to === tab ? html`aria-current="true"` : ''}
      >${text}</a
    >`;
  const board = tab === 'match' ? mvp.match : (mvp.games.find((entry) => entry.n === tab) ?? null);
  const note = (() => {
    if (tab === 'match' && mvp.match) {
      const { counted, played, decided } = mvp.match;
      return [
        counted < played ? t(locale, 'web.mvp.missingMaps', { counted, played }) : null,
        decided ? null : t(locale, 'web.mvp.provisional'),
      ];
    }
    const shown = mvp.games.find((entry) => entry.n === tab);
    const typed = typeof tab === 'number' ? (data.typed[tab - 1] ?? null) : null;
    return [
      shown && typed !== null && typed !== shown.rounds
        ? t(locale, 'web.mvp.missingRounds', { rounds: shown.rounds, typed })
        : null,
    ];
  })().filter((text) => text !== null);
  const scope = tab === 'match' ? 'match' : 'map';
  const atDefault = data.shown[scope]?.chosen === false;
  return html`<section
    class="card broadcast-mvp"
    id="broadcast-mvp"
    hx-get="${tab === null ? data.page : address(tab)}"
    hx-trigger="every 5s"
    ${swap}
  >
    <h3>${t(locale, 'web.mvp.title')}</h3>
    ${
      tab === null || !board
        ? html`<p class="muted broadcast-hint">${t(locale, 'web.mvp.empty')}</p>`
        : html`<nav class="mvp-tabs" aria-label="${t(locale, 'web.mvp.title')}">
              ${mvp.games.map((entry) =>
                link(
                  entry.n,
                  `${t(locale, 'overlay.action.map', { n: entry.n })} · ${data.mapName(entry.map)}`,
                ),
              )}
              ${link('match', t(locale, 'web.mvp.match'))}
            </nav>
            ${note.map((text) => html`<p class="flash">${text}</p>`)}
            <form method="post" action="${data.action}" hx-post="${data.action}" ${swap}>
              ${csrfField(data.csrf)}
              <input type="hidden" name="scope" value="${scope}" />
              <input type="hidden" name="game" value="${tab === 'match' ? '' : String(tab)}" />
              ${table(locale, data, board, tab)}
              ${
                data.canShow && !atDefault
                  ? html`<button type="submit" name="reset" value="yes">
                      ${t(locale, 'web.mvp.reset')}
                    </button>`
                  : ''
              }
            </form>
            <p class="muted broadcast-hint">
              ${t(locale, data.canShow ? 'web.mvp.hint' : 'web.mvp.offAir')}
            </p>`
    }
  </section>`;
}

/** What a click on the leaderboard asks for. */
export function mvpChoiceOfForm(form: Record<string, unknown>) {
  const text = (name: string) => (typeof form[name] === 'string' ? form[name] : '');
  const game = mvpTabOf(text('game'));
  return {
    scope: text('scope') === 'match' ? ('match' as const) : ('map' as const),
    game: typeof game === 'number' ? game : null,
    player: text('reset') === 'yes' ? null : text('player'),
  };
}

/** The tab a click was made on, for the page to come back to. */
export const mvpTabQuery = (form: Record<string, unknown>): string => {
  const choice = mvpChoiceOfForm(form);
  return choice.scope === 'match' ? '?mvp=match' : choice.game ? `?mvp=${String(choice.game)}` : '';
};
