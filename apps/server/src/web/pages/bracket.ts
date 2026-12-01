import { html } from 'hono/html';
import { t, type Locale } from '../../i18n/index.ts';
import type {
  BracketMatchView,
  BracketRoundView,
  BracketSide,
  CupPage,
} from '../../services/cup-page.ts';
import { formatDay, formatWhen, panel, type Html, type Page } from '../layout.ts';
import { badge, teamName } from '../parts.ts';

// `/:org/:competition/:season/bracket`: the season's cup, a column per round with its days, a
// card per match. Scrolls sideways inside its frame on a phone.

type Data = Extract<CupPage, { ok: true }>;

/** The round's name: final, semi-finals… or the preliminary round when top seeds have byes. */
export function roundName(locale: Locale, round: Pick<BracketRoundView, 'fromEnd' | 'partial'>) {
  if (round.partial) return t(locale, 'web.cup.round.preliminary');
  if (round.fromEnd === 0) return t(locale, 'web.cup.round.final');
  if (round.fromEnd === 1) return t(locale, 'web.cup.round.semi');
  if (round.fromEnd === 2) return t(locale, 'web.cup.round.quarter');
  return t(locale, 'web.cup.round.ofN', { n: String(2 ** round.fromEnd) });
}

function sideRow(
  locale: Locale,
  side: BracketSide,
  score: number | string | null,
  state: 'win' | 'lose' | '',
): Html {
  const label =
    side.kind === 'team'
      ? teamName(side.team, { size: 14 })
      : html`<span class="faint"
          >${
            side.kind === 'winner_of'
              ? t(locale, 'web.cup.winnerOf', { n: String(side.number) })
              : t(locale, 'web.cup.nobody')
          }</span
        >`;
  return html`<div class="bm-r ${state}">
    <span class="sd">${side.kind === 'team' ? side.team.seed : ''}</span>${label}<span class="s"
      >${score ?? ''}</span
    >
  </div>`;
}

function matchCard(locale: Locale, data: Data, entry: BracketMatchView): Html {
  const { result } = entry;
  const scoreOf = (which: 'a' | 'b') => {
    if (!result) return null;
    if (result.kind === 'score') return result[which];
    return result.by === which || result.by === 'both' ? t(locale, 'web.cup.forfeitShort') : '';
  };
  const known = entry.a.kind === 'team' && entry.b.kind === 'team';
  const when =
    entry.scheduledAt !== null
      ? formatWhen(locale, entry.scheduledAt, data.competition.timeZone)
      : known && !result
        ? t(locale, 'web.cup.timeToSet')
        : '';
  const state = (which: 'a' | 'b') =>
    entry.winner === null ? '' : entry.winner === which ? 'win' : 'lose';
  return html`<div class="bm ${result?.kind === 'forfeit' ? 'dq' : ''}">
    ${sideRow(locale, entry.a, scoreOf('a'), state('a'))}
    ${sideRow(locale, entry.b, scoreOf('b'), state('b'))}
    <div class="bm-f">
      <span
        >${
          known
            ? html`<a href="/matches/${String(entry.id)}"
                >${t(locale, 'web.cup.match', { n: String(entry.number) })}</a
              >`
            : t(locale, 'web.cup.match', { n: String(entry.number) })
        }
        · BO${entry.bestOf}</span
      >
      <span>${entry.walkover ? t(locale, 'web.cup.walkover') : when}</span>
    </div>
  </div>`;
}

function roundDays(locale: Locale, data: Data, round: BracketRoundView): string {
  const zone = data.competition.timeZone;
  if (round.fixedAt !== null) return formatWhen(locale, round.fixedAt, zone);
  // `end` is the midnight after the last day: a minute before it is that day.
  return t(locale, 'web.cup.days', {
    from: formatDay(locale, round.start, zone),
    to: formatDay(locale, round.end - 60_000, zone),
  });
}

/** The season's cup bracket, with each round's days and what the teams must do. */
export function bracketPageView(locale: Locale, data: Data): Page {
  const title = t(locale, 'web.cup.title', {
    competition: data.competition.name,
    season: data.season.name,
  });
  const zone = data.competition.timeZone;
  const seasonPath = `${data.competition.path}/${data.season.slug}`;
  const body = html`<div class="head">
      <h1>${title}</h1>
      <div class="sub">${t(locale, 'web.cup.intro')}</div>
    </div>
    ${
      data.champion
        ? html`<p class="card champion">
            ${badge(data.champion, 24)}
            ${t(locale, 'web.cup.champion', { team: data.champion.name })}
          </p>`
        : ''
    }
    ${panel(
      t(locale, 'web.cup.bracketHead'),
      html`<div class="brk" role="region" aria-label="${title}" tabindex="0">
        <div class="brk-cols">
          ${data.rounds.map((round) => {
            const inRound = data.matches.filter((entry) => entry.round === round.number);
            return html`<section class="brk-col">
              <h3>${roundName(locale, round)}</h3>
              <p class="bo">BO${round.bestOf} · ${roundDays(locale, data, round)}</p>
              <div class="brk-list">${inRound.map((entry) => matchCard(locale, data, entry))}</div>
            </section>`;
          })}
        </div>
      </div>`,
    )}
    ${panel(
      t(locale, 'web.cup.calendarHead'),
      html`<div class="tw">
        <table>
          <thead>
            <tr>
              <th>${t(locale, 'web.cup.roundHead')}</th>
              <th>${t(locale, 'web.cup.formatHead')}</th>
              <th>${t(locale, 'web.cup.daysHead')}</th>
              <th>${t(locale, 'web.cup.agreeHead')}</th>
            </tr>
          </thead>
          <tbody>
            ${data.rounds.map(
              (round) =>
                html`<tr>
                  <td>${roundName(locale, round)}</td>
                  <td>BO${round.bestOf}</td>
                  <td>${roundDays(locale, data, round)}</td>
                  <td>
                    ${
                      round.fixedAt !== null
                        ? t(locale, 'web.cup.fixed')
                        : t(locale, 'web.cup.agreeBy', {
                            day: formatDay(locale, round.agreeBy - 60_000, zone),
                          })
                    }
                  </td>
                </tr>`,
            )}
          </tbody>
        </table>
      </div>`,
    )}`;
  return {
    title,
    body,
    league: { ...data.bar, tab: 'cup' },
    crumbs: [
      [data.bar.org.name, null],
      [data.competition.name, seasonPath],
      [data.season.name, seasonPath],
      [t(locale, 'web.frame.tab.cup'), null],
    ],
  };
}
