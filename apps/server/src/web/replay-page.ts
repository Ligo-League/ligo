import type { LeagueMatch } from '@ligo/db';
import {
  UPLOADER_MESSAGES,
  WATCHER_MESSAGES,
  type UploaderConfig,
  type WatcherConfig,
} from '@ligo/uploader';
import type { Context, Hono } from 'hono';
import { catalogs } from '../i18n/index.ts';
import { competitionHasReplays } from '../services/games.ts';
import { requireStaff } from '../services/permissions.ts';
import { MOSS_MAX_BYTES, mossCheck, mossTargets } from '../services/moss.ts';
import { linkTeamAccounts, teamAccounts } from '../services/replay-accounts.ts';
import { replayMatch, replaySides, uploaderSetup } from '../services/replay-uploads.ts';
import type { Env, Viewer } from './app.ts';
import { contentSecurityPolicy } from './csp.ts';
import type { Html } from './layout.ts';
import { LINK_ERRORS, replaysLink, replaysPage, type LinkFlash } from './pages/replays.ts';
import { webActor } from './roles.ts';
import type { RouteKit } from './route-kit.ts';

// The replay uploader's page (design doc section 8, phase 5-9), for the same people as the
// replay API: a side's players, officials and captain, and league staff. It also serves the
// island's browser files, made when the server started (`uploader-bundle.ts`). For a game
// without replays (Valorant), it takes the MOSS files alone, where the league asks for them.

const ROW_ID = /^[1-9]\d{0,9}$/;
const SCRIPT = 'text/javascript; charset=utf-8';
// The bundles change with a release; the parser's file carries its version in its name.
const STATIC_CACHE = 'public, max-age=3600';
const IMMUTABLE = 'public, max-age=31536000, immutable';

/** What the uploader island needs of a match, whatever page holds it; null when it cannot run. */
export function uploaderConfig(
  deps: RouteKit['deps'],
  viewer: Viewer,
  found: LeagueMatch,
  page: Pick<UploaderConfig, 'raw' | 'moss'> & { replays: boolean },
): UploaderConfig | null {
  const { db, locale, uploader } = deps;
  if (!uploader || !deps.replays) return null;
  return {
    matchId: found.id,
    csrf: viewer.csrf,
    matchUrl: `/matches/${String(found.id)}`,
    parser: page.replays
      ? {
          version: uploader.version,
          wasm: `/parsers/${uploader.wasm.name}`,
          worker: '/static/parser-worker.js',
        }
      : null,
    raw: page.raw,
    ...uploaderSetup(db, found),
    moss: page.moss,
    messages: Object.fromEntries(
      // The island fills each message's `{name}` parts itself.
      UPLOADER_MESSAGES.map((key) => [key, catalogs[locale][`web.replays.ui.${key}`]]),
    ) as UploaderConfig['messages'],
  };
}

/**
 * What the stream events' MatchReplay watcher needs (beta), on the broadcast or rehearsal page;
 * null while the server has no parser build or the game has no replays.
 */
export function watcherConfig(
  deps: RouteKit['deps'],
  viewer: Viewer,
  found: LeagueMatch,
  scope: WatcherConfig['scope'],
): WatcherConfig | null {
  const { uploader, locale } = deps;
  if (!uploader || !deps.replays || !competitionHasReplays(deps.db, found.competitionId))
    return null;
  return {
    matchId: found.id,
    csrf: viewer.csrf,
    scope,
    parser: {
      version: uploader.version,
      wasm: `/parsers/${uploader.wasm.name}`,
      worker: '/static/parser-worker.js',
    },
    tick: '/static/tick-worker.js',
    messages: Object.fromEntries(
      WATCHER_MESSAGES.map((key) => [key, catalogs[locale][`web.events.watch.${key}`]]),
    ) as WatcherConfig['messages'],
  };
}

/** The island's policy: the parser is WebAssembly, and raw files go straight to the storage. */
export const uploaderPolicy = (deps: RouteKit['deps'], wasm: boolean): string =>
  contentSecurityPolicy({
    wasm,
    connect: deps.replays?.uploadOrigin ? [deps.replays.uploadOrigin] : [],
  });

function flashOf(c: Context<Env>): LinkFlash {
  if (c.req.query('done') === 'linked') return { done: true };
  const error = LINK_ERRORS.find((entry) => entry === c.req.query('error'));
  return error ? { error } : null;
}

export function replayPageRoutes(
  app: Hono<Env>,
  kit: RouteKit,
): { link: (c: Context<Env>, matchId: number) => Promise<Html | string> } {
  const { deps, render, notFound, forbidden, guard } = kit;
  const { db, locale } = deps;

  /**
   * Whether the viewer sends this match's replays, as one of its teams or as league staff:
   * re-read from the database, and Discord for staff. Null when neither.
   */
  const access = async (viewer: Viewer, found: LeagueMatch) => {
    const sides = replaySides(db, viewer.playerId, found);
    if (sides.length > 0) return { staff: false, sides };
    const actor = await webActor(db, deps.roles, viewer, found.competitionId, deps.now());
    return actor !== null && requireStaff(db, actor, { matchId: found.id }).ok
      ? { staff: true, sides }
      : null;
  };

  const link = async (c: Context<Env>, matchId: number): Promise<Html | string> => {
    const viewer = c.get('viewer');
    const match = replayMatch(db, matchId);
    if (!viewer || !match.ok || !deps.uploader || !deps.replays) return '';
    const replays = competitionHasReplays(db, match.found.competitionId);
    if (!replays && !mossCheck(db, match.found).required) return '';
    return (await access(viewer, match.found)) ? replaysLink(locale, matchId, replays) : '';
  };

  app.get('/matches/:id/replays', async (c) => {
    if (!deps.login) return notFound(c);
    const viewer = c.get('viewer');
    if (!viewer) return c.redirect(`/auth/login?next=${encodeURIComponent(c.req.path)}`, 303);
    const id = c.req.param('id');
    const match = ROW_ID.test(id) ? replayMatch(db, Number(id)) : null;
    if (!match?.ok) return notFound(c);
    const { found } = match;
    const hasReplays = competitionHasReplays(db, found.competitionId);
    const moss = mossCheck(db, found);
    if (!hasReplays && !moss.required) return notFound(c);
    const allowed = await access(viewer, found);
    if (!allowed) return forbidden(c);

    const config = uploaderConfig(deps, viewer, found, {
      replays: hasReplays,
      raw: 'now',
      moss: moss.required
        ? {
            maxBytes: MOSS_MAX_BYTES,
            from: moss.from,
            players: mossTargets(db, viewer.playerId, found, allowed.staff),
          }
        : null,
    });
    // The page holds the session's token: no cache keeps it.
    c.header('Cache-Control', 'private, no-store');
    c.header('Content-Security-Policy', uploaderPolicy(deps, hasReplays));
    return render(
      c,
      replaysPage(locale, { id: found.id, a: found.a.name, b: found.b.name }, config, {
        replays: hasReplays,
        team: allowed.staff || !hasReplays ? null : teamAccounts(db, found, allowed.sides),
        staff: allowed.staff,
        flash: flashOf(c),
        csrf: viewer.csrf,
      }),
    );
  });

  // A team says which of its players the replays show. League staff have their own page for it,
  // where a link is final and can be undone.
  app.post('/matches/:id/replays/players', async (c) => {
    const guarded = await guard(c);
    if (guarded instanceof Response) return guarded;
    const { viewer, form } = guarded;
    const id = c.req.param('id');
    const match = ROW_ID.test(id) ? replayMatch(db, Number(id)) : null;
    if (!match?.ok) return notFound(c);
    const { found } = match;
    if (!competitionHasReplays(db, found.competitionId)) return notFound(c);
    const links = Object.entries(form).flatMap(([name, value]) => {
      const key = /^player_([0-9a-f]{64})$/.exec(name)?.[1];
      return key !== undefined && typeof value === 'string' && ROW_ID.test(value)
        ? [{ key, playerId: Number(value) }]
        : [];
    });
    const reply = db.transaction((tx) => {
      const sides = replaySides(tx, viewer.playerId, found);
      return sides.length === 0
        ? null
        : linkTeamAccounts(tx, found, sides, links, viewer.playerId, deps.now());
    });
    if (!reply) return forbidden(c);
    const query = reply.ok ? 'done=linked' : `error=${reply.error}`;
    return c.redirect(`/matches/${String(found.id)}/replays?${query}#players`, 303);
  });

  app.get('/static/uploader.js', (c) =>
    deps.uploader
      ? c.body(deps.uploader.island, 200, { 'Content-Type': SCRIPT, 'Cache-Control': STATIC_CACHE })
      : notFound(c),
  );
  app.get('/static/stream-watcher.js', (c) =>
    deps.uploader
      ? c.body(deps.uploader.watcher, 200, {
          'Content-Type': SCRIPT,
          'Cache-Control': STATIC_CACHE,
        })
      : notFound(c),
  );
  app.get('/static/tick-worker.js', (c) =>
    deps.uploader
      ? c.body(deps.uploader.tick, 200, { 'Content-Type': SCRIPT, 'Cache-Control': STATIC_CACHE })
      : notFound(c),
  );
  app.get('/static/parser-worker.js', (c) => {
    if (!deps.uploader) return notFound(c);
    // A worker runs under its own script's policy: the parser is WebAssembly.
    c.header('Content-Security-Policy', contentSecurityPolicy({ wasm: true }));
    return c.body(deps.uploader.worker, 200, {
      'Content-Type': SCRIPT,
      'Cache-Control': STATIC_CACHE,
    });
  });
  app.get('/parsers/:file', (c) => {
    const wasm = deps.uploader?.wasm;
    if (!wasm || c.req.param('file') !== wasm.name) return notFound(c);
    return c.body(new Uint8Array(wasm.bytes), 200, {
      'Content-Type': 'application/wasm',
      'Cache-Control': IMMUTABLE,
    });
  });

  return { link };
}
