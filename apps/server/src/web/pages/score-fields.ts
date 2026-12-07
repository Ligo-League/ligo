import { html } from 'hono/html';
import type { LeagueMatch } from '@ligo/db';
import { t, type Locale } from '../../i18n/index.ts';
import type { MapScore } from '../../services/series.ts';
import type { Html } from '../layout.ts';

// The score fields of a result form, for a team's report and for staff: the rounds of each team
// in a best of 1; in a series (BO3, BO5), the rounds of each map, the maps the veto picked named
// (the others chosen from the season's pool), and each map's screenshot on its row. The maps left
// empty are the ones not played.

export interface SeriesMap {
  n: number;
  /** The map the veto picked, when it ran. */
  map: string | null;
  /** Without one, the season's pool to choose it from; empty when the season has none. */
  choices: readonly string[];
}

/**
 * The maps of a series to enter, from its best-of, its games' maps as stored (`storedMapNames`)
 * and the season's pool; null in a best of 1.
 */
export function seriesMapsOf(
  found: Pick<LeagueMatch, 'bestOf'>,
  named: ReadonlyMap<number, string>,
  pool: readonly string[],
): SeriesMap[] | null {
  if (found.bestOf === 1) return null;
  return Array.from({ length: found.bestOf }, (_, index) => {
    const map = named.get(index + 1) ?? null;
    return { n: index + 1, map, choices: map === null ? pool : [] };
  });
}

/** The map of a row without one, chosen from the pool: required of a team for map 1. */
function mapChoice(
  locale: Locale,
  entry: SeriesMap,
  label: string,
  screenshots: SeriesScreenshots,
): Html | string {
  if (entry.choices.length === 0) return '';
  return html`<select
    name="map_name_${String(entry.n)}"
    ${screenshots === 'team' && entry.n === 1 ? 'required' : ''}
    aria-label="${label} · ${t(locale, 'web.series.map')}"
  >
    <option value="">${t(locale, 'web.series.chooseMap')}</option>
    ${entry.choices.map((map) => html`<option value="${map}">${map}</option>`)}
  </select>`;
}

/**
 * A series' screenshots are asked on each map's row: required of a team for each map played (the
 * services check it, since the browser cannot know which maps were), optional for staff.
 */
export type SeriesScreenshots = 'team' | 'staff';

export function scoreFields(
  locale: Locale,
  names: { a: string; b: string },
  maps: readonly SeriesMap[] | null,
  screenshots: SeriesScreenshots,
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
            <th>${t(locale, 'web.series.screenshot')}</th>
          </tr>
        </thead>
        <tbody>
          ${maps.map((entry) => {
            const label = entry.map
              ? t(locale, 'web.series.mapNamed', { n: String(entry.n), map: entry.map })
              : t(locale, 'web.series.mapN', { n: String(entry.n) });
            return html`<tr>
              <td>${label} ${mapChoice(locale, entry, label, screenshots)}</td>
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
              <td>
                <input
                  type="file"
                  name="screenshot_${String(entry.n)}"
                  accept="image/png,image/jpeg,image/webp"
                  ${screenshots === 'team' && entry.n === 1 ? 'required' : ''}
                  aria-label="${label} · ${t(locale, 'web.series.screenshot')}"
                />
              </td>
            </tr>`;
          })}
        </tbody>
      </table>
    </div>
    <p class="muted">
      ${t(
        locale,
        screenshots === 'team' ? 'web.series.screenshotHint' : 'web.series.screenshotHintStaff',
      )}
    </p>`;
}

/**
 * The map names chosen in a series form, by map in order (`map_name_1` to `map_name_<n>`), null
 * for a row left without one. The services check them against the pool.
 */
export function mapNamesOfForm(form: Record<string, unknown>, count: number): (string | null)[] {
  return Array.from({ length: count }, (_, index) => {
    const value = form[`map_name_${String(index + 1)}`];
    const name = typeof value === 'string' ? value.trim() : '';
    return name === '' ? null : name;
  });
}

/**
 * The screenshots sent in a series form, by map in order (`screenshot_1` to `screenshot_<n>`):
 * the file's bytes, or null for a map left without one. Its type is judged by the services.
 */
export async function screenshotsOfForm(
  form: Record<string, unknown>,
  count: number,
): Promise<(Uint8Array | null)[]> {
  const shots: (Uint8Array | null)[] = [];
  for (let n = 1; n <= count; n += 1) {
    const upload = form[`screenshot_${String(n)}`];
    shots.push(
      upload instanceof File && upload.size > 0 ? new Uint8Array(await upload.arrayBuffer()) : null,
    );
  }
  return shots;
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
