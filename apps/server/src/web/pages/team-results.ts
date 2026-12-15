import { html } from 'hono/html';
import { t, type Locale } from '../../i18n/index.ts';
import { playerPath } from '../../services/paths.ts';
import type { HistoryPerson } from '../../services/team-history.ts';
import type { PastSeason } from '../../services/team-results.ts';
import { panel, type Html } from '../layout.ts';
import { roundName } from './bracket.ts';
import { rankText } from './player.ts';

const names = (people: readonly HistoryPerson[]): Html =>
  html`${people.map(
    (one, index) => html`${index > 0 ? ', ' : ''}<a href="${playerPath(one.slug)}">${one.name}</a>`,
  )}`;

export function cupText(locale: Locale, cup: NonNullable<PastSeason['cup']>): string {
  if (cup.won) return t(locale, 'web.team.past.won');
  if (cup.round.fromEnd === 0) return t(locale, 'web.team.past.finalist');
  return roundName(locale, cup.round);
}

function seasonBlock(locale: Locale, past: PastSeason): Html {
  const { division, cup, lineup } = past;
  const row = (label: string, value: Html | string) =>
    html`<dt>${label}</dt>
      <dd>${value}</dd>`;
  const name = `${past.competition} · ${past.season}`;
  return html`<h3 class="pad">
      ${past.path === null ? name : html`<a href="${past.path}">${name}</a>`}
    </h3>
    ${past.typed ? html`<p class="muted">${t(locale, 'web.team.past.typed')}</p>` : ''}
    <dl class="kv">
      ${
        division && division.name !== null
          ? row(t(locale, 'web.player.division'), division.name)
          : ''
      }
      ${
        division && division.rank !== null
          ? row(t(locale, 'web.player.rank'), rankText(division.rank))
          : ''
      }
      ${cup ? row(t(locale, 'web.team.past.cup'), cupText(locale, cup)) : ''}
      ${lineup ? row(t(locale, 'web.team.past.starters'), names(lineup.starters)) : ''}
      ${
        lineup && lineup.subs.length > 0
          ? row(t(locale, 'web.team.past.subs'), names(lineup.subs))
          : ''
      }
      ${
        lineup && lineup.starters.length > 0
          ? row(
              t(locale, 'web.team.past.left'),
              html`<b
                  >${t(locale, 'web.team.past.leftOf', {
                    left: String(lineup.left.length),
                    of: String(lineup.starters.length),
                  })}</b
                >${lineup.left.length > 0 ? html` · ${names(lineup.left)}` : ''}`,
            )
          : ''
      }
    </dl>`;
}

/** On the team's page: its closed seasons, the latest first; nothing before the first one. */
export function pastSeasonsPanel(locale: Locale, seasons: readonly PastSeason[]): Html {
  if (seasons.length === 0) return html``;
  return panel(
    t(locale, 'web.team.past'),
    html`${seasons.map((past) => seasonBlock(locale, past))}`,
  );
}
