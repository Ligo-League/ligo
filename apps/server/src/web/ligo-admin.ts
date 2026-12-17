import type { Context, Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { gameInfo, GAMES, TITLES, type Title } from '@ligo/titles';
import {
  addGameMap,
  addKnownMaps,
  gameMapsOf,
  MAP_PICTURE_MAX_BYTES,
  mapPictureUrls,
  missingKnownMaps,
  renameGameMap,
  setGameMapPicture,
  setGameMapRetired,
} from '../services/game-maps.ts';
import { adminChanges, isLigoAdmin } from '../services/ligo-admin.ts';
import {
  OPERATOR_ICONS_MAX_BODY,
  operatorIconsOf,
  operatorsWithoutIcon,
  removeOperatorIcon,
  uploadOperatorIcons,
} from '../services/operator-icons.ts';
import { removeMapVideo, signMapVideo, storeMapVideo } from '../services/map-videos.ts';
import type { Env } from './app.ts';
import { contentSecurityPolicy } from './csp.ts';
import { ligoAdminPage, ligoGameError, ligoGamePage } from './pages/ligo-admin.ts';
import { createRateLimiter, type RateLimit } from './rate-limit.ts';
import type { RouteKit } from './route-kit.ts';

// `/admin/ligo` (M-57): the Ligo admin's changes, and each game's maps (12 December 2026). To
// anyone else, the pages do not exist. Registered before `/admin/:org`, which would read `ligo`
// as an organisation.

/** A count from the address, 0 for anything else. */
const count = (value: string | undefined): number =>
  value !== undefined && /^[0-9]{1,4}$/.test(value) ? Number(value) : 0;
const text = (form: Record<string, unknown>, key: string) =>
  typeof form[key] === 'string' ? form[key] : '';

/** Video links signed: a whole game's maps, some sent again. */
const VIDEOS_SIGNED: RateLimit = { limit: 60, windowMs: 10 * 60_000 };

export function ligoAdminRoutes(
  app: Hono<Env>,
  kit: Pick<RouteKit, 'deps' | 'render' | 'notFound' | 'guard'>,
) {
  const { deps, render, notFound, guard } = kit;
  const { db } = deps;
  const isAdmin = (c: Context<Env>) => {
    const viewer = c.get('viewer');
    return Boolean(deps.login && viewer && isLigoAdmin(viewer.discordUserId));
  };
  /** A game Ligo describes, from the address. */
  const gameOf = (c: Context<Env>): Title | null => {
    const title = TITLES.find((candidate) => candidate === c.req.param('title'));
    return title && gameInfo(title) ? title : null;
  };

  app.get('/admin/ligo', (c) => {
    if (!isAdmin(c)) return notFound(c);
    c.header('Cache-Control', 'private, no-store');
    return render(
      c,
      ligoAdminPage(
        deps.locale,
        adminChanges(db),
        GAMES.map((game) => game.title),
      ),
    );
  });

  app.get('/admin/ligo/games/:title', (c) => {
    const title = gameOf(c);
    const viewer = c.get('viewer');
    if (!isAdmin(c) || !title || !viewer) return notFound(c);
    c.header('Cache-Control', 'private, no-store');
    // Videos go from this page straight to the storage.
    const storage = deps.replays?.uploadOrigin;
    c.header(
      'Content-Security-Policy',
      contentSecurityPolicy({ connect: storage ? [storage] : [] }),
    );
    return render(
      c,
      ligoGamePage(deps.locale, {
        title,
        maps: gameMapsOf(db, title),
        known: missingKnownMaps(db, title),
        pictures: mapPictureUrls(db, title),
        operators: operatorIconsOf(db, title),
        withoutIcon: operatorsWithoutIcon(db, title),
        art: operatorIconsOf(db, title, 'art'),
        withoutArt: operatorsWithoutIcon(db, title, 'art'),
        csrf: viewer.csrf,
        done: c.req.query('done') ?? null,
        error: c.req.query('error') ?? null,
        uploaded: { saved: count(c.req.query('saved')), skipped: count(c.req.query('skipped')) },
      }),
    );
  });

  /** A post on a game's page: the admin's, the game Ligo's, then back with what happened. */
  const onGame = (
    path: string,
    act: (
      c: Context<Env>,
      title: Title,
      playerId: number,
      form: Record<string, unknown>,
    ) => Promise<{ ok: true; done: string; extra?: string } | { ok: false; error: string }>,
    limit: ReturnType<typeof bodyLimit> | null = null,
  ) => {
    const handler = async (c: Context<Env>) => {
      const guarded = await guard(c);
      if (guarded instanceof Response) return guarded;
      const title = gameOf(c);
      if (!isAdmin(c) || !title) return notFound(c);
      const reply = await act(c, title, guarded.viewer.playerId, guarded.form);
      const query = reply.ok ? `done=${reply.done}${reply.extra ?? ''}` : `error=${reply.error}`;
      return c.redirect(`/admin/ligo/games/${title}?${query}`, 303);
    };
    const route = `/admin/ligo/games/:title${path}`;
    if (limit) app.post(route, limit, handler);
    else app.post(route, handler);
  };
  const mapId = (c: Context<Env>) => Number(c.req.param('id'));

  onGame('/maps', (_c, title, playerId, form) => {
    const reply = addGameMap(db, playerId, title, text(form, 'name'), deps.now());
    return Promise.resolve(reply.ok ? { ok: true, done: 'add' } : reply);
  });
  onGame('/maps/known', (_c, title, playerId) => {
    const reply = addKnownMaps(db, playerId, title, deps.now());
    return Promise.resolve(reply.ok ? { ok: true, done: 'known' } : reply);
  });
  onGame('/maps/:id/rename', (c, _title, playerId, form) => {
    const reply = renameGameMap(db, playerId, mapId(c), text(form, 'name'), deps.now());
    return Promise.resolve(reply.ok ? { ok: true, done: 'rename' } : reply);
  });
  onGame('/maps/:id/retire', (c, _title, playerId, form) => {
    const retired = text(form, 'retired') === '1';
    const reply = setGameMapRetired(db, playerId, mapId(c), retired, deps.now());
    return Promise.resolve(reply.ok ? { ok: true, done: retired ? 'retire' : 'restore' } : reply);
  });
  // A picture larger than allowed is refused before it is read.
  onGame(
    '/maps/:id/picture',
    async (c, _title, playerId, form) => {
      const upload = form.picture;
      if (!(upload instanceof File) || upload.size === 0) {
        return { ok: false, error: 'invalid_picture' };
      }
      const data = new Uint8Array(await upload.arrayBuffer());
      const reply = await setGameMapPicture(
        db,
        deps.evidence,
        playerId,
        mapId(c),
        data,
        deps.now(),
      );
      return reply.ok ? { ok: true, done: 'picture' } : reply;
    },
    bodyLimit({ maxSize: MAP_PICTURE_MAX_BYTES + 64 * 1024 }),
  );

  // A map's cinematic: a link to send it to the storage, then its key once it is there.
  const limiter = createRateLimiter();
  app.post('/admin/ligo/games/:title/maps/:id/video/sign', async (c) => {
    const guarded = await guard(c);
    if (guarded instanceof Response) return guarded;
    const title = gameOf(c);
    if (!isAdmin(c) || !title) return notFound(c);
    c.header('Cache-Control', 'no-store');
    const { playerId } = guarded.viewer;
    const refuse = (error: string, status: 400 | 429 | 503) =>
      c.json({ error, message: ligoGameError(deps.locale, error) }, status);
    if (!deps.replays) return refuse('storage', 503);
    const charge = { key: `videos:${String(playerId)}`, count: 1, rule: VIDEOS_SIGNED };
    if (limiter.take([charge], deps.now()) > 0) return refuse('storage', 429);
    const { form } = guarded;
    const reply = await signMapVideo(db, deps.replays.objects, playerId, {
      title,
      mapId: mapId(c),
      name: text(form, 'name'),
      size: Number(text(form, 'size')),
    });
    if (!reply.ok) return refuse(reply.error, 400);
    const { key, url, method, headers } = reply;
    return c.json({ key, url, method, headers });
  });
  onGame('/maps/:id/video', async (c, title, playerId, form) => {
    if (!deps.replays) return { ok: false, error: 'storage' };
    const file = { title, mapId: mapId(c), key: text(form, 'key') };
    const reply = await storeMapVideo(db, deps.replays.objects, playerId, file, deps.now());
    return reply.ok ? { ok: true, done: 'video' } : reply;
  });
  onGame('/maps/:id/video/remove', async (c, title, playerId) => {
    if (!deps.replays) return { ok: false, error: 'storage' };
    const map = { title, mapId: mapId(c) };
    const reply = await removeMapVideo(db, deps.replays.objects, playerId, map, deps.now());
    return reply.ok ? { ok: true, done: 'video_removed' } : reply;
  });

  // A game's operator icons, many files at once, each named after its operator. The body as a
  // whole is capped before it is read; each file has its own cap in the service. Their large
  // pictures for the stream's MVP scenes are sent the same way.
  for (const { path, picture, done } of [
    { path: '/operators', picture: 'icon', done: 'icons' },
    { path: '/operator-art', picture: 'art', done: 'art' },
  ] as const) {
    onGame(
      path,
      async (c, title, playerId) => {
        const body = await c.req.parseBody({ all: true });
        const sent = body.icons;
        const uploads = (Array.isArray(sent) ? sent : [sent]).filter(
          (file): file is File => file instanceof File && file.size > 0,
        );
        const files = await Promise.all(
          uploads.map(async (file) => ({
            name: file.name,
            data: new Uint8Array(await file.arrayBuffer()),
          })),
        );
        const reply = await uploadOperatorIcons(
          db,
          deps.evidence,
          playerId,
          title,
          files,
          deps.now(),
          picture,
        );
        if (!reply.ok) return reply;
        // How many were kept, and how many were not, for the page to say.
        const extra = `&saved=${String(reply.saved)}&skipped=${String(reply.skipped.length)}`;
        return { ok: true, done, extra };
      },
      bodyLimit({ maxSize: OPERATOR_ICONS_MAX_BODY }),
    );
    onGame(`${path}/:key/remove`, (c, title, playerId) => {
      const reply = removeOperatorIcon(
        db,
        playerId,
        title,
        c.req.param('key') ?? '',
        deps.now(),
        picture,
      );
      if (reply.ok)
        return Promise.resolve({
          ok: true,
          done: picture === 'icon' ? 'icon_removed' : 'art_removed',
        });
      const error = reply.error === 'not_found' ? 'icon_not_found' : reply.error;
      return Promise.resolve({ ok: false, error });
    });
  }
}
