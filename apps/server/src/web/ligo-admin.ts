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
import type { Env } from './app.ts';
import { ligoAdminPage, ligoGamePage } from './pages/ligo-admin.ts';
import type { RouteKit } from './route-kit.ts';

// `/admin/ligo` (M-57): the Ligo admin's changes, and each game's maps (12 December 2026). To
// anyone else, the pages do not exist. Registered before `/admin/:org`, which would read `ligo`
// as an organisation.

const text = (form: Record<string, unknown>, key: string) =>
  typeof form[key] === 'string' ? form[key] : '';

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
    return render(
      c,
      ligoGamePage(deps.locale, {
        title,
        maps: gameMapsOf(db, title),
        known: missingKnownMaps(db, title),
        pictures: mapPictureUrls(db, title),
        csrf: viewer.csrf,
        done: c.req.query('done') ?? null,
        error: c.req.query('error') ?? null,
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
    ) => Promise<{ ok: true; done: string } | { ok: false; error: string }>,
    limit: ReturnType<typeof bodyLimit> | null = null,
  ) => {
    const handler = async (c: Context<Env>) => {
      const guarded = await guard(c);
      if (guarded instanceof Response) return guarded;
      const title = gameOf(c);
      if (!isAdmin(c) || !title) return notFound(c);
      const reply = await act(c, title, guarded.viewer.playerId, guarded.form);
      const query = reply.ok ? `done=${reply.done}` : `error=${reply.error}`;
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
}
