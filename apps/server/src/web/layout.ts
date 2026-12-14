import type { Title } from '@ligo/titles';
import { html } from 'hono/html';
import { t, type Locale, type MessageKey } from '../i18n/index.ts';
import type { LeagueBarData, MatchLine, MatchResult } from '../services/site.ts';

// The page frame and the pieces several pages share. Every value goes through Hono's `html`
// tag, which escapes it; only other `html` results are inserted as they are (M-07).

export type Html = ReturnType<typeof html>;

/** A competition's bar (proposal E), with the tab of the page. */
export type LeagueBar = LeagueBarData & {
  tab: 'hub' | 'standings' | 'calendar' | 'cup' | 'rules' | null;
};

/** A link of the breadcrumbs; the last one, the page itself, has no address. */
export type Crumb = readonly [label: string, href: string | null];

/** What a page puts in the frame: its title and its content, and where it sits. */
export interface Page {
  title: string;
  body: Html;
  league?: LeagueBar;
  crumbs?: readonly Crumb[];
  /** The right column (quick access); none: the page takes the whole width. */
  side?: Html;
  /** The game the page belongs to, marked in the header's switcher; a league's page gives its own. */
  game?: Title;
}

export const pageOf = (title: string, body: Html): Page => ({ title, body });

/** Who is looking, for the header: a logged-in user, or a login link when login is on. */
export interface Nav {
  /**
   * `admin`: the user owns an organisation, so the header links to the admin panel. `ligoAdmin`:
   * the Ligo admin (M-57), shown on every page so its rights are never used unawares.
   */
  user: {
    name: string;
    csrf: string;
    admin: boolean;
    ligoAdmin?: boolean;
    /** Last seen as a league's staff: the Staff link shows. */
    staff?: boolean;
  } | null;
  login: boolean;
  /** The current path, to come back to after login. */
  path: string;
  /** The site's address (`https://ligoleague.eu`): link previews need full addresses. */
  origin: string;
  /** The look the viewer chose by hand (M-65); none: the system's setting. */
  theme?: ThemeChoice | null;
  /** The static files' version, in their addresses: a deploy is never hidden by a cached copy. */
  assets?: string;
  /**
   * The games with a competition on Ligo, each one's home (`/r6`), and the one shown or last
   * chosen; none or one game: no switcher.
   */
  games?: readonly { title: Title; href: string; current: boolean }[];
}

const TITLE_KEYS = {
  r6: 'title.r6',
  valorant: 'title.valorant',
  rocket_league: 'title.rocket_league',
  lol: 'title.lol',
  cs: 'title.cs',
} as const satisfies Record<Title, MessageKey>;

/** A game's name, as the catalog gives it. */
export function gameName(locale: Locale, title: Title): string {
  return t(locale, TITLE_KEYS[title]);
}

/** A look chosen by hand. Without a choice, the page follows the system's setting. */
export type ThemeChoice = 'light' | 'dark';

/** The cookie that keeps the choice, written by `static/theme.js`; it holds nothing else. */
export const THEME_COOKIE = 'ligo_theme';

/** The game `/` opens on, the word of its address (`r6`): kept when a game's home is opened. */
export const GAME_COOKIE = 'ligo_game';
/**
 * Whether to show the top bar's Staff link: set when /staff or /me last found the viewer to be a
 * league's staff, removed when they did not. A hint only: every staff page asks Discord again.
 */
export const STAFF_COOKIE = 'ligo_staff';

/** The choice a cookie holds; anything else counts as no choice. */
export const themeOf = (value: string | undefined): ThemeChoice | null =>
  value === 'light' || value === 'dark' ? value : null;

/** The hidden field every POST form carries (design doc section 7). */
export const csrfField = (token: string): Html =>
  html`<input type="hidden" name="_csrf" value="${token}" />`;

/** Ligo's mark: a placeholder until the real logo exists (proposal E). */
const ligoMark = (size: number): Html =>
  html`<svg
    class="ligo-mark"
    width="${size}"
    height="${size}"
    viewBox="0 0 24 24"
    aria-hidden="true"
  >
    <rect width="24" height="24" rx="4" fill="currentColor" />
    <path
      d="M7 5.5v13h10"
      fill="none"
      stroke="var(--ligo-mark-ink, #fff)"
      stroke-width="3"
      stroke-linecap="square"
    />
  </svg>`;

/** The tab's icon: Ligo's mark as the browser shows it by default, a white L on the bar's grey. */
const FAVICON = `data:image/svg+xml,${encodeURIComponent(
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24">' +
    '<rect width="24" height="24" rx="4" fill="#222527"/>' +
    '<path d="M7 5.5v13h10" fill="none" stroke="#fff" stroke-width="3" stroke-linecap="square"/>' +
    '</svg>',
)}`;

// Open Graph names a language with its region.
const OG_LOCALE: Record<Locale, string> = { fr: 'fr_FR', en: 'en_GB' };
// The top bar's charcoal (`--bar` in site.css), for a page outside any league.
const LIGO_COLOR = '#222527';

/**
 * What Discord, X and other sites show of a shared link: the page's title, a line on what Ligo
 * or the league is, and Ligo's logo beside them. `theme-color` is the edge of Discord's preview.
 */
function linkPreview(locale: Locale, page: Page, nav: Nav, color: string | null): Html {
  const description = page.league
    ? t(locale, 'web.meta.league', { league: page.league.name, org: page.league.org.name })
    : t(locale, 'web.meta.description');
  return html`<meta name="description" content="${description}" />
    <meta name="theme-color" content="${color ?? LIGO_COLOR}" />
    <meta property="og:site_name" content="${t(locale, 'web.title')}" />
    <meta property="og:type" content="website" />
    <meta property="og:locale" content="${OG_LOCALE[locale]}" />
    <meta property="og:title" content="${page.title}" />
    <meta property="og:description" content="${description}" />
    <meta property="og:url" content="${nav.origin}${nav.path}" />
    <meta property="og:image" content="${nav.origin}/static/brand/ligo.png" />
    <meta property="og:image:width" content="512" />
    <meta property="og:image:height" content="512" />
    <meta property="og:image:alt" content="${t(locale, 'web.meta.logoAlt')}" />
    <meta name="twitter:card" content="summary" />`;
}

function account(locale: Locale, nav: Nav): Html | string {
  if (nav.user) {
    return html`${
        nav.user.ligoAdmin === true
          ? html`<a class="topnav-a ligo-admin" href="/admin/ligo"
              >${t(locale, 'web.nav.ligoAdmin')}</a
            >`
          : ''
      }${
        nav.user.admin
          ? html`<a class="topnav-a" href="/admin">${t(locale, 'web.nav.admin')}</a>`
          : ''
      }
      <a class="me" href="/me"
        ><span class="av" aria-hidden="true">${nav.user.name.slice(0, 1).toUpperCase()}</span
        ><span class="me-n">${nav.user.name}</span></a
      >
      <form class="logout" method="post" action="/auth/logout">
        ${csrfField(nav.user.csrf)}<button type="submit">${t(locale, 'web.auth.logout')}</button>
      </form>`;
  }
  if (!nav.login) return '';
  const next = encodeURIComponent(nav.path);
  return html`<a class="login" href="/auth/login?next=${next}">${t(locale, 'web.auth.login')}</a>`;
}

const THEME_ICONS: Record<ThemeChoice | 'auto', Html> = {
  auto: html`<circle cx="8" cy="8" r="5.5" fill="none" stroke="currentColor" stroke-width="1.5" />
    <path d="M8 2.5a5.5 5.5 0 0 1 0 11z" fill="currentColor" />`,
  light: html`<circle cx="8" cy="8" r="3" fill="currentColor" />
    <path
      d="M8 1v2M8 13v2M1 8h2M13 8h2M3 3l1.4 1.4M11.6 11.6 13 13M3 13l1.4-1.4M11.6 4.4 13 3"
      stroke="currentColor"
      stroke-width="1.5"
      stroke-linecap="round"
    />`,
  dark: html`<path d="M10.5 1.8a6.2 6.2 0 1 0 3.7 8.7A5 5 0 0 1 10.5 1.8z" fill="currentColor" />`,
};

/**
 * The light/dark switch (M-65). Hidden until `static/theme.js` runs: without scripts, the page
 * follows the system's setting and offers nothing that would not work.
 */
function themeSwitch(locale: Locale, theme: ThemeChoice | null): Html {
  const choices = ['auto', 'light', 'dark'] as const;
  return html`<div
    class="theme"
    role="group"
    aria-label="${t(locale, 'web.theme.label')}"
    data-theme-switch
    hidden
  >
    ${choices.map((choice) => {
      const label = t(locale, `web.theme.${choice}`);
      return html`<button
        type="button"
        data-theme-choice="${choice}"
        aria-pressed="${String((theme ?? 'auto') === choice)}"
        aria-label="${label}"
        title="${label}"
      >
        <svg width="14" height="14" viewBox="0 0 16 16" aria-hidden="true">
          ${THEME_ICONS[choice]}
        </svg>
      </button>`;
    })}
  </div>`;
}

function topBar(locale: Locale, nav: Nav): Html {
  return html`<header class="top">
    <div class="top-in">
      <a class="brand" href="/">${ligoMark(20)}<span>${t(locale, 'web.title')}</span></a>
      <nav class="topnav" aria-label="${t(locale, 'web.title')}">
        <a href="/">${t(locale, 'web.frame.competitions')}</a>
        ${
          (nav.games ?? []).length > 1
            ? (nav.games ?? []).map(
                (game) =>
                  html`<a href="${game.href}" ${game.current ? html`aria-current="page"` : ''}
                    >${gameName(locale, game.title)}</a
                  >`,
              )
            : ''
        }
        ${
          nav.user?.staff || nav.user?.ligoAdmin
            ? html`<a href="/staff">${t(locale, 'web.frame.staff')}</a>`
            : ''
        }
        <a href="/help">${t(locale, 'web.nav.help')}</a>
      </nav>
      <div class="top-r">${themeSwitch(locale, nav.theme ?? null)}${account(locale, nav)}</div>
    </div>
  </header>`;
}

function leagueStrip(locale: Locale, bar: LeagueBar): Html {
  const season = bar.season;
  const base = season ? `${bar.path}/${season.slug}` : bar.path;
  const tabs: [NonNullable<LeagueBar['tab']>, string, string][] = season
    ? [
        ['hub', t(locale, 'web.frame.tab.hub'), base],
        ['standings', t(locale, 'web.frame.tab.standings'), `${base}/standings`],
        ['calendar', t(locale, 'web.frame.tab.calendar'), `${base}/calendar`],
        ...(bar.hasCup
          ? [['cup', t(locale, 'web.frame.tab.cup'), `${base}/bracket`] as ['cup', string, string]]
          : []),
        ['rules', t(locale, 'web.frame.tab.rules'), `${bar.path}/rules`],
      ]
    : [['rules', t(locale, 'web.frame.tab.rules'), `${bar.path}/rules`]];
  return html`<div class="lstrip">
    <div class="ls-in">
      <div class="ls-id">
        <a class="ls-short" href="${base}">${bar.short}</a><span class="ls-name">${bar.name}</span
        ><span class="ls-game">${gameName(locale, bar.title)}</span>${
          season
            ? html`<span class="ls-s"
                >${season.name} ·
                ${t(locale, `web.season.status.${season.status}` as MessageKey)}</span
              >`
            : ''
        }
      </div>
      <span class="ls-org">${t(locale, 'web.frame.by')} <span>${bar.org.name}</span></span>
    </div>
    <nav class="ls-tabs" aria-label="${bar.short}">
      <ul>
        ${tabs.map(
          ([key, label, href]) =>
            html`<li>
              <a href="${href}" ${bar.tab === key ? html`aria-current="page"` : ''}>${label}</a>
            </li>`,
        )}
      </ul>
    </nav>
  </div>`;
}

function crumbsOf(page: Page): Html | string {
  const list = page.crumbs ?? [];
  if (list.length === 0) return '';
  return html`<nav class="crumbs" aria-label="${'Ligo'}">
    <ol>
      <li><a href="/">Ligo</a></li>
      ${list.map(([label, href], index) =>
        href && index < list.length - 1
          ? html`<li><a href="${href}">${label}</a></li>`
          : html`<li aria-current="page">${label}</li>`,
      )}
    </ol>
  </nav>`;
}

export function layout(locale: Locale, page: Page, nav: Nav): Html {
  const color = page.league?.color ? safeColor(page.league.color) : null;
  const cols = page.side ? 'right' : 'wide';
  const version = nav.assets ? `?v=${nav.assets}` : '';
  // One value for every attribute: Prettier would put a space before an optional one.
  const rootAttributes = nav.theme
    ? html`lang="${locale}" data-theme="${nav.theme}"`
    : html`lang="${locale}"`;
  return html`<!doctype html>
    <html ${rootAttributes}>
      <head>
        <meta charset="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <meta name="color-scheme" content="light dark" />
        <title>${page.title} · ${t(locale, 'web.title')}</title>
        ${linkPreview(locale, page, nav, color)}
        <link rel="icon" type="image/svg+xml" href="${FAVICON}" />
        <link rel="stylesheet" href="/static/site.css${version}" />
        <script src="/static/htmx.min.js${version}" defer></script>
        <script src="/static/theme.js${version}" defer></script>
      </head>
      <body ${color ? html`style="--league-primary:${color}"` : ''}>
        ${topBar(locale, nav)} ${page.league ? leagueStrip(locale, page.league) : ''}
        <div class="wrap">
          ${crumbsOf(page)}
          <div class="cols cols-${cols}">
            <main id="main" class="main">${page.body}</main>
            ${page.side ? html`<aside class="side-r">${page.side}</aside>` : ''}
          </div>
        </div>
        <footer class="foot">
          <div class="foot-in">
            <div class="foot-ligo">
              <a class="brand-f" href="/"
                >${ligoMark(18)}<strong>${t(locale, 'web.title')}</strong></a
              ><span>${t(locale, 'web.footer')}</span>
            </div>
            <div class="faint">
              <a href="/patch-notes">${t(locale, 'patchNotes.title')}</a> ·
              ${t(locale, 'web.frame.timeZone')}
            </div>
          </div>
        </footer>
      </body>
    </html>`;
}

/** A panel of E: a head with its title and, on the right, a link or a note. */
export const panel = (title: string, content: Html | string, extra?: Html | string): Html =>
  html`<section class="panel">
    <div class="ph">
      <h2>${title}</h2>
      ${extra ? html`<div class="ph-x">${extra}</div>` : ''}
    </div>
    ${content}
  </section>`;

/** "13 janvier 2027": a calendar day (`YYYY-MM-DD`), the same in every time zone. */
export function longDate(locale: Locale, day: string, offsetDays = 0): string {
  const at = Date.parse(`${day}T00:00:00Z`) + offsetDays * 86_400_000;
  return new Intl.DateTimeFormat(locale === 'fr' ? 'fr-FR' : 'en-GB', {
    timeZone: 'UTC',
    dateStyle: 'long',
  }).format(at);
}

/** "jeu. 20 nov.", in the league's time zone: a day with no time set. */
export function formatDay(locale: Locale, at: number, timeZone: string): string {
  return new Intl.DateTimeFormat(locale === 'fr' ? 'fr-FR' : 'en-GB', {
    timeZone,
    weekday: 'short',
    day: 'numeric',
    month: 'short',
  }).format(at);
}

/** "jeu. 20 nov., 21:00", in the league's time zone. */
export function formatWhen(locale: Locale, at: number, timeZone: string): string {
  return new Intl.DateTimeFormat(locale === 'fr' ? 'fr-FR' : 'en-GB', {
    timeZone,
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  }).format(at);
}

const teamLink = (team: MatchLine['a']) =>
  team.slug ? html`<a href="/teams/${team.slug}">${team.name}</a>` : html`${team.name}`;

function resultText(locale: Locale, line: MatchLine, result: NonNullable<MatchResult>): Html {
  if (result.kind === 'forfeit') {
    const text =
      result.by === 'both'
        ? t(locale, 'web.match.forfeitBoth')
        : t(locale, 'web.match.forfeit', { team: line[result.by].name });
    return html`<span class="score">${text}</span>`;
  }
  return html`<span class="score">${result.a} – ${result.b}</span>`;
}

/** What stands where the score will be: the result, or the time and status. */
export function matchOutcome(locale: Locale, line: MatchLine, timeZone: string): Html {
  if (line.result) return resultText(locale, line, line.result);
  const status = t(locale, `web.match.status.${line.status}`);
  if (line.status !== 'scheduled') return html`<span class="muted">${status}</span>`;
  const when =
    line.scheduledAt === null
      ? t(locale, 'web.match.noTime')
      : formatWhen(locale, line.scheduledAt, timeZone);
  return html`<span class="muted">${when}</span>`;
}

/** One match in a list: both teams, a link to the match, and its outcome. */
export function matchItem(locale: Locale, line: MatchLine, timeZone: string): Html {
  return html`<li>
    <span
      >${teamLink(line.a)}
      <a class="muted" href="/matches/${line.id}">${t(locale, 'web.match.vs')}</a>
      ${teamLink(line.b)}</span
    >
    ${matchOutcome(locale, line, timeZone)}
  </li>`;
}

export function matchList(locale: Locale, lines: readonly MatchLine[], timeZone: string): Html {
  return html`<ul class="matches">
    ${lines.map((line) => matchItem(locale, line, timeZone))}
  </ul>`;
}

/** A hex colour from the database, checked again before it reaches a style attribute. */
export const safeColor = (color: string): string | null =>
  /^#[0-9a-fA-F]{6}$/.test(color) ? color : null;
