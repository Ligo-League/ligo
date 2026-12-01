import { html } from 'hono/html';
import { t, type Locale } from '../../i18n/index.ts';
import type { ClubPage } from '../../services/site.ts';
import { panel, type Page } from '../layout.ts';
import { teamName } from '../parts.ts';
import { identityHead } from './team.ts';

type Data = Extract<ClubPage, { ok: true }>;

/** `/clubs/:slug`: the club and its rosters, with where each plays. */
export function clubPageView(locale: Locale, page: Data): Page {
  const { club } = page;
  const body = html`${identityHead(club.name, club, club.city ?? '')}
  ${panel(
    t(locale, 'web.club.rosters'),
    html`<div class="tw">
      <table>
        <tbody>
          ${page.rosters.map(
            (roster) =>
              html`<tr>
                <td class="tl">
                  ${teamName({ ...roster, logoKey: roster.logoKey ?? club.logoKey, colors: club.colors }, { size: 20 })}
                </td>
                <td>
                  ${
                    roster.place
                      ? html`<a href="${roster.place.competition.path}/${roster.place.season.slug}"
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
