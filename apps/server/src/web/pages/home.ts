import type { Title } from '@ligo/titles';
import { html } from 'hono/html';
import { t, type Locale } from '../../i18n/index.ts';
import { TITLE_WORDS } from '../../services/paths.ts';
import type { LeagueLinks, SeasonPage } from '../../services/site.ts';
import { gameName, panel, type Page } from '../layout.ts';
import { matchRows, standingsTable } from '../parts.ts';

type Featured = Extract<SeasonPage, { ok: true }>;

/**
 * `/` and a game's home (`/r6`): one game's competitions and their seasons, its running season's
 * tables and results; with several games, a tab for each (design doc section 7).
 */
export function homePage(
  locale: Locale,
  leagues: readonly LeagueLinks[],
  featured: Featured | null = null,
  games: { titles: readonly Title[]; current: Title } | null = null,
): Page {
  const tabs =
    games && games.titles.length > 1
      ? html`<nav class="tabs" aria-label="${t(locale, 'web.frame.games')}">
          ${games.titles.map(
            (title) =>
              html`<a
                href="/${TITLE_WORDS[title]}"
                ${title === games.current ? html`aria-current="page"` : ''}
                >${gameName(locale, title)}</a
              >`,
          )}
        </nav>`
      : '';
  const list =
    leagues.length === 0
      ? html`<p class="card muted">${t(locale, 'web.home.empty')}</p>`
      : panel(
          t(locale, 'web.home.title'),
          html`<div class="tw">
            <table class="comps-t">
              <tbody>
                ${leagues.map(
                  ({ competition, seasons }) =>
                    html`<tr>
                      <th scope="row">
                        <span class="cl"
                          ><span class="cmark">${competition.slug.toUpperCase()}</span
                          ><span class="cn">${competition.name}</span></span
                        >
                      </th>
                      <td class="wrapcell">
                        ${seasons.map(
                          (season, index) =>
                            html`${index > 0 ? ' · ' : ''}<a
                                href="${competition.path}/${season.slug}"
                                >${season.name}</a
                              >
                              <span class="faint"
                                >${t(locale, `web.season.status.${season.status}`)}</span
                              >${
                                season.status === 'registration'
                                  ? html` ·
                                      <a href="${competition.path}/register"
                                        >${t(locale, 'web.home.register')}</a
                                      >`
                                  : ''
                              }`,
                        )}
                      </td>
                    </tr>`,
                )}
              </tbody>
            </table>
          </div>`,
        );
  const base = featured ? `${featured.competition.path}/${featured.season.slug}` : '';
  const tables = featured
    ? html`<div class="grid2">
        ${featured.standings.map((table) =>
          panel(
            `${featured.competition.name} · ${table.division}`,
            standingsTable(locale, table, { mini: true }),
            html`<a href="${base}/standings">${t(locale, 'web.frame.fullTable')}</a>`,
          ),
        )}
      </div>`
    : '';
  const side =
    featured && featured.latest.length > 0
      ? html`${
          featured.bar.hasCup
            ? panel(
                t(locale, 'web.frame.tab.cup'),
                html`<p class="pad">
                  <a class="btn" href="${base}/bracket">${t(locale, 'web.frame.seeBracket')}</a>
                </p>`,
              )
            : ''
        }
        ${panel(
          t(locale, 'web.season.latest'),
          matchRows(locale, featured.latest.slice(0, 10), featured.competition.timeZone, (line) =>
            line.week === null ? '' : t(locale, 'web.frame.weekShort', { week: line.week }),
          ),
        )}`
      : undefined;
  const title =
    games && games.titles.length > 1
      ? t(locale, 'web.home.gameTitle', { game: gameName(locale, games.current) })
      : t(locale, 'web.home.title');
  return {
    title,
    body: html`<h1 class="vh">${title}</h1>
      ${tabs} ${list} ${tables}`,
    ...(side ? { side } : {}),
    ...(games ? { game: games.current } : {}),
  };
}
