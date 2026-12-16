import { gameInfo, R6_MAPS, type Title } from '@ligo/titles';
import { html } from 'hono/html';
import { isMessageKey, t, type Locale } from '../i18n/index.ts';
import { mapKey } from '../services/game-maps.ts';
import type { MatchLine } from '../services/site.ts';
import type { StandingsTable } from '../services/standings.ts';
import { formatWhen, gameName, safeColor, type Html } from './layout.ts';

export { gameName };

// Proposal E's pieces the public pages share (look phase, 1 December 2026): a team's badge and
// name, a match row, the standings tables, the map pictures. Every value is escaped by `html`.

/** A declared rank by its name in the catalog; a rank the game does not list, as stored. */
export function rankName(locale: Locale, title: Title, rank: string): string {
  const key = `rank.${title}.${rank}`;
  return gameInfo(title)?.ranks.includes(rank) && isMessageKey(key) ? t(locale, key) : rank;
}

const LOGO_KEY = /^logos\/([a-z0-9][a-z0-9_-]{0,63})\.png$/;

export interface TeamLookLike {
  name: string;
  tag: string;
  slug?: string;
  logoKey?: string | null;
  color?: string | null;
  colors?: readonly string[];
}

/** A team's logo at `size` pixels; without one, its tag's first letter on its colour. */
export function badge(team: TeamLookLike, size = 16): Html {
  const name = team.logoKey ? LOGO_KEY.exec(team.logoKey)?.[1] : undefined;
  if (name) {
    // Both looks' logos (M-65): the stylesheet shows one. A hidden lazy image is not loaded.
    const image = (src: string, look: string) =>
      html`<img
        class="badge ${look}"
        src="${src}"
        alt=""
        width="${size}"
        height="${size}"
        loading="lazy"
      />`;
    return html`${image(`/logos/light/${name}.png`, 'logo-l')}${image(
      `/logos/dark/${name}.png`,
      'logo-d',
    )}`;
  }
  const color = safeColor(team.color ?? team.colors?.[0] ?? '') ?? '#80868c';
  return html`<span
    class="badge badge-f"
    style="width:${size}px;height:${size}px;background:${color};font-size:${Math.round(size * 0.55)}px"
    aria-hidden="true"
    >${team.tag.slice(0, 1)}</span
  >`;
}

/** A team's badge and name, linked to its page when it has one. */
export function teamName(
  team: TeamLookLike,
  options: { size?: number; link?: boolean } = {},
): Html {
  const inner = html`${badge(team, options.size ?? 16)}<span class="n">${team.name}</span
    ><span class="tg">${team.tag}</span>`;
  return team.slug && options.link !== false
    ? html`<a class="tm" href="/teams/${team.slug}">${inner}</a>`
    : html`<span class="tm">${inner}</span>`;
}

const winnerOf = (line: MatchLine): 'a' | 'b' | null => {
  const result = line.result;
  if (!result) return null;
  if (result.kind === 'forfeit') {
    if (result.by === 'both') return null;
    return result.by === 'a' ? 'b' : 'a';
  }
  if (result.a === result.b) return null;
  return result.a > result.b ? 'a' : 'b';
};

/** The middle of a match row: its score, or a word for its state. */
export function scoreCell(locale: Locale, line: MatchLine): Html {
  const result = line.result;
  const winner = winnerOf(line);
  if (result?.kind === 'score') {
    return html`<a class="sc" href="/matches/${line.id}"
      ><span class="${winner === 'a' ? 'w' : ''}">${result.a}</span>–<span
        class="${winner === 'b' ? 'w' : ''}"
        >${result.b}</span
      ></a
    >`;
  }
  if (result?.kind === 'forfeit') {
    const text =
      result.by === 'both'
        ? t(locale, 'web.match.forfeitBoth')
        : t(locale, 'web.match.forfeit', { team: line[result.by].name });
    return html`<a class="sc st-danger" href="/matches/${line.id}" title="${text}"
      >${t(locale, 'web.frame.forfeitShort')}<span class="vh"> · ${text}</span></a
    >`;
  }
  const state =
    line.status === 'reported'
      ? 'st-pending'
      : line.status === 'disputed'
        ? 'st-danger'
        : line.status === 'void'
          ? 'st-muted'
          : 'st-info';
  return html`<a class="sc ${state}" href="/matches/${line.id}"
    >${
      line.status === 'scheduled'
        ? t(locale, 'web.frame.vs')
        : t(locale, `web.match.status.${line.status}`)
    }</a
  >`;
}

/** When a match is or was: its day and time, or "to be set". */
export function whenOf(locale: Locale, line: MatchLine, timeZone: string): string {
  return line.scheduledAt === null
    ? t(locale, 'web.match.noTime')
    : formatWhen(locale, line.scheduledAt, timeZone);
}

/** What a list of played matches shows first: a league match's week, a cup match's round. */
export const matchLabel =
  (locale: Locale) =>
  (line: MatchLine): string => {
    const round = line.cupRound;
    if (round === null)
      return line.week === null ? '' : t(locale, 'web.frame.weekShort', { week: line.week });
    if (round.partial) return t(locale, 'web.cup.roundShort.preliminary');
    if (round.fromEnd === 0) return t(locale, 'web.cup.roundShort.final');
    if (round.fromEnd === 1) return t(locale, 'web.cup.roundShort.semi');
    if (round.fromEnd === 2) return t(locale, 'web.cup.roundShort.quarter');
    return t(locale, 'web.cup.roundShort.ofN', { n: String(2 ** round.fromEnd) });
  };

/** A match in a list (E's `.mr`): time, team A, score, team B. */
export function matchRow(locale: Locale, line: MatchLine, timeZone: string, label?: string): Html {
  const winner = winnerOf(line);
  return html`<li class="mr">
    <span class="mr-t">${label ?? whenOf(locale, line, timeZone)}</span>
    <span class="mr-a ${winner === 'a' ? 'w' : ''}">${teamName(line.a)}</span>
    ${scoreCell(locale, line)}
    <span class="mr-b ${winner === 'b' ? 'w' : ''}">${teamName(line.b)}</span>
  </li>`;
}

export const matchRows = (
  locale: Locale,
  lines: readonly MatchLine[],
  timeZone: string,
  label?: (line: MatchLine) => string,
): Html =>
  html`<ul class="mlist">
    ${lines.map((line) => matchRow(locale, line, timeZone, label?.(line)))}
  </ul>`;

const signed = (value: number) => (value > 0 ? `+${String(value)}` : String(value));

const ZONE_LETTERS: Record<string, string> = {
  champion: 'C',
  promotion: 'P',
  barrage_promotion: 'B',
  qualification: 'Q',
  barrage_relegation: 'B',
  relegation: 'R',
};

/** A division's table: full (rank change, form) or `mini` for a side column. */
export function standingsTable(
  locale: Locale,
  table: StandingsTable,
  options: { mini?: boolean; focus?: string | null } = {},
): Html {
  const column = (key: Parameters<typeof t>[1]) => t(locale, key);
  const mini = options.mini === true;
  const zones = [...new Set(table.rows.flatMap((row) => (row.zone ? [row.zone] : [])))];
  return html`<div class="tw">
      <table class="st tagm ${mini ? 'mini' : ''}">
        <thead>
          <tr>
            <th class="zc"></th>
            <th class="rk">#</th>
            <th class="tl">${column('standings.column.team')}</th>
            <th class="num">${column('standings.column.playedShort')}</th>
            ${
              mini
                ? ''
                : html`<th class="num opt">${column('standings.column.wins')}</th>
                    <th class="num opt">${column('standings.column.losses')}</th>
                    <th class="num opt">${column('standings.column.for')}</th>
                    <th class="num opt">${column('standings.column.against')}</th>`
            }
            <th class="num">${column('standings.column.diff')}</th>
            <th class="num">${column('standings.column.points')}</th>
            ${mini ? '' : html`<th class="fc">${t(locale, 'web.frame.form')}</th>`}
          </tr>
        </thead>
        <tbody>
          ${table.rows.map(
            (row) =>
              html`<tr
                class="${row.excluded ? 'ex' : ''} ${options.focus === row.team.slug ? 'is-me' : ''}"
              >
                <td class="zc">
                  ${
                    row.zone
                      ? html`<span
                          class="zb z-${row.zone}"
                          title="${t(locale, `standings.zone.${row.zone}`)}"
                          >${ZONE_LETTERS[row.zone] ?? ''}</span
                        >`
                      : ''
                  }
                </td>
                <td class="rk">${row.rank}${row.shared ? html`<span class="eq">=</span>` : ''}</td>
                <td class="tl">
                  ${teamName(row.team, { size: mini ? 14 : 18 })}
                  ${
                    row.excluded
                      ? html`<span class="ex-l"
                          >${t(locale, row.withdrawn ? 'web.standings.withdrawn' : 'web.standings.excluded')}</span
                        >`
                      : ''
                  }
                </td>
                <td class="num">${row.played}</td>
                ${
                  mini
                    ? ''
                    : html`<td class="num opt">${row.wins}</td>
                        <td class="num opt">${row.losses}</td>
                        <td class="num opt">${row.scoreFor}</td>
                        <td class="num opt">${row.scoreAgainst}</td>`
                }
                <td class="num ${row.diff > 0 ? 'pos' : row.diff < 0 ? 'neg' : ''}">
                  ${signed(row.diff)}
                </td>
                <td class="num pts">${row.points}</td>
                ${
                  mini
                    ? ''
                    : html`<td class="fc">
                        <span class="form"
                          >${row.form.map(
                            (result) =>
                              html`<span class="fb fb-${result}"
                                >${
                                  result === 'W'
                                    ? t(locale, 'web.frame.formWin')
                                    : t(locale, 'web.frame.formLoss')
                                }</span
                              >`,
                          )}</span
                        >
                      </td>`
                }
              </tr>`,
          )}
        </tbody>
      </table>
    </div>
    ${
      zones.length > 0 && !mini
        ? html`<ul class="legend">
            ${zones.map(
              (zone) =>
                html`<li>
                  <span class="zm z-${zone}">${ZONE_LETTERS[zone] ?? ''}</span>${t(
                    locale,
                    `standings.zone.${zone}`,
                  )}
                </li>`,
            )}
          </ul>`
        : ''
    }`;
}

export { mapKey };

/** The map keys of the official pictures the server ships (`static/maps`). */
const MAP_PICTURES = new Set(R6_MAPS.map(mapKey));

/**
 * The address of a map's picture: the one the Ligo admin uploaded (`uploaded`, by map key), else
 * the official R6 picture the server ships (`static/maps`), else null. The only place that
 * chooses, for the website's pages and the stream overlays alike.
 */
export function mapPictureUrl(
  name: string,
  uploaded: Readonly<Record<string, string>> = {},
): string | null {
  const key = mapKey(name);
  return uploaded[key] ?? (MAP_PICTURES.has(key) ? `/static/maps/${key}.jpg` : null);
}

/** A map's picture, or a grey block without one. */
export function mapPicture(
  name: string,
  className = '',
  uploaded: Readonly<Record<string, string>> = {},
): Html {
  const src = mapPictureUrl(name, uploaded);
  return src === null
    ? html`<span class="mappic mappic-none ${className}" aria-hidden="true"></span>`
    : html`<img class="mappic ${className}" src="${src}" alt="" loading="lazy" />`;
}
