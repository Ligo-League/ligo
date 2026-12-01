import { html } from 'hono/html';
import { t, type Locale } from '../../i18n/index.ts';
import type { MatchLine, SeasonPage } from '../../services/site.ts';
import { formatDay, panel, type Crumb, type Html, type Page } from '../layout.ts';
import { matchRows, standingsTable, teamName, scoreCell, whenOf } from '../parts.ts';
import { movesList } from './moves.ts';

// A season's pages (proposal E): the overview, the standings and the calendar, each a tab of the
// competition's bar. The cup has its own page, the bracket.

type Data = Extract<SeasonPage, { ok: true }>;
export type SeasonTab = 'hub' | 'standings' | 'calendar';

const seasonBase = (page: Data) => `${page.competition.path}/${page.season.slug}`;

function crumbs(page: Data, label: string | null): Crumb[] {
  const base: Crumb[] = [
    [page.bar.org.name, null],
    [page.competition.name, seasonBase(page)],
    [page.season.name, label ? seasonBase(page) : null],
  ];
  return label ? [...base, [label, null]] : base;
}

/** The week still being played: the first with a match left to play, else the last. */
function currentWeek(page: Data): number | null {
  const weeks = page.fixtures.flatMap((group) =>
    group.weeks.flatMap((week) =>
      week.week !== null &&
      week.matches.some((line) => line.result === null && line.status !== 'void')
        ? [week.week]
        : [],
    ),
  );
  if (weeks.length > 0) return Math.min(...weeks);
  const all = page.fixtures.flatMap((group) => group.weeks.flatMap((week) => week.week ?? []));
  return all.length > 0 ? Math.max(...all) : null;
}

/** The other seasons of the competition, and its cup. */
function seasonsPanel(locale: Locale, page: Data): Html {
  return panel(
    t(locale, 'web.frame.seasons'),
    html`<ul class="wl">
      ${page.seasons.map(
        (other) =>
          html`<li>
            ${
              other.slug === page.season.slug
                ? html`<strong>${other.name}</strong>`
                : html`<a href="${page.competition.path}/${other.slug}">${other.name}</a>`
            }
            <span class="faint">${t(locale, `web.season.status.${other.status}`)}</span>
            ${
              other.status === 'registration'
                ? html`<a href="${page.competition.path}/register"
                    >${t(locale, 'web.home.register')}</a
                  >`
                : ''
            }
          </li>`,
      )}
    </ul>`,
  );
}

function side(locale: Locale, page: Data, withLatest: boolean): Html {
  const tz = page.competition.timeZone;
  return html`${
    page.hasCup
      ? panel(
          t(locale, 'web.frame.tab.cup'),
          html`<p class="pad">
            <a class="btn" href="${seasonBase(page)}/bracket"
              >${t(locale, 'web.frame.seeBracket')}</a
            >
          </p>`,
        )
      : ''
  }
  ${
    withLatest && page.latest.length > 0
      ? panel(
          t(locale, 'web.season.latest'),
          matchRows(locale, page.latest.slice(0, 8), tz, weekLabel(locale)),
        )
      : ''
  }
  ${movesList(locale, page.moves.slice(0, 10), tz)} ${seasonsPanel(locale, page)}`;
}

const weekLabel = (locale: Locale) => (line: MatchLine) =>
  line.week === null ? '' : t(locale, 'web.frame.weekShort', { week: line.week });

/** `/:org/:competition/:season`: each division's table, the week being played, the latest results. */
function hubView(locale: Locale, page: Data): Page {
  const tz = page.competition.timeZone;
  const week = currentWeek(page);
  const title = t(locale, 'web.season.title', {
    competition: page.competition.name,
    season: page.season.name,
  });
  const tables =
    page.standings.length > 0
      ? html`<div class="grid2">
          ${page.standings.map((table) =>
            panel(
              table.division,
              standingsTable(locale, table, { mini: true }),
              html`<a href="${seasonBase(page)}/standings">${t(locale, 'web.frame.fullTable')}</a>`,
            ),
          )}
        </div>`
      : html`<p class="card muted">${t(locale, 'web.season.noStandings')}</p>`;
  // The league's matches still to play, soonest first, those without a time last.
  const toPlay = page.fixtures
    .flatMap((group) => group.weeks.flatMap((entry) => entry.matches))
    .filter((line) => line.result === null && line.status !== 'void')
    .sort((x, y) => (x.scheduledAt ?? Infinity) - (y.scheduledAt ?? Infinity))
    .slice(0, 12);
  const body = html`<div class="head">
      <h1>${title}</h1>
      <div class="sub">
        ${t(locale, `web.season.status.${page.season.status}`)}${
          week !== null ? html` · ${t(locale, 'web.week', { week })}` : ''
        }
      </div>
    </div>
    ${tables}
    ${
      toPlay.length > 0
        ? panel(
            t(locale, 'web.frame.toPlay'),
            matchRows(locale, toPlay, tz),
            html`<a href="${seasonBase(page)}/calendar">${t(locale, 'web.frame.fullCalendar')}</a>`,
          )
        : ''
    }`;
  return {
    title,
    body,
    league: { ...page.bar, tab: 'hub' },
    crumbs: crumbs(page, null),
    side: side(locale, page, true),
  };
}

/** `/:org/:competition/:season/standings`: each division's full table. */
function standingsView(locale: Locale, page: Data): Page {
  const label = t(locale, 'web.season.standings');
  const title = `${label} · ${page.competition.name} ${page.season.name}`;
  const body =
    page.standings.length > 0
      ? html`${page.standings.map((table) => panel(table.division, standingsTable(locale, table)))}`
      : html`<p class="card muted">${t(locale, 'web.season.noStandings')}</p>`;
  return {
    title,
    body: html`<h1 class="vh">${title}</h1>
      ${body}`,
    league: { ...page.bar, tab: 'standings' },
    crumbs: crumbs(page, label),
    side: side(locale, page, true),
  };
}

function calendarRow(locale: Locale, line: MatchLine, tz: string): Html {
  const result = line.result;
  const winner =
    result?.kind === 'score'
      ? result.a > result.b
        ? 'a'
        : result.b > result.a
          ? 'b'
          : null
      : null;
  return html`<tr>
    <td class="t">${whenOf(locale, line, tz)}</td>
    <td class="ma ${winner === 'a' ? 'w' : ''}">${teamName(line.a)}</td>
    <td class="mid">${scoreCell(locale, line)}</td>
    <td class="mb ${winner === 'b' ? 'w' : ''}">${teamName(line.b)}</td>
    <td class="stc"><a href="/matches/${line.id}">${t(locale, 'web.frame.matchLink')}</a></td>
  </tr>`;
}

/** `/:org/:competition/:season/calendar`: every week of every division, in order. */
function calendarView(locale: Locale, page: Data, division: string | null): Page {
  const tz = page.competition.timeZone;
  const label = t(locale, 'web.season.fixtures');
  const title = `${label} · ${page.competition.name} ${page.season.name}`;
  const now = currentWeek(page);
  const groups = page.fixtures.filter((group) => division === null || group.division === division);
  const weeks = [...new Set(groups.flatMap((group) => group.weeks.map((week) => week.week)))].sort(
    (x, y) => (x ?? 0) - (y ?? 0),
  );
  const base = `${seasonBase(page)}/calendar`;
  const filter = html`<div class="filters">
    <span class="seg">
      ${
        division === null
          ? html`<span aria-current="true">${t(locale, 'web.frame.allDivisions')}</span>`
          : html`<a href="${base}">${t(locale, 'web.frame.allDivisions')}</a>`
      }
      ${page.fixtures.map((group) =>
        group.division === division
          ? html`<span aria-current="true">${group.division}</span>`
          : html`<a href="${base}?division=${encodeURIComponent(group.division)}"
              >${group.division}</a
            >`,
      )}
    </span>
  </div>`;
  const blocks = weeks.map((week) => {
    const lines = groups.flatMap((group) => {
      const found = group.weeks.find((candidate) => candidate.week === week);
      return found ? [{ division: group.division, matches: found.matches }] : [];
    });
    const days = lines.flatMap((group) => group.matches).flatMap((line) => line.scheduledAt ?? []);
    const span =
      days.length > 0
        ? `${formatDay(locale, Math.min(...days), tz)} – ${formatDay(locale, Math.max(...days), tz)}`
        : '';
    return html`<section
      class="panel wk ${week === now ? 'now' : ''}"
      id="week-${String(week ?? 0)}"
    >
      <div class="wk-h">
        <h3>${week === null ? t(locale, 'web.frame.noWeek') : t(locale, 'web.week', { week })}</h3>
        <span class="faint">${span}</span>
      </div>
      <div class="tw">
        <table class="cal">
          <tbody>
            ${lines.map(
              (group) =>
                html`${
                  groups.length > 1
                    ? html`<tr class="daysep">
                        <td colspan="5">${group.division}</td>
                      </tr>`
                    : ''
                }
                ${group.matches.map((line) => calendarRow(locale, line, tz))}`,
            )}
          </tbody>
        </table>
      </div>
    </section>`;
  });
  const body = html`<section class="panel">
      <div class="ph"><h2>${label}</h2></div>
      ${filter}
    </section>
    ${blocks.length > 0 ? blocks : html`<p class="card muted">${t(locale, 'web.season.noFixtures')}</p>`}`;
  return {
    title,
    body,
    league: { ...page.bar, tab: 'calendar' },
    crumbs: crumbs(page, label),
    side: side(locale, page, false),
  };
}

export function seasonPageView(
  locale: Locale,
  page: Data,
  tab: SeasonTab = 'hub',
  division: string | null = null,
): Page {
  if (tab === 'standings') return standingsView(locale, page);
  if (tab === 'calendar') return calendarView(locale, page, division);
  return hubView(locale, page);
}
