import { html } from 'hono/html';
import type { LeagueMatch } from '@ligo/db';
import { t, type Locale } from '../../i18n/index.ts';
import type { MapScore } from '../../services/series.ts';
import type { Html } from '../layout.ts';

// The score fields of a result form, for a team's report and for staff: the rounds of each team
// in a best of 1; in a series (BO3, BO5), the rounds of each map, the maps the veto picked named.
// The maps left empty are the ones not played.

export interface SeriesMap {
  n: number;
  /** The map the veto picked, when it ran. */
  map: string | null;
}

/** The maps of a series to enter, from its best-of and its games; null in a best of 1. */
export function seriesMapsOf(found: Pick<LeagueMatch, 'bestOf' | 'games'>): SeriesMap[] | null {
  if (found.bestOf === 1) return null;
  return Array.from({ length: found.bestOf }, (_, index) => ({
    n: index + 1,
    map: found.games.find((one) => one.n === index + 1)?.map ?? null,
  }));
}

export function scoreFields(
  locale: Locale,
  names: { a: string; b: string },
  maps: readonly SeriesMap[] | null,
): Html {
  if (!maps) {
    return html`<label
        >${t(locale, 'web.report.score', { team: names.a })}
        <input type="number" name="score_a" min="0" max="99" required
      /></label>
      <label
        >${t(locale, 'web.report.score', { team: names.b })}
        <input type="number" name="score_b" min="0" max="99" required
      /></label>`;
  }
  return html`<p class="muted">${t(locale, 'web.series.hint', { n: String(maps.length) })}</p>
    <div class="table-wrap">
      <table>
        <thead>
          <tr>
            <th>${t(locale, 'web.series.map')}</th>
            <th>${names.a}</th>
            <th>${names.b}</th>
          </tr>
        </thead>
        <tbody>
          ${maps.map((entry) => {
            const label = entry.map
              ? t(locale, 'web.series.mapNamed', { n: String(entry.n), map: entry.map })
              : t(locale, 'web.series.mapN', { n: String(entry.n) });
            return html`<tr>
              <td>${label}</td>
              <td>
                <input
                  type="number"
                  name="map_a[]"
                  min="0"
                  max="99"
                  ${entry.n === 1 ? 'required' : ''}
                  aria-label="${label} · ${names.a}"
                />
              </td>
              <td>
                <input
                  type="number"
                  name="map_b[]"
                  min="0"
                  max="99"
                  ${entry.n === 1 ? 'required' : ''}
                  aria-label="${label} · ${names.b}"
                />
              </td>
            </tr>`;
          })}
        </tbody>
      </table>
    </div>`;
}

/** A score typed in a form: digits only; anything else is -1, which the services refuse. */
const typed = (value: unknown) =>
  typeof value === 'string' && /^\d{1,3}$/.test(value) ? Number(value) : -1;

/**
 * The maps typed in a series form, in order, up to the first row left empty; null when the form
 * has no map fields (a best of 1). A row with one side only is kept, for the services to refuse.
 */
export function mapsOfForm(form: Record<string, unknown>): MapScore[] | null {
  const list = (name: string) => {
    const value = form[name];
    return (Array.isArray(value) ? value : value === undefined ? [] : [value]).map((entry) =>
      typeof entry === 'string' ? entry.trim() : '',
    );
  };
  const a = list('map_a[]');
  const b = list('map_b[]');
  if (a.length === 0 && b.length === 0) return null;
  const maps: MapScore[] = [];
  for (let index = 0; index < Math.max(a.length, b.length); index += 1) {
    const left = a[index] ?? '';
    const right = b[index] ?? '';
    if (left === '' && right === '') break;
    maps.push({ a: typed(left), b: typed(right) });
  }
  return maps;
}
