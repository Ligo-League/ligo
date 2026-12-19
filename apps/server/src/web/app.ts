import { createHash } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import { zonedDate, type FieldErrors } from '@ligo/core';
import { findClub, findLeague, findRoster, listLeagueMatches, schema, type Db } from '@ligo/db';
import { and, eq } from 'drizzle-orm';
import { Hono, type Context } from 'hono';
import { deleteCookie, getCookie, setCookie } from 'hono/cookie';
import { html } from 'hono/html';
import { TITLES, type Title } from '@ligo/titles';
import type { EvidenceStore } from '../assets/evidence-store.ts';
import type { ObjectStore } from '@ligo/storage';
import type { AssetStore } from '../assets/store.ts';
import type { DiscordGateway } from '../discord/gateway.ts';
import { announceReportDecision, announceRequestDecision } from '../discord/staff-decisions.ts';
import { t, type Locale, type MessageKey } from '../i18n/index.ts';
import { evidenceCompetition, openEvidence } from '../services/evidence.ts';
import { MOSS_MAX_BYTES, openMoss } from '../services/moss.ts';
import { uploadRoute } from './upload-route.ts';
import { replayApiRoutes, type ReplayApiDeps } from './replay-api.ts';
import { replayPageRoutes } from './replay-page.ts';
import { matchLineupRoutes } from './match-lineup.ts';
import { contentSecurityPolicy } from './csp.ts';
import type { UploaderFiles } from './uploader-bundle.ts';
import { gameProfileOf, saveGameProfile, type SaveProfileError } from '../services/game-profile.ts';
import { gamesInUse, homeGame, titlesInUse } from '../services/games.ts';
import { mapPictureFile } from '../services/game-maps.ts';
import { operatorIconFile } from '../services/operator-icons.ts';
import {
  fileRegistration,
  registrationForm,
  registrationStatus,
  type RegistrationClosed,
  type RegistrationFieldError,
} from '../services/registrations.ts';
import {
  countryChoices,
  loginPlayer,
  profileOf,
  setBirthDate,
  setNationality,
  setStatsConsent,
} from '../services/me.ts';
import { leagueChecklist, meChecklist } from '../services/checklist.ts';
import { helpLeagues } from '../services/help.ts';
import { listAccreditations } from '../services/accreditations.ts';
import type { PatchNote } from '../services/patch-notes.ts';
import { isLigoAdmin } from '../services/ligo-admin.ts';
import { rejectResult, validateResult } from '../services/reports.ts';
import { answerRequest } from '../services/requests.ts';
import { officialRoleOf, requireStaff } from '../services/permissions.ts';
import { publishRules, rulesPage } from '../services/rules.ts';
import { runsClub } from '../services/club-identity.ts';
import { aliasTarget } from '../services/slug-alias.ts';
import { clubPage, listLeagues, matchPage, seasonPage, teamPage } from '../services/site.ts';
import {
  findCompetitionById,
  findLegacyCompetition,
  type CompetitionKey,
} from '../services/competitions.ts';
import { competitionPath, TITLE_WORDS, titleOfWord } from '../services/paths.ts';
import { staffQueue } from '../services/staff-queue.ts';
import {
  GAME_COOKIE,
  STAFF_COOKIE,
  layout,
  longDate,
  THEME_COOKIE,
  themeOf,
  type Nav,
  type Page,
} from './layout.ts';
import { readLogo } from '../services/logos.ts';
import { bracketPageView } from './pages/bracket.ts';
import { cupPage } from '../services/cup-page.ts';
import { clubPageView } from './pages/club.ts';
import { errorPage, messagePage, notFoundPage } from './pages/errors.ts';
import { homePage } from './pages/home.ts';
import { matchFrame, matchPageView } from './pages/match.ts';
import { meTodoBox } from './pages/checklist.ts';
import { helpPage } from './pages/help.ts';
import { patchNotesPage } from './pages/patch-notes.ts';
import { ligoAdminRoutes } from './ligo-admin.ts';
import { ME_ERRORS, mePage, type MeFlash } from './pages/me.ts';
import { clubRoutes } from './clubs.ts';
import { accreditationRoutes } from './accreditations.ts';
import { matchCaptainRoutes } from './match-captain.ts';
import { matchStaffRoutes } from './match-staff.ts';
import { rehearsalRoutes } from './rehearsals.ts';
import { overlayRoutes } from './overlays.ts';
import { replayReviewRoutes } from './replay-review.ts';
import { staffSanctionsRoutes } from './staff-sanctions.ts';
import { leagueChannelsRoutes } from './league-channels.ts';
import { staffMercatoRoutes } from './staff-mercato.ts';
import { rosterMercatoRoutes } from './roster-mercato.ts';
import { isMercatoTeamError, mercatoTeamErrorKey } from './pages/roster-mercato.ts';
import { movesToDecide } from '../services/roster-move-apply.ts';
import { matchReportRoutes } from './match-report.ts';
import { matchTimeRoutes } from './match-time.ts';
import { catchUpRoutes } from './catch-up-refusal.ts';
import { pendingRefusals } from '../services/catch-up-refusals.ts';
import { vetoRoutes } from './veto.ts';
import { matchStatsRoutes } from './match-stats.ts';
import { adminPastResultsRoutes } from './admin-past-results.ts';
import { adminOrgRoutes } from './admin-orgs.ts';
import { ownedOrgs } from '../services/orgs.ts';
import { adminCompetitionRoutes } from './admin-competitions.ts';
import { adminSeasonRoutes, listOf } from './admin-seasons.ts';
import { adminImagesRoutes } from './admin-images.ts';
import { adminSyncRoutes } from './admin-sync.ts';
import { roleInviteRoutes } from './role-invites.ts';
import { pendingInvitesOf } from '../services/role-invites.ts';
import { playerRoutes } from './players.ts';
import { gameRounds, matchOperators } from '../services/rounds.ts';
import { matchScoreboard } from '../services/scoreboard.ts';
import { rosterRoutes } from './rosters.ts';
import { rostersOf } from '../services/rosters.ts';
import { teamHistoryRoutes } from './team-history.ts';
import { teamManageRoutes } from './team-manage.ts';
import { gameProfileForm, registerFormView, registrationView } from './pages/register.ts';
import { leagueServer, notOnServer, registrationsOf } from '../services/registration-players.ts';
import {
  adminCompetitions,
  discordSettings,
  saveDiscordSettings,
  type SaveDiscordError,
} from '../services/league-discord.ts';
import { discordSettingsPage, type DiscordFormValues } from './pages/league-discord.ts';
import {
  approveRegistration,
  registrationsToApprove,
  rejectRegistration,
} from '../services/registration-approval.ts';
import { setLineup, withdrawRegistration } from '../services/registration-lineup.ts';
import { rulesFormView, rulesPageView, type RulesFormValues } from './pages/rules.ts';
import { seasonPageView } from './pages/season.ts';
import { STAFF_VIEWS, staffPage, waitingCount } from './pages/staff.ts';
import { pastSeasons } from '../services/team-results.ts';
import { teamPageView } from './pages/team.ts';
import {
  createMemberCheck,
  staffScopes,
  webActor,
  type RoleReader,
  type WebUser,
} from './roles.ts';
import {
  checkCsrfToken,
  csrfToken,
  endSession,
  finishLogin,
  readSession,
  safeNext,
  startLogin,
  startSession,
  type LoginSettings,
  type Session,
} from './session.ts';

// The website (design doc section 7): server-rendered pages over the same services as the bot.
// Routes are thin: they read the request, call a service and render its answer.

/** Files the pages load, read once when the server starts. */
export interface StaticFiles {
  css: string;
  htmx: string;
  /** The registration form's "add a colour" button. */
  colors: string;
  /** The stat grid's paste from a spreadsheet. */
  statPaste: string;
  /** The OBS scenes' visual system and topographic background. */
  overlaysCss?: string;
  topo?: string;
  /** What a scene does by itself: its camera frames. */
  overlay?: string;
  /** The scenes' animations, on their beta addresses only. */
  overlayBeta?: string;
  /** The images page's copy and share buttons. */
  share?: string;
  /** The Ligo admin's uploads of the maps' videos. */
  mapVideo?: string;
  /** The light/dark switch in the top bar (M-65). */
  theme?: string;
  /** The fonts, map pictures and logo, by their path under `/static/` (`fonts/x.ttf`, `maps/bank.jpg`). */
  binaries?: ReadonlyMap<string, { type: string; data: Uint8Array }>;
}

export interface WebDeps {
  db: Db;
  /**
   * Where the OBS addresses on the broadcast page point, when not the public address: the
   * sandbox's plain-HTTP listener on this computer, since OBS refuses its own certificate.
   */
  overlayOrigin?: URL;
  assets: AssetStore;
  /** The server's copies of match evidence: shown to staff, never public. */
  evidence: EvidenceStore;
  locale: Locale;
  files: StaticFiles;
  logger: { error: (details: object, message: string) => void };
  /** Discord login; null leaves the site public only (no secrets in .env). */
  login: LoginSettings | null;
  /** League staff roles, asked of the bot. */
  roles: RoleReader;
  /** The bot's Discord: decisions taken here mark its posts in the staff queue. */
  gateway: DiscordGateway;
  /** The address that adds the bot to a server; null when the application is unknown. */
  botInstallUrl: string | null;
  /** Whether the bot is connected to Discord, for `/healthz`. */
  discordReady: () => boolean;
  /**
   * A reverse proxy (Caddy on the VPS) forwards the original scheme in X-Forwarded-Proto: the
   * request's own URL says `http`. Off by default; only for a server reachable through the proxy.
   */
  trustProxy?: boolean;
  /**
   * The server's own upload route (`PUT /storage/upload/:token`), for a machine without R2: the
   * secret that signs its tokens and the store it writes to. Null or absent: no route.
   */
  uploads?: { secret: string; store: ObjectStore } | null;
  /** The replay API's storage and parser build; null or absent: it answers 503. */
  replays?: ReplayApiDeps | null;
  /** The replay uploader's browser files, bundled at start; null or absent: no uploader. */
  uploader?: UploaderFiles | null;
  /** Ligo's patch notes, oldest first; none by default. */
  patchNotes?: readonly PatchNote[];
  now: () => number;
}

/** The scheme the visitor used: Caddy's forwarded one when trusted, else the request's own. */
function requestOrigin(url: URL, forwarded: string | undefined, trustProxy: boolean): string {
  // Several proxies append theirs: the first is the visitor's.
  const scheme = trustProxy ? forwarded?.split(',')[0]?.trim().toLowerCase() : undefined;
  return scheme === 'http' || scheme === 'https' ? `${scheme}://${url.host}` : url.origin;
}

/** The stylesheet next to this file, and htmx at the version pinned in package.json. */
export async function loadStaticFiles(): Promise<StaticFiles> {
  const [
    css,
    htmx,
    colors,
    statPaste,
    share,
    theme,
    overlaysCss,
    topo,
    overlay,
    overlayBeta,
    mapVideo,
  ] = await Promise.all([
    readFile(new URL('./static/site.css', import.meta.url), 'utf8'),
    readFile(new URL(import.meta.resolve('htmx.org/dist/htmx.min.js')), 'utf8'),
    readFile(new URL('./static/colors.js', import.meta.url), 'utf8'),
    readFile(new URL('./static/stat-paste.js', import.meta.url), 'utf8'),
    readFile(new URL('./static/share.js', import.meta.url), 'utf8'),
    readFile(new URL('./static/theme.js', import.meta.url), 'utf8'),
    readFile(new URL('./static/overlays.css', import.meta.url), 'utf8'),
    readFile(new URL('./static/topo.js', import.meta.url), 'utf8'),
    readFile(new URL('./static/overlay.js', import.meta.url), 'utf8'),
    readFile(new URL('./static/overlay-beta.js', import.meta.url), 'utf8'),
    readFile(new URL('./static/map-video.js', import.meta.url), 'utf8'),
  ]);
  const binaries = new Map<string, { type: string; data: Uint8Array }>();
  for (const [folder, type] of BINARY_FOLDERS) {
    const dir = new URL(`./static/${folder}/`, import.meta.url);
    for (const file of await readdir(dir)) {
      const extension = file.slice(file.lastIndexOf('.'));
      const fileType = type[extension];
      if (fileType)
        binaries.set(`${folder}/${file}`, {
          type: fileType,
          data: await readFile(new URL(file, dir)),
        });
    }
  }
  return {
    css,
    htmx,
    colors,
    statPaste,
    share,
    theme,
    overlaysCss,
    topo,
    overlay,
    overlayBeta,
    mapVideo,
    binaries,
  };
}

/** The folders of `static/` served as they are, and the types of their files. */
const BINARY_FOLDERS: [string, Record<string, string>][] = [
  ['fonts', { '.ttf': 'font/ttf' }],
  ['maps', { '.jpg': 'image/jpeg' }],
  // Ligo's logo as link previews show it (Discord and X read PNG, not SVG).
  ['brand', { '.png': 'image/png' }],
];

export interface Viewer extends WebUser {
  session: Session;
  csrf: string;
}

export type Env = { Variables: { viewer: Viewer | null } };

const LOGO_FILE = /^([a-z0-9][a-z0-9_-]{0,63})\.png$/;
const MATCH_ID = /^[1-9]\d{0,9}$/;
const ROW_ID = MATCH_ID;

// What a staff decision sends back to `/staff` with, read back from the address: anything else
// shows nothing.
const STAFF_DONE = [
  'validated',
  'rejected',
  'approved',
  'rejected_request',
  'registration_approved',
  'registration_rejected',
  'move_approved',
  'move_rejected',
  'accreditation_granted',
  'accreditation_revoked',
] as const;
const STAFF_ERRORS = [
  'match_not_found',
  'stale',
  'wrong_status',
  'not_found',
  'not_pending',
  'reason_required',
  'already_on_team',
  'not_on_team',
  'owner_cannot_leave',
  'role_full',
  'invalid_division',
  'reserved_elsewhere',
  'not_approvable',
  'discord_unavailable',
  'files_missing',
  'invalid_accreditation',
  'member_not_found',
  'player_not_found',
  'already_accredited',
  'accreditation_not_found',
] as const;
// What a filer's change sends back to the registration's page with; anything else shows nothing.
const REGISTRATION_DONE = ['lineup', 'withdrawn'] as const;
const REGISTRATION_ERRORS = [
  'lineup_locked',
  'captain_not_starter',
  'too_many_starters',
  'too_many_subs',
  'not_on_roster',
  'unavailable',
  'confirm',
] as const;

/** A path as the error log keeps it: an invitation's token is a secret and never written down. */
export const loggedPath = (path: string): string =>
  path.replace(/^\/(join|invite)\/([^/]*)\/[^/]+/, '/$1/$2/…');

const oneOf = <T extends string>(values: readonly T[], value: string | undefined): T | null =>
  values.find((candidate) => candidate === value) ?? null;

function registrationFlash(
  done: string | undefined,
  error: string | undefined,
): { error: boolean; key: MessageKey } | null {
  const doneKey = oneOf(REGISTRATION_DONE, done);
  if (doneKey) return { error: false, key: `web.registration.done.${doneKey}` };
  const errorKey = oneOf(REGISTRATION_ERRORS, error);
  return errorKey ? { error: true, key: `web.registration.error.${errorKey}` } : null;
}
// Pages show live data; static files change only with a release.
const STATIC_CACHE = 'public, max-age=3600';
export function createWebApp(deps: WebDeps): Hono<Env> {
  const { db, locale, login } = deps;
  const app = new Hono<Env>();
  // Before the session middleware: the signed token is the upload's whole permission.
  if (deps.uploads) {
    app.route('/', uploadRoute({ ...deps.uploads, now: deps.now, logger: deps.logger }));
  }

  /** What the header shows without asking the database: enough for the error page. */
  // In the stylesheet's and scripts' addresses: a deploy that changes them changes the address,
  // so no browser keeps last version's copy for the hour it may cache it.
  const assets = createHash('sha256')
    .update([deps.files.css, deps.files.htmx, deps.files.theme ?? ''].join('\0'))
    .digest('hex')
    .slice(0, 10);
  const plainNav = (c: Context<Env>): Nav => ({
    user: null,
    assets,
    login: login !== null,
    path: c.req.path,
    theme: themeOf(getCookie(c, THEME_COOKIE)),
    origin: requestOrigin(
      new URL(c.req.url),
      c.req.header('x-forwarded-proto'),
      deps.trustProxy ?? false,
    ),
  });
  const render = (
    c: Context<Env>,
    page: Page,
    status: 200 | 400 | 403 | 404 | 413 | 500 | 502 = 200,
  ) => {
    const viewer = c.get('viewer');
    const current = page.game ?? page.league?.title ?? titleOfWord(getCookie(c, GAME_COOKIE) ?? '');
    const nav: Nav = {
      ...plainNav(c),
      // Owners only: one query, no Discord call on every page. Staff reach the panel from /me
      // and /staff.
      user: viewer && {
        name: viewer.name,
        csrf: viewer.csrf,
        admin: ownedOrgs(db, viewer).length > 0,
        ligoAdmin: isLigoAdmin(viewer.discordUserId),
        staff: getCookie(c, STAFF_COOKIE) === '1',
      },
      games: titlesInUse(db).map((title) => ({
        title,
        href: `/${TITLE_WORDS[title]}`,
        current: title === current,
      })),
    };
    return c.html(layout(locale, page, nav), status);
  };
  // The Staff link's hint (STAFF_COOKIE): kept a month, from what Discord just said.
  const rememberStaff = (c: Context<Env>, staff: boolean) => {
    if (!staff) {
      if (getCookie(c, STAFF_COOKIE) !== undefined) deleteCookie(c, STAFF_COOKIE, { path: '/' });
      return;
    }
    setCookie(c, STAFF_COOKIE, '1', {
      path: '/',
      maxAge: 30 * 24 * 3600,
      httpOnly: true,
      sameSite: 'Lax',
      secure: new URL(c.req.url).protocol === 'https:',
    });
  };
  const notFound = (c: Context<Env>) => render(c, notFoundPage(locale), 404);
  const message = (
    c: Context<Env>,
    status: 400 | 403 | 502,
    title: Parameters<typeof t>[1],
    text: Parameters<typeof t>[1],
  ) => render(c, messagePage(locale, t(locale, title), t(locale, text)), status);
  const forbidden = (c: Context<Env>) =>
    message(c, 403, 'web.forbidden.title', 'web.forbidden.body');
  // A form whose token no longer matches: not a matter of access, so its own words.
  const staleForm = (c: Context<Env>) => message(c, 403, 'web.csrf.title', 'web.csrf.body');

  app.use(async (c, next) => {
    await next();
    c.header('X-Content-Type-Options', 'nosniff');
    c.header('X-Frame-Options', 'DENY');
    c.header('Referrer-Policy', 'same-origin');
    // A page that needs more (the replay uploader) sets its own.
    if (!c.res.headers.has('Content-Security-Policy')) {
      c.header('Content-Security-Policy', contentSecurityPolicy());
    }
  });

  // Docker's health check, from inside the container: before the one-address rule, which would
  // send `127.0.0.1:3000` elsewhere. Says only whether the database and Discord answer.
  app.get('/healthz', (c) => {
    let database: boolean;
    try {
      database = db.$client.prepare('SELECT 1').get() !== undefined;
    } catch {
      database = false;
    }
    const discord = deps.discordReady();
    const up = database && discord;
    c.header('Cache-Control', 'no-store');
    return c.json({ status: up ? 'ok' : 'unavailable', database, discord }, up ? 200 : 503);
  });

  // With login on, one address only: cookies and the origin check belong to PUBLIC_URL, so
  // `127.0.0.1:3000` goes to `localhost:3000`.
  app.use(async (c, next) => {
    if (!login) return next();
    const url = new URL(c.req.url);
    const origin = requestOrigin(url, c.req.header('x-forwarded-proto'), deps.trustProxy ?? false);
    if (origin === login.publicUrl.origin) return next();
    // The sandbox's OBS listener, which serves only overlays and their pictures (never set in
    // production): OBS refuses the sandbox's certificate, so it must not be sent to it.
    if (deps.overlayOrigin && origin === deps.overlayOrigin.origin) return next();
    if (c.req.method !== 'GET' && c.req.method !== 'HEAD') return forbidden(c);
    return c.redirect(new URL(url.pathname + url.search, login.publicUrl).href, 308);
  });

  // A renamed team's or club's old address leads to its new one for a while (slug_alias).
  // Found, not moved: the old slug may go to another team, so no browser keeps the redirect.
  for (const [folder, entity] of [
    ['teams', 'team'],
    ['clubs', 'club'],
  ] as const) {
    app.use(`/${folder}/:slug/*`, async (c, next) => {
      if (c.req.method !== 'GET' && c.req.method !== 'HEAD') return next();
      const slug = c.req.param('slug');
      const live = entity === 'team' ? findRoster(db, { slug }) : findClub(db, slug);
      if (live) return next();
      const target = aliasTarget(db, entity, slug, deps.now());
      if (target === null) return next();
      const url = new URL(c.req.url);
      const rest = url.pathname.split('/').slice(3).join('/');
      return c.redirect(`/${folder}/${target}${rest === '' ? '' : `/${rest}`}${url.search}`, 302);
    });
  }

  // Who is looking: re-read from the database on every request.
  app.use(async (c, next) => {
    c.set('viewer', null);
    const session = login && (await readSession(c, login, deps.now()));
    const found =
      login && session
        ? db
            .select({
              id: schema.player.id,
              name: schema.player.displayName,
              discordUserId: schema.player.discordUserId,
            })
            .from(schema.player)
            .where(eq(schema.player.id, session.playerId))
            .get()
        : undefined;
    if (login && session && found) {
      c.set('viewer', {
        playerId: found.id,
        name: found.name,
        discordUserId: found.discordUserId,
        session,
        csrf: csrfToken(login, session),
      });
    }
    return next();
  });

  /**
   * Every POST: from this site (its Origin, or Sec-Fetch-Site for browsers that send none),
   * by a logged-in user, with the token of their session. Returns the form, or the refusal.
   */
  const guard = async (
    c: Context<Env>,
  ): Promise<{ viewer: Viewer; form: Record<string, unknown> } | Response> => {
    const viewer = c.get('viewer');
    if (!login) return notFound(c);
    const origin = c.req.header('origin');
    const sameSite =
      origin === undefined
        ? c.req.header('sec-fetch-site') === 'same-origin'
        : origin === login.publicUrl.origin;
    if (!sameSite || !viewer) return forbidden(c);
    const form = await c.req.parseBody();
    if (!checkCsrfToken(login, viewer.session, form._csrf)) return staleForm(c);
    return { viewer, form };
  };

  app.get('/static/site.css', (c) =>
    c.body(deps.files.css, 200, {
      'Content-Type': 'text/css; charset=utf-8',
      'Cache-Control': STATIC_CACHE,
    }),
  );
  app.get('/static/htmx.min.js', (c) =>
    c.body(deps.files.htmx, 200, {
      'Content-Type': 'text/javascript; charset=utf-8',
      'Cache-Control': STATIC_CACHE,
    }),
  );
  app.get('/static/colors.js', (c) =>
    c.body(deps.files.colors, 200, {
      'Content-Type': 'text/javascript; charset=utf-8',
      'Cache-Control': STATIC_CACHE,
    }),
  );
  app.get('/static/theme.js', (c) =>
    c.body(deps.files.theme ?? '', 200, {
      'Content-Type': 'text/javascript; charset=utf-8',
      'Cache-Control': STATIC_CACHE,
    }),
  );
  app.get('/static/stat-paste.js', (c) =>
    c.body(deps.files.statPaste, 200, {
      'Content-Type': 'text/javascript; charset=utf-8',
      'Cache-Control': STATIC_CACHE,
    }),
  );
  // The copy buttons of the images page and of the broadcast page's OBS addresses.
  app.get('/static/share.js', (c) =>
    c.body(deps.files.share ?? '', 200, {
      'Content-Type': 'text/javascript; charset=utf-8',
      'Cache-Control': STATIC_CACHE,
    }),
  );
  app.get('/static/overlays.css', (c) =>
    c.body(deps.files.overlaysCss ?? '', 200, {
      'Content-Type': 'text/css; charset=utf-8',
      'Cache-Control': STATIC_CACHE,
    }),
  );
  app.get('/static/topo.js', (c) =>
    c.body(deps.files.topo ?? '', 200, {
      'Content-Type': 'text/javascript; charset=utf-8',
      'Cache-Control': STATIC_CACHE,
    }),
  );
  app.get('/static/overlay.js', (c) =>
    c.body(deps.files.overlay ?? '', 200, {
      'Content-Type': 'text/javascript; charset=utf-8',
      'Cache-Control': STATIC_CACHE,
    }),
  );
  app.get('/static/overlay-beta.js', (c) =>
    c.body(deps.files.overlayBeta ?? '', 200, {
      'Content-Type': 'text/javascript; charset=utf-8',
      'Cache-Control': STATIC_CACHE,
    }),
  );
  app.get('/static/map-video.js', (c) =>
    c.body(deps.files.mapVideo ?? '', 200, {
      'Content-Type': 'text/javascript; charset=utf-8',
      'Cache-Control': STATIC_CACHE,
    }),
  );
  app.get('/static/:folder{fonts|maps|brand}/:file', (c) => {
    const file = deps.files.binaries?.get(`${c.req.param('folder')}/${c.req.param('file')}`);
    if (!file) return notFound(c);
    return c.body(new Uint8Array(file.data), 200, {
      'Content-Type': file.type,
      'Cache-Control': 'public, max-age=604800',
    });
  });
  // A map's picture the Ligo admin uploaded (`/admin/ligo/games/:title`). Named by its content,
  // it never changes under its address; only a picture a map shows is served.
  app.get('/static/maps/:title/:file', async (c) => {
    const title = TITLES.find((candidate) => candidate === c.req.param('title'));
    if (!title) return notFound(c);
    const picture = await mapPictureFile(db, deps.evidence, title, c.req.param('file'));
    if (!picture) return notFound(c);
    return c.body(new Uint8Array(picture.data), 200, {
      'Content-Type': picture.type,
      'Cache-Control': 'public, max-age=31536000, immutable',
    });
  });
  // An operator's icon the Ligo admin uploaded, served the same way.
  app.get('/static/operators/:title/:file', async (c) => {
    const title = TITLES.find((candidate) => candidate === c.req.param('title'));
    if (!title) return notFound(c);
    const icon = await operatorIconFile(db, deps.evidence, title, c.req.param('file'));
    if (!icon) return notFound(c);
    return c.body(new Uint8Array(icon.data), 200, {
      'Content-Type': icon.type,
      'Cache-Control': 'public, max-age=31536000, immutable',
    });
  });
  // An operator's large picture, for the stream's MVP scenes.
  app.get('/static/operator-art/:title/:file', async (c) => {
    const title = TITLES.find((candidate) => candidate === c.req.param('title'));
    if (!title) return notFound(c);
    const art = await operatorIconFile(db, deps.evidence, title, c.req.param('file'), 'art');
    if (!art) return notFound(c);
    return c.body(new Uint8Array(art.data), 200, {
      'Content-Type': art.type,
      'Cache-Control': 'public, max-age=31536000, immutable',
    });
  });
  // A logo for one look's background (M-65): its team's or club's version for it, or else the
  // logo itself, adapted if it would vanish there. Pages carry both without knowing which it is.
  for (const look of ['light', 'dark'] as const) {
    app.get(`/logos/${look}/:file`, async (c) => {
      const name = LOGO_FILE.exec(c.req.param('file'))?.[1];
      const image = name ? await readLogo(deps.assets, `logos/${name}.png`, look, db) : null;
      if (!image) return notFound(c);
      return c.body(new Uint8Array(image.data), 200, {
        'Content-Type': image.type,
        'Cache-Control': STATIC_CACHE,
      });
    });
  }
  app.get('/logos/:file', async (c) => {
    const name = LOGO_FILE.exec(c.req.param('file'))?.[1];
    const image = name ? await deps.assets.read(`logos/${name}.png`) : null;
    if (!image) return notFound(c);
    return c.body(new Uint8Array(image.data), 200, {
      'Content-Type': image.type,
      'Cache-Control': STATIC_CACHE,
    });
  });

  // -------------------------------------------------------------------------------------------
  // Public pages

  /**
   * One game's competitions (design doc section 7): `/` on the game chosen last, else a running
   * one; `/r6`, `/valorant` on theirs, remembered for the next visit.
   */
  const gameHome = (c: Context<Env>, chosen: Title | null, remember: boolean) => {
    const all = listLeagues(db);
    const isRunning = (season: { status: string }) =>
      season.status === 'active' || season.status === 'cup';
    const titles = titlesInUse(db);
    const title = remember
      ? chosen
      : homeGame(
          titles,
          (game) =>
            all.some(
              (league) => league.competition.title === game && league.seasons.some(isRunning),
            ),
          chosen,
        );
    const leagues = all.filter((league) => title === null || league.competition.title === title);
    // The game's first competition with a running season, shown on its home.
    const first = leagues.find((league) => league.seasons.some(isRunning));
    const running = first?.seasons.find(isRunning);
    const [, orgSlug = '', compSlug = ''] = first?.competition.path.split('/') ?? [];
    const featured =
      first && running
        ? seasonPage(db, { org: orgSlug, competition: compSlug }, running.slug)
        : null;
    if (remember && title !== null) {
      // A convenience of this browser only: which tab `/` opens on.
      setCookie(c, GAME_COOKIE, TITLE_WORDS[title], {
        path: '/',
        maxAge: 365 * 24 * 3600,
        sameSite: 'Lax',
        secure: new URL(c.req.url).protocol === 'https:',
      });
    }
    return render(
      c,
      homePage(
        locale,
        leagues,
        featured?.ok ? featured : null,
        title === null ? null : { titles, current: title },
      ),
    );
  };
  app.get('/', (c) => gameHome(c, titleOfWord(getCookie(c, GAME_COOKIE) ?? ''), false));
  // Only the game words no organisation may take (`RESERVED_ORG_SLUGS`), one exact path each.
  for (const word of ['r6', 'valorant', 'rocket-league']) {
    app.get(`/${word}`, (c) => gameHome(c, titleOfWord(word), true));
  }

  // The help page (M-58), before the organisation routes, which would read it as one.
  app.get('/help', (c) => render(c, helpPage(locale, helpLeagues(db))));
  app.get('/patch-notes', (c) => render(c, patchNotesPage(locale, deps.patchNotes ?? [])));

  // -------------------------------------------------------------------------------------------
  // The addresses before the move to `/:org/:competition` (phase 3f-5): links already shared keep
  // working, and lead to the new address for good. Registered before the competition routes,
  // which would otherwise read `c` as an organisation.
  app.get('/c/:competition/*', (c) => {
    const slug = c.req.param('competition');
    const found = findLegacyCompetition(db, slug);
    if (!found) return notFound(c);
    const url = new URL(c.req.url);
    return c.redirect(found.path + url.pathname.slice(`/c/${slug}`.length) + url.search, 301);
  });

  // MLB Group's addresses before its name's typo was fixed (migration 0026): `/mbl-group/...`.
  app.get('/mbl-group/*', (c) => {
    const url = new URL(c.req.url);
    return c.redirect(`/mlb-group${url.pathname.slice('/mbl-group'.length)}${url.search}`, 301);
  });

  replayApiRoutes(app, { deps, render, notFound, forbidden, guard });
  const replayPage = replayPageRoutes(app, { deps, render, notFound, forbidden, guard });

  // Before the competition routes, which would read `/admin/x` and `/orgs/new` as one.
  ligoAdminRoutes(app, { deps, render, notFound, guard });
  adminOrgRoutes(app, { deps, render, notFound, forbidden, guard });
  adminCompetitionRoutes(app, { deps, render, notFound, forbidden, guard });
  adminSeasonRoutes(app, { deps, render, notFound, forbidden, guard });
  adminSyncRoutes(app, { deps, render, notFound, forbidden, guard });
  adminImagesRoutes(app, { deps, render, notFound, forbidden, guard });
  adminPastResultsRoutes(app, { deps, render, notFound, forbidden, guard });
  playerRoutes(app, { deps, render, notFound });

  // A competition's pages live under its organisation, `/:org/:competition` (design doc section
  // 7). Each of these routes ends in a word no other route uses in that place; the season page,
  // `/:org/:competition/:season`, matches any third word, so it is registered last of all.
  const keyOf = (c: Context<Env>): CompetitionKey => ({
    org: c.req.param('org') ?? '',
    competition: c.req.param('competition') ?? '',
  });

  // The rulebook.

  /** The viewer as staff of this competition, asked of Discord now; null for anyone else. */
  const staffOf = async (viewer: Viewer | null, competitionId: number) => {
    if (!login || !viewer) return null;
    const actor = await webActor(db, deps.roles, viewer, competitionId, deps.now());
    const staff = actor && requireStaff(db, actor);
    return staff?.ok && staff.league.competition.id === competitionId ? actor : null;
  };
  const showRules = async (c: Context<Env>, versionId: number | null) => {
    const now = deps.now();
    const page = rulesPage(db, keyOf(c), now, versionId);
    if (!page.ok) return notFound(c);
    const canPublish = (await staffOf(c.get('viewer'), page.competition.id)) !== null;
    return render(c, rulesPageView(locale, page, { now, canPublish }));
  };
  // The league's Discord server, for whoever may manage it (maintainer, 15 November 2026).
  const showDiscord = async (
    c: Context<Env>,
    viewer: Viewer,
    chosen: string | null,
    state: { values?: DiscordFormValues; error?: SaveDiscordError },
  ) => {
    const user = { playerId: viewer.playerId, discordUserId: viewer.discordUserId };
    const data = await discordSettings(db, deps.gateway, user, keyOf(c), chosen);
    if (!data.ok) {
      if (data.error === 'not_found') return notFound(c);
      if (data.error === 'not_admin') return forbidden(c);
      return message(c, 502, 'web.discord.unavailable.title', 'web.discord.unavailable.body');
    }
    const current = data.chosen?.id === data.current?.guildId ? data.current : null;
    const flash: { error: boolean; key: MessageKey } | null = state.error
      ? { error: true, key: `web.discord.error.${state.error}` }
      : c.req.query('saved') === '1'
        ? { error: false, key: 'web.discord.saved' }
        : null;
    c.header('Cache-Control', 'no-store');
    return render(
      c,
      discordSettingsPage(locale, data, {
        csrf: viewer.csrf,
        installUrl: deps.botInstallUrl,
        values: state.values ?? {
          staffRoleId: current?.staffRoleId ?? '',
          inviteUrl: current?.inviteUrl ?? '',
          // Role IDs belong to a server: on another one, staff choose them again.
          matchChannelRoleIds: current?.matchChannelRoleIds ?? [],
        },
        flash,
      }),
      state.error ? 400 : 200,
    );
  };
  app.get('/:org/:competition/discord', async (c) => {
    if (!login) return notFound(c);
    const viewer = c.get('viewer');
    if (!viewer) return c.redirect(`/auth/login?next=${encodeURIComponent(c.req.path)}`, 303);
    return showDiscord(c, viewer, c.req.query('server') ?? null, {});
  });
  app.post('/:org/:competition/discord', async (c) => {
    const guarded = await guard(c);
    if (guarded instanceof Response) return guarded;
    const { viewer, form } = guarded;
    const text = (key: string) => (typeof form[key] === 'string' ? form[key] : '');
    const change = {
      guildId: text('guild_id'),
      staffRoleId: text('staff_role'),
      inviteUrl: text('invite_url'),
      matchChannelRoleIds: listOf(form['match_channel_roles[]']),
    };
    const key = keyOf(c);
    const user = { playerId: viewer.playerId, discordUserId: viewer.discordUserId };
    const reply = await saveDiscordSettings(db, deps.gateway, user, key, change, deps.now());
    if (reply.ok) {
      return c.redirect(`${competitionPath(key.org, key.competition)}/discord?saved=1`, 303);
    }
    if (reply.error === 'not_found') return notFound(c);
    if (reply.error === 'not_admin') return forbidden(c);
    return showDiscord(c, viewer, change.guildId, {
      values: change,
      error: reply.error,
    });
  });

  app.get('/:org/:competition/rules', (c) => showRules(c, null));
  app.get('/:org/:competition/rules/new', async (c) => {
    if (!login) return notFound(c);
    const page = rulesPage(db, keyOf(c), deps.now());
    if (!page.ok) return notFound(c);
    const viewer = c.get('viewer');
    if (!viewer) return c.redirect(`/auth/login?next=${encodeURIComponent(c.req.path)}`, 303);
    if (!(await staffOf(viewer, page.competition.id))) return forbidden(c);
    const values: RulesFormValues = {
      // The version in force is the starting point: staff change what changed.
      version: '',
      markdown: page.shown?.markdown ?? '',
      effectiveOn: zonedDate(deps.now(), page.competition.timeZone).date,
      votedOn: '',
    };
    c.header('Cache-Control', 'no-store');
    return render(
      c,
      rulesFormView(locale, page.competition, { values, error: null, csrf: viewer.csrf }),
    );
  });
  app.get('/:org/:competition/rules/:id', (c) => {
    const id = c.req.param('id');
    return ROW_ID.test(id) ? showRules(c, Number(id)) : notFound(c);
  });
  app.post('/:org/:competition/rules', async (c) => {
    const guarded = await guard(c);
    if (guarded instanceof Response) return guarded;
    const { viewer, form } = guarded;
    const page = rulesPage(db, keyOf(c), deps.now());
    if (!page.ok) return notFound(c);
    const actor = await staffOf(viewer, page.competition.id);
    if (!actor) return forbidden(c);
    const text = (key: string) => (typeof form[key] === 'string' ? form[key] : '');
    const values: RulesFormValues = {
      version: text('version'),
      // Browsers send line breaks in a form as CRLF.
      markdown: text('markdown').replaceAll('\r\n', '\n'),
      effectiveOn: text('effective_on'),
      votedOn: text('voted_on'),
    };
    const reply = publishRules(
      db,
      actor,
      {
        competitionId: page.competition.id,
        version: values.version,
        markdown: values.markdown,
        effectiveOn: values.effectiveOn,
        votedOn: values.votedOn === '' ? null : values.votedOn,
      },
      deps.now(),
    );
    if (!reply.ok) {
      if (reply.error === 'not_staff' || reply.error === 'not_linked') return forbidden(c);
      c.header('Cache-Control', 'no-store');
      return render(
        c,
        rulesFormView(locale, page.competition, { values, error: reply.error, csrf: viewer.csrf }),
        400,
      );
    }
    return c.redirect(`${page.competition.path}/rules/${String(reply.id)}`, 303);
  });

  // -------------------------------------------------------------------------------------------
  // Registration (phase 3d-4a).

  const registrationClosed = (c: Context<Env>, closed: RegistrationClosed) => {
    if (closed.error === 'past_deadline') {
      return render(
        c,
        messagePage(
          locale,
          t(locale, 'web.register.pastDeadline.title'),
          t(locale, 'web.register.pastDeadline.body', { date: longDate(locale, closed.closedOn) }),
        ),
      );
    }
    const { error } = closed;
    return error === 'not_found'
      ? notFound(c)
      : error === 'closed'
        ? render(
            c,
            messagePage(
              locale,
              t(locale, 'web.register.closed.title'),
              t(locale, 'web.register.closed.body'),
            ),
          )
        : render(
            c,
            messagePage(
              locale,
              t(locale, 'web.register.noRules.title'),
              t(locale, 'web.register.noRules.body'),
            ),
          );
  };

  app.get('/:org/:competition/register', (c) => {
    if (!login) return notFound(c);
    const viewer = c.get('viewer');
    if (!viewer) return c.redirect(`/auth/login?next=${encodeURIComponent(c.req.path)}`, 303);
    const form = registrationForm(db, keyOf(c), viewer.playerId, deps.now());
    if (!form.ok) return registrationClosed(c, form);
    c.header('Cache-Control', 'no-store');
    return render(c, registerFormView(locale, form, { teamId: '', errors: [], csrf: viewer.csrf }));
  });

  app.post('/:org/:competition/register', async (c) => {
    const guarded = await guard(c);
    if (guarded instanceof Response) return guarded;
    const { viewer, form } = guarded;
    const key = keyOf(c);
    const text = (name: string) => (typeof form[name] === 'string' ? form[name] : '');
    const reply = fileRegistration(
      db,
      viewer.playerId,
      key,
      {
        teamId: ROW_ID.test(text('team')) ? Number(text('team')) : -1,
        rulesVersionId: Number(text('rules_version')),
        rulesAccepted: text('rules_accepted') === '1',
      },
      deps.now(),
    );
    if (reply.ok) return c.redirect(`/registrations/${String(reply.id)}`, 303);
    if (!('errors' in reply)) return registrationClosed(c, reply);
    const again = registrationForm(db, key, viewer.playerId, deps.now());
    if (!again.ok) return registrationClosed(c, again);
    c.header('Cache-Control', 'no-store');
    return render(
      c,
      registerFormView(locale, again, {
        teamId: text('team'),
        errors: reply.errors satisfies FieldErrors<RegistrationFieldError>,
        csrf: viewer.csrf,
      }),
      400,
    );
  });

  // Asked of the bot on every visit: a player who just joined the league's server counts at once.
  const memberOf = createMemberCheck(deps.gateway);
  app.get('/registrations/:id', async (c) => {
    if (!login) return notFound(c);
    const viewer = c.get('viewer');
    if (!viewer) return c.redirect(`/auth/login?next=${encodeURIComponent(c.req.path)}`, 303);
    const id = c.req.param('id');
    const status = ROW_ID.test(id)
      ? registrationStatus(db, viewer.playerId, Number(id), deps.now())
      : null;
    if (!status?.ok) return notFound(c);
    const competitionRow = db
      .select({ scheduling: schema.competition.schedulingJson })
      .from(schema.competition)
      .where(eq(schema.competition.id, status.competition.id))
      .get();
    // The roster's officials' page, about other players: kept by no cache.
    c.header('Cache-Control', 'no-store');
    const offServer =
      status.status === 'pending'
        ? await notOnServer(
            db,
            memberOf,
            status.competition.id,
            status.players.map((entry) => entry.playerId),
          )
        : [];
    return render(
      c,
      registrationView(locale, status, {
        notOnServer: offServer,
        serverInvite: leagueServer(db, status.competition.id)?.inviteUrl ?? null,
        timeZone: competitionRow?.scheduling.time_zone ?? 'Europe/Paris',
        csrf: viewer.csrf,
        flash: registrationFlash(c.req.query('done'), c.req.query('error')),
      }),
    );
  });

  // The officials' changes to the registration: each answer goes back to its page.
  const backToRegistration = (
    c: Context<Env>,
    id: string,
    reply: { ok: true } | { ok: false; error: string },
    done: (typeof REGISTRATION_DONE)[number],
  ) => {
    if (reply.ok) return c.redirect(`/registrations/${id}?done=${done}`, 303);
    if (reply.error === 'not_found') return notFound(c);
    return c.redirect(`/registrations/${id}?error=${reply.error}`, 303);
  };
  app.post('/registrations/:id/lineup', async (c) => {
    const guarded = await guard(c);
    if (guarded instanceof Response) return guarded;
    const { viewer, form } = guarded;
    const id = c.req.param('id');
    if (!ROW_ID.test(id)) return notFound(c);
    const roles = new Map<number, 'player' | 'sub'>();
    for (const [key, value] of Object.entries(form)) {
      const playerId = /^role_([1-9]\d{0,9})$/.exec(key)?.[1];
      if (playerId && (value === 'player' || value === 'sub')) roles.set(Number(playerId), value);
    }
    const captain = typeof form.captain === 'string' && ROW_ID.test(form.captain);
    const reply = setLineup(
      db,
      viewer.playerId,
      Number(id),
      { roles, captainId: captain ? Number(form.captain) : null },
      deps.now(),
    );
    return backToRegistration(c, id, reply, 'lineup');
  });
  app.post('/registrations/:id/withdraw', async (c) => {
    const guarded = await guard(c);
    if (guarded instanceof Response) return guarded;
    const id = c.req.param('id');
    if (!ROW_ID.test(id)) return notFound(c);
    // Checked first, so another member learns nothing from the confirmation's answer.
    const status = registrationStatus(db, guarded.viewer.playerId, Number(id), deps.now());
    if (!status.ok) return notFound(c);
    const reply =
      guarded.form.confirm === '1'
        ? withdrawRegistration(db, guarded.viewer.playerId, Number(id), deps.now())
        : { ok: false as const, error: 'confirm' };
    return backToRegistration(c, id, reply, 'withdrawn');
  });

  app.get('/teams/:slug', (c) => {
    const page = teamPage(db, c.req.param('slug'));
    if (!page.ok) return notFound(c);
    // The way to the team's settings, for its owner and managers; the settings check again.
    const viewer = c.get('viewer');
    const role = viewer ? officialRoleOf(db, viewer.playerId, page.team.id) : null;
    const canManage = role === 'owner' || role === 'club_manager' || role === 'manager';
    const past = pastSeasons(db, { teamId: page.team.id, slug: page.team.slug });
    return render(c, teamPageView(locale, page, past, { canManage }));
  });
  // Before `/clubs/:slug`, which would read "new" as a club's name.
  clubRoutes(app, { deps, render, notFound, forbidden, guard });
  app.get('/clubs/:slug', (c) => {
    const page = clubPage(db, c.req.param('slug'));
    if (!page.ok) return notFound(c);
    // The way to the club's settings, for its owner and managers; the settings check again.
    const viewer = c.get('viewer');
    const canManage = viewer !== null && runsClub(db, viewer.playerId, page.club.id);
    return render(c, clubPageView(locale, page, { canManage }));
  });
  const matchTime = matchTimeRoutes(app, { deps, render, notFound, forbidden, guard });
  const catchUp = catchUpRoutes(app, { deps, render, notFound, forbidden, guard });
  const matchReport = matchReportRoutes(app, { deps, render, notFound, forbidden, guard });
  const veto = vetoRoutes(app, { deps, render, notFound, forbidden, guard });
  const matchCaptain = matchCaptainRoutes(app, { deps, render, notFound, forbidden, guard });
  replayReviewRoutes(app, { deps, render, notFound, forbidden, guard });
  const matchStaff = matchStaffRoutes(app, { deps, render, notFound, forbidden, guard });
  rehearsalRoutes(app, { deps, render, notFound, forbidden, guard });
  accreditationRoutes(app, { deps, render, notFound, forbidden, guard });
  overlayRoutes(app, deps);
  const matchLineup = matchLineupRoutes(app, { deps, render, notFound, forbidden, guard });
  const matchStats = matchStatsRoutes(app, { deps, render, notFound, forbidden, guard });
  staffSanctionsRoutes(app, { deps, render, notFound, forbidden, guard });
  leagueChannelsRoutes(app, { deps, render, notFound, forbidden, guard });
  staffMercatoRoutes(app, { deps, render, notFound, forbidden, guard });
  rosterRoutes(app, { deps, render, notFound, forbidden, guard });
  // A match's tabs (maintainer, 14 December 2026): the summary with what the viewer's team may
  // do, each map's scoreboard and rounds, and the staff's tab for its staff.
  const matchOf = (c: Context<Env>) => {
    const id = c.req.param('id') ?? '';
    const page = MATCH_ID.test(id) ? matchPage(db, Number(id)) : null;
    return page?.ok ? page : null;
  };
  app.get('/matches/:id', async (c) => {
    const page = matchOf(c);
    if (!page) return notFound(c);
    const id = page.match.id;
    const role = await matchStaff.role(c, id);
    // What the viewer's own team may do: the page is then theirs, kept by no shared cache.
    const panels = [
      veto.link(c, id),
      await matchStats.link(c, id),
      await replayPage.link(c, id),
      await matchLineup.panel(c, id),
      await matchReport.panel(c, id),
      await matchTime.panel(c, id),
      await catchUp.panel(c, id),
      matchCaptain.panel(c, id),
      // Commentators keep their way to the broadcast page here; staff have their own tab.
      role === 'commentator' ? await matchStaff.panel(c, id) : '',
    ].filter((panel) => panel !== '');
    if (panels.length > 0 || role !== null) c.header('Cache-Control', 'private, no-store');
    const view = matchPageView(locale, page, {
      tab: { kind: 'summary' },
      panels,
      operators: matchOperators(db, id),
      staff: role === 'staff',
    });
    return view ? render(c, view) : notFound(c);
  });
  const mapTab = (view: 'scoreboard' | 'rounds') => async (c: Context<Env>) => {
    const page = matchOf(c);
    const n = Number(c.req.param('n'));
    const round = c.req.param('r');
    if (!page || !Number.isInteger(n)) return notFound(c);
    const role = await matchStaff.role(c, page.match.id);
    if (role !== null) c.header('Cache-Control', 'private, no-store');
    const shown = matchPageView(locale, page, {
      tab: { kind: 'map', n, view, ...(round === undefined ? {} : { round: Number(round) }) },
      ...(view === 'rounds'
        ? { rounds: gameRounds(db, page.match.id, n) }
        : { scoreboard: matchScoreboard(db, page.match.id) }),
      staff: role === 'staff',
    });
    return shown ? render(c, shown) : notFound(c);
  };
  app.get('/matches/:id/map/:n{[1-9]}', mapTab('scoreboard'));
  app.get('/matches/:id/map/:n{[1-9]}/rounds', mapTab('rounds'));
  // One round of the map, opened under the strip (maintainer, 14 December 2026).
  app.get('/matches/:id/map/:n{[1-9]}/rounds/:r{[1-9][0-9]?}', mapTab('rounds'));
  app.get('/matches/:id/staff', async (c) => {
    const page = matchOf(c);
    if (!page) return notFound(c);
    const viewer = c.get('viewer');
    if (!viewer) return c.redirect(`/auth/login?next=${encodeURIComponent(c.req.path)}`, 303);
    if ((await matchStaff.role(c, page.match.id)) !== 'staff') return forbidden(c);
    c.header('Cache-Control', 'private, no-store');
    const panel = await matchStaff.panel(c, page.match.id);
    return render(c, matchFrame(locale, page, { kind: 'staff' }, panel, { staff: true }));
  });

  // -------------------------------------------------------------------------------------------
  // Discord login

  app.get('/auth/login', async (c) => {
    if (!login) return notFound(c);
    const state = await startLogin(c, login, safeNext(c.req.query('next')));
    return c.redirect(login.oauth.authorizeUrl(state), 302);
  });

  app.get('/auth/callback', async (c) => {
    if (!login) return notFound(c);
    const next = await finishLogin(c, login, c.req.query('state') ?? '');
    if (c.req.query('error') !== undefined) {
      return message(c, 400, 'web.auth.cancelled.title', 'web.auth.cancelled.body');
    }
    const code = c.req.query('code');
    if (next === null || !code) {
      return message(c, 400, 'web.auth.failed.title', 'web.auth.failed.body');
    }
    let user;
    try {
      user = await login.oauth.userFor(code);
    } catch (error) {
      // The error names the step only; the code and the token never reach the log.
      deps.logger.error({ err: error }, 'Discord login failed');
      return message(c, 502, 'web.auth.failed.title', 'web.auth.unavailable.body');
    }
    if (!user) return message(c, 400, 'web.auth.failed.title', 'web.auth.failed.body');
    const player = loginPlayer(db, user, deps.now());
    if (!player.ok) throw new Error(`Login refused: ${player.error}`);
    await startSession(c, login, player.player.id, deps.now());
    return c.redirect(next, 303);
  });

  app.post('/auth/logout', async (c) => {
    const guarded = await guard(c);
    if (guarded instanceof Response) return guarded;
    if (login) endSession(c, login);
    rememberStaff(c, false);
    return c.redirect('/', 303);
  });

  // -------------------------------------------------------------------------------------------
  // The player's own account

  app.get('/me', async (c) => {
    if (!login) return notFound(c);
    const viewer = c.get('viewer');
    if (!viewer) return c.redirect('/auth/login?next=/me', 303);
    const profile = profileOf(db, viewer.playerId);
    if (!profile) return c.redirect('/auth/login?next=/me', 303);
    const flash =
      c.req.query('saved') === '1'
        ? 'saved'
        : c.req.query('left') === '1'
          ? 'left'
          : c.req.query('joined') === '1'
            ? 'joined'
            : c.req.query('invite') === 'accepted'
              ? 'invite_accepted'
              : c.req.query('invite') === 'declined'
                ? 'invite_declined'
                : oneOf(ME_ERRORS, c.req.query('error'));
    return showMe(c, viewer, profile, { flash, game: null });
  });

  // The game account part of `/me` is filled again with what was typed when it is refused.
  const showMe = async (
    c: Context<Env>,
    viewer: Viewer,
    profile: NonNullable<ReturnType<typeof profileOf>>,
    state: {
      flash: MeFlash | null;
      game: {
        title: Title;
        values: { name: string; accountId: string; rank: string };
        errors: FieldErrors<SaveProfileError>;
      } | null;
    },
    status: 200 | 400 = 200,
  ) => {
    const scopes = await staffScopes(db, deps.roles, viewer, deps.now());
    rememberStaff(c, scopes.length > 0);
    // One form per game some competition plays; the one just refused keeps what was typed.
    const game = html`${gamesInUse(db).map((info) => {
      const stored = gameProfileOf(db, viewer.playerId, info.title);
      const typed = state.game?.title === info.title ? state.game : null;
      return gameProfileForm(locale, {
        game: info,
        values: typed?.values ?? {
          name: stored?.name ?? '',
          accountId: stored?.accountId ?? '',
          rank: stored?.rank ?? '',
        },
        verified: stored?.verified ?? false,
        errors: typed?.errors ?? [],
        csrf: viewer.csrf,
      });
    })}`;
    return render(
      c,
      mePage(locale, {
        profile,
        staffOf: scopes.map((scope) =>
          scope.divisions
            ? `${scope.name} (${scope.divisions.map((division) => division.name).join(', ')})`
            : scope.name,
        ),
        // The admin panel is the league staff's: a division's staff have none of it (M-05).
        admin: scopes.some((scope) => scope.divisions === null) || ownedOrgs(db, viewer).length > 0,
        countries: countryChoices(locale),
        csrf: viewer.csrf,
        flash: state.flash,
        game,
        registrations: registrationsOf(db, viewer.playerId),
        rosters: rostersOf(db, viewer.playerId),
        roleInvites:
          viewer.discordUserId === null
            ? []
            : pendingInvitesOf(db, viewer.discordUserId, deps.now()),
        adminOf: await adminCompetitions(db, deps.gateway, viewer.discordUserId),
        todo: meTodoBox(locale, meChecklist(db, profile.player, deps.now())),
      }),
      status,
    );
  };

  // Back to the invitation the player was completing their page from; nothing else, so the
  // field sends nobody to another site.
  const INVITE_PATH = /^\/invite\/\d{1,10}\/[\w-]{20,64}$/;
  const backOf = (form: Record<string, unknown>): string | null =>
    typeof form.back === 'string' && INVITE_PATH.test(form.back) ? form.back : null;

  app.post('/me/game-profile', async (c) => {
    const guarded = await guard(c);
    if (guarded instanceof Response) return guarded;
    const { viewer, form } = guarded;
    const text = (key: string) => (typeof form[key] === 'string' ? form[key] : '');
    const title = TITLES.find((candidate) => candidate === text('title'));
    if (!title) return notFound(c);
    const values = { name: text('name'), accountId: text('account_id'), rank: text('rank') };
    const reply = saveGameProfile(
      db,
      viewer.playerId,
      title,
      { ...values, accountId: values.accountId.trim() === '' ? null : values.accountId },
      deps.now(),
    );
    if (reply.ok) return c.redirect(backOf(form) ?? '/me?saved=1#game', 303);
    const profile = profileOf(db, viewer.playerId);
    if (!profile) return c.redirect('/auth/login?next=/me', 303);
    return showMe(
      c,
      viewer,
      profile,
      { flash: null, game: { title, values, errors: reply.errors } },
      400,
    );
  });

  app.post('/me/nationality', async (c) => {
    const guarded = await guard(c);
    if (guarded instanceof Response) return guarded;
    const { viewer, form } = guarded;
    const value = typeof form.nationality === 'string' ? form.nationality : '';
    const reply = setNationality(db, viewer.playerId, value, deps.now());
    if (reply.ok) return c.redirect(backOf(form) ?? '/me?saved=1', 303);
    return c.redirect(`/me?error=${reply.error}`, 303);
  });

  app.post('/me/birth-date', async (c) => {
    const guarded = await guard(c);
    if (guarded instanceof Response) return guarded;
    const { viewer, form } = guarded;
    const value = typeof form.birth_date === 'string' ? form.birth_date : '';
    const reply = setBirthDate(db, viewer.playerId, value, deps.now());
    return c.redirect(reply.ok ? '/me?saved=1' : `/me?error=${reply.error}`, 303);
  });

  app.post('/me/consent', async (c) => {
    const guarded = await guard(c);
    if (guarded instanceof Response) return guarded;
    const { viewer, form } = guarded;
    if (form.consent !== 'give' && form.consent !== 'withdraw') return forbidden(c);
    setStatsConsent(db, viewer.playerId, form.consent === 'give', deps.now());
    return c.redirect('/me?saved=1', 303);
  });

  // -------------------------------------------------------------------------------------------
  // League staff: the queue of what waits for them (design doc section 7)

  // Discord as the bot's buttons see it, for what follows a decision taken here.
  const discord = {
    db,
    gateway: deps.gateway,
    assets: deps.assets,
    evidence: deps.evidence,
    locale,
  };
  // Back to the league the decision was in, when known, with what it did.
  const backToQueue = (c: Context<Env>, query: string, league: number | null = null) =>
    c.redirect(`/staff?${league === null ? '' : `league=${String(league)}&`}${query}`, 303);

  app.get('/staff', async (c) => {
    if (!login) return notFound(c);
    const viewer = c.get('viewer');
    if (!viewer) return c.redirect('/auth/login?next=/staff', 303);
    const competitions = await staffScopes(db, deps.roles, viewer, deps.now());
    rememberStaff(c, competitions.length > 0);
    if (competitions.length === 0) return forbidden(c);
    const leagues = [];
    for (const competition of competitions) {
      const league = findLeague(db, competition.id);
      if (!league) continue;
      const divisions = competition.divisions?.map((division) => division.id) ?? null;
      // Registrations and mercato moves stay the league staff's (M-05).
      const whole = divisions === null;
      leagues.push({
        name: competition.name,
        divisions: whole ? null : (competition.divisions ?? []).map((d) => d.name),
        path: findCompetitionById(db, competition.id)?.path ?? null,
        competitionId: competition.id,
        timeZone: league.competition.schedulingJson.time_zone,
        queue: staffQueue(db, league, divisions),
        registrations: whole
          ? await registrationsToApprove(db, memberOf, league.competition.id)
          : [],
        moves: whole ? movesToDecide(db, league.competition.id) : [],
        todos: leagueChecklist(db, league.competition.id, divisions, deps.now()),
        refusals: pendingRefusals(db, league.competition.id, divisions, locale),
        accreditations: whole ? listAccreditations(db, competition.id) : [],
        canManageAccreditations: whole,
      });
    }
    // The league asked for, else the first with something waiting, else the first (14 Dec 2026).
    const asked = Number(c.req.query('league'));
    const shown =
      leagues.find((entry) => entry.competitionId === asked) ??
      leagues.find((entry) => waitingCount(entry) > 0) ??
      leagues[0];
    if (!shown) return forbidden(c);
    const view = oneOf(STAFF_VIEWS, c.req.query('view')) ?? 'queue';
    const done = oneOf(STAFF_DONE, c.req.query('done'));
    const error = oneOf(STAFF_ERRORS, c.req.query('error'));
    // A move that no longer passes the rules says which one.
    const moveError = c.req.query('move_error');
    const flash: { error: boolean; key: MessageKey } | null = done
      ? { error: false, key: `web.staff.done.${done}` }
      : error
        ? { error: true, key: `web.staff.error.${error}` }
        : isMercatoTeamError(moveError)
          ? { error: true, key: mercatoTeamErrorKey(moveError) }
          : null;
    // The queue is for this viewer only: no shared cache keeps it.
    c.header('Cache-Control', 'no-store');
    return render(
      c,
      staffPage(locale, {
        leagues,
        current: { competitionId: shown.competitionId, view },
        csrf: viewer.csrf,
        now: deps.now(),
        flash,
      }),
    );
  });

  // A score screenshot, for staff of the match's league; to anyone else it does not exist.
  app.get('/evidence/:id', async (c) => {
    if (!login) return notFound(c);
    const viewer = c.get('viewer');
    const id = c.req.param('id');
    if (!viewer) return forbidden(c);
    const competitionId = ROW_ID.test(id) ? evidenceCompetition(db, Number(id)) : null;
    if (competitionId === null) return notFound(c);
    const actor = await webActor(db, deps.roles, viewer, competitionId, deps.now());
    if (!actor) return forbidden(c);
    // A MOSS file (M-47): staff only, downloaded straight from storage through a short link
    // where it has them, else sent by the server. The link is never logged.
    const moss = openMoss(db, actor, Number(id));
    if (moss.ok) {
      c.header('Cache-Control', 'private, no-store');
      const objects = deps.replays?.objects;
      if (!objects) return notFound(c);
      const link = await objects.signGet(moss.key, { expiresInS: 300, fileName: moss.fileName });
      if (link) return c.redirect(link, 302);
      const data = await objects.get(moss.key, MOSS_MAX_BYTES);
      if (!data) return notFound(c);
      return c.body(new Uint8Array(data), 200, {
        'Content-Type': 'application/octet-stream',
        'Content-Disposition': `attachment; filename="${moss.fileName}"`,
      });
    }
    if (moss.error !== 'not_found') return forbidden(c);
    const shown = await openEvidence(db, deps.evidence, actor, Number(id));
    if (!shown.ok) return shown.error === 'not_found' ? notFound(c) : forbidden(c);
    return c.body(new Uint8Array(shown.data), 200, {
      'Content-Type': shown.type,
      'Content-Disposition': 'inline',
      // Staff and the match's teams only: no shared cache, and the browser does not keep it.
      'Cache-Control': 'private, no-store',
    });
  });

  app.post('/staff/matches/:id/:decision', async (c) => {
    const guarded = await guard(c);
    if (guarded instanceof Response) return guarded;
    const { viewer, form } = guarded;
    const decision = oneOf(['validate', 'reject'] as const, c.req.param('decision'));
    const id = c.req.param('id');
    if (!decision || !MATCH_ID.test(id)) return notFound(c);
    const [found] = listLeagueMatches(db, { matchId: Number(id) });
    if (!found) return backToQueue(c, 'error=match_not_found');
    // Staff of the match's own league, asked of Discord now; the service checks it again.
    const actor = await webActor(db, deps.roles, viewer, found.competitionId, deps.now());
    if (!actor) return forbidden(c);
    const evidence = typeof form.evidence === 'string' ? form.evidence : '';
    const request = {
      matchId: found.id,
      evidenceId: ROW_ID.test(evidence) ? Number(evidence) : -1,
    };
    const reply =
      decision === 'validate'
        ? validateResult(db, actor, request, deps.now())
        : rejectResult(db, actor, request, deps.now());
    if (!reply.ok) {
      const refused = reply.error === 'not_staff' || reply.error === 'not_linked';
      return refused ? forbidden(c) : backToQueue(c, `error=${reply.error}`, found.competitionId);
    }
    await announceReportDecision(discord, reply, actor.user.id);
    return backToQueue(
      c,
      `done=${decision === 'validate' ? 'validated' : 'rejected'}`,
      found.competitionId,
    );
  });

  app.post('/staff/requests/:id/:decision', async (c) => {
    const guarded = await guard(c);
    if (guarded instanceof Response) return guarded;
    const { viewer, form } = guarded;
    const decision = oneOf(['approve', 'reject'] as const, c.req.param('decision'));
    const id = c.req.param('id');
    if (!decision || !ROW_ID.test(id)) return notFound(c);
    const found = db
      .select({ competitionId: schema.request.competitionId })
      .from(schema.request)
      .where(eq(schema.request.id, Number(id)))
      .get();
    if (!found) return backToQueue(c, 'error=not_found');
    const actor = await webActor(db, deps.roles, viewer, found.competitionId, deps.now());
    if (!actor) return forbidden(c);
    const reason = typeof form.reason === 'string' ? form.reason : null;
    const reply = answerRequest(
      db,
      actor,
      { requestId: Number(id), decision, reason: decision === 'reject' ? reason : null },
      deps.now(),
    );
    if (!reply.ok) {
      const refused = reply.error === 'not_staff' || reply.error === 'not_linked';
      return refused ? forbidden(c) : backToQueue(c, `error=${reply.error}`, found.competitionId);
    }
    await announceRequestDecision(discord, reply);
    return backToQueue(
      c,
      `done=${decision === 'approve' ? 'approved' : 'rejected_request'}`,
      found.competitionId,
    );
  });

  // Registrations: staff of the registration's own league, asked of Discord now; the services
  // check it again.
  const registrationActor = async (viewer: Viewer, id: string) => {
    const found = db
      .select({ competitionId: schema.request.competitionId })
      .from(schema.request)
      .where(and(eq(schema.request.id, Number(id)), eq(schema.request.kind, 'registration')))
      .get();
    if (!found) return null;
    const actor = await webActor(db, deps.roles, viewer, found.competitionId, deps.now());
    return actor ? { actor, competitionId: found.competitionId } : null;
  };
  app.post('/staff/registrations/:id/:decision', async (c) => {
    const guarded = await guard(c);
    if (guarded instanceof Response) return guarded;
    const { viewer, form } = guarded;
    const decision = oneOf(['approve', 'reject'] as const, c.req.param('decision'));
    const id = c.req.param('id');
    if (!decision || !ROW_ID.test(id)) return notFound(c);
    const found = await registrationActor(viewer, id);
    if (!found) return backToQueue(c, 'error=not_found');
    const { actor, competitionId } = found;
    if (decision === 'reject') {
      const reason = typeof form.reason === 'string' ? form.reason : '';
      const reply = rejectRegistration(db, actor, { requestId: Number(id), reason }, deps.now());
      if (!reply.ok) {
        const refused = reply.error === 'not_staff' || reply.error === 'not_linked';
        return refused ? forbidden(c) : backToQueue(c, `error=${reply.error}`, competitionId);
      }
      return backToQueue(c, 'done=registration_rejected', competitionId);
    }
    const division = typeof form.division === 'string' && ROW_ID.test(form.division);
    const reply = await approveRegistration(
      db,
      memberOf,
      actor,
      { requestId: Number(id), divisionId: division ? Number(form.division) : -1 },
      deps.now(),
    );
    if (!reply.ok) {
      const refused = reply.error === 'not_staff' || reply.error === 'not_linked';
      return refused ? forbidden(c) : backToQueue(c, `error=${reply.error}`, competitionId);
    }
    return backToQueue(c, 'done=registration_approved', competitionId);
  });

  teamHistoryRoutes(app, { deps, render, notFound, forbidden, guard });
  teamManageRoutes(app, { deps, render, notFound, forbidden, guard });
  roleInviteRoutes(app, { deps, render, notFound, forbidden, guard });
  rosterMercatoRoutes(app, { deps, render, notFound, forbidden, guard }, memberOf);

  // The season's cup bracket (Coupe de France, maintainer, 1 December 2026).
  app.get('/:org/:competition/:season/bracket', (c) => {
    const page = cupPage(db, keyOf(c), c.req.param('season'));
    return page.ok ? render(c, bracketPageView(locale, page)) : notFound(c);
  });

  // A season's standings and calendar, tabs of the competition's bar (look phase).
  app.get('/:org/:competition/:season/standings', (c) => {
    const page = seasonPage(db, keyOf(c), c.req.param('season'));
    return page.ok ? render(c, seasonPageView(locale, page, 'standings')) : notFound(c);
  });
  app.get('/:org/:competition/:season/calendar', (c) => {
    const page = seasonPage(db, keyOf(c), c.req.param('season'));
    const division = c.req.query('division') ?? null;
    return page.ok ? render(c, seasonPageView(locale, page, 'calendar', division)) : notFound(c);
  });

  // Last of all: any third word is read as a season (see `keyOf`).
  app.get('/:org/:competition/:season', (c) => {
    const page = seasonPage(db, keyOf(c), c.req.param('season'));
    return page.ok ? render(c, seasonPageView(locale, page)) : notFound(c);
  });

  app.notFound(notFound);
  app.onError((error, c) => {
    deps.logger.error({ err: error, path: loggedPath(c.req.path) }, 'Web page failed');
    // The fault may be the database's: the error page asks it nothing.
    return c.html(layout(locale, errorPage(locale), plainNav(c)), 500);
  });
  return app;
}
