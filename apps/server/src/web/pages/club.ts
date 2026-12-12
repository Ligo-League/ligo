import { html } from 'hono/html';
import { t, type Locale } from '../../i18n/index.ts';
import type { ClubPage } from '../../services/site.ts';
import { gameName, panel, type Page } from '../layout.ts';
import { teamName } from '../parts.ts';
import { identityHead } from './team.ts';

type Data = Extract<ClubPage, { ok: true }>;

/**
 * `/clubs/:slug`: the club and its rosters, with where each plays. `canManage`: the viewer runs
 * the club, and gets a way to its settings.
 */
export function clubPageView(
  locale: Locale,
  page: Data,
  viewer: { canManage: boolean } = { canManage: false },
): Page {
  const { club } = page;
  const settings = viewer.canManage
    ? html`${club.city ? ' · ' : ''}<a class="btn btn-s" href="/clubs/${club.slug}/manage"
          >${t(locale, 'web.club.settings')}</a
        >`
    : '';
  // A club with rosters in several games shows them game by game (design doc section 7).
  const severalGames = new Set(page.rosters.map((roster) => roster.title)).size > 1;
  const body = html`${identityHead(club.name, club, html`${club.city ?? ''}${settings}`)}
  ${panel(
    t(locale, 'web.club.rosters'),
    html`<div class="tw">
      <table>
        <tbody>
          ${page.rosters.map(
            (roster, index) =>
              html`${
                  severalGames && page.rosters[index - 1]?.title !== roster.title
                    ? html`<tr>
                        <th colspan="2" scope="rowgroup">${gameName(locale, roster.title)}</th>
                      </tr>`
                    : ''
                }
                <tr>
                  <td class="tl">
                    ${teamName({ ...roster, logoKey: roster.logoKey ?? club.logoKey, colors: club.colors }, { size: 20 })}
                  </td>
                  <td>
                    ${
                      roster.place
                        ? html`<a
                            href="${roster.place.competition.path}/${roster.place.season.slug}"
                            >${t(locale, 'web.team.season', {
                              competition: roster.place.competition.name,
                              season: roster.place.season.name,
                              division: roster.place.division,
                            })}</a
                          >`
                        : html`<span class="muted">${t(locale, 'web.club.noSeason')}</span>`
                    }
                  </td>
                </tr>`,
          )}
        </tbody>
      </table>
    </div>`,
  )}`;
  return { title: club.name, body, crumbs: [[club.name, null]] };
}
