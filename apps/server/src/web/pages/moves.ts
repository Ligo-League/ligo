import { html } from 'hono/html';
import { moveLine } from '../../discord/move-posts.ts';
import { t, type Locale } from '../../i18n/index.ts';
import type { PublicMove } from '../../services/roster-move-data.ts';
import { formatDay, panel, type Html } from '../layout.ts';

/** A season's approved mercato moves, latest first, with the roster each concerns. */
export function movesList(locale: Locale, moves: readonly PublicMove[], timeZone: string): Html {
  if (moves.length === 0) return html``;
  return panel(
    t(locale, 'web.moves.title'),
    html`<ul class="merc">
      ${moves.map(
        (entry) =>
          html`<li>
            <a href="/teams/${entry.team.slug}">${entry.team.name}</a>
            <span>${moveLine(locale, entry.move)}</span>
            <span class="mvm">${formatDay(locale, entry.at, timeZone)}</span>
          </li>`,
      )}
    </ul>`,
  );
}
