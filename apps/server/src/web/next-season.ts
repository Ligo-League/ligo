import type { Context, Hono } from 'hono';
import {
  changeReservedPlace,
  createNextSeason,
  nextSeasonAdmin,
  setSeasonBarrages,
  type PlaceChange,
} from '../services/next-season.ts';
import type { OrgUser } from '../services/orgs.ts';
import type { Env, Viewer } from './app.ts';
import {
  NEXT_SEASON_DONE,
  NEXT_SEASON_ERRORS,
  nextSeasonPageView,
  type NextSeasonPageData,
} from './pages/admin-next-season.ts';
import type { RouteKit } from './route-kit.ts';

// A season's "Saison suivante" page (phase 6; O-38, O-43): `…/seasons/:id/next` shows the plan;
// POSTs to `…/next/barrages`, `…/next/create`, `…/next/places/change` and `…/next/places/add`.
// For the organisation's owner and the competition's staff; the website only.

type Key = { orgSlug: string; compSlug: string; staffIds: readonly number[]; seasonId: number };

const ROW_ID = /^\d{1,9}$/;
const PATH = '/admin/:org/:comp/seasons/:id/next';

export function nextSeasonRoutes(
  app: Hono<Env>,
  kit: RouteKit,
  season: {
    keyOf: (c: Context<Env>, viewer: Viewer) => Promise<Key | null>;
    pageOf: (key: Key) => string;
    userOf: (viewer: Viewer) => OrgUser;
  },
): void {
  const { deps, render, notFound, forbidden, guard } = kit;
  const { db, locale } = deps;
  const text = (form: Record<string, unknown>, name: string) => {
    const value = form[name];
    return typeof value === 'string' ? value : '';
  };
  const id = (form: Record<string, unknown>, name: string) => {
    const value = text(form, name);
    return ROW_ID.test(value) ? Number(value) : 0;
  };

  const show = async (
    c: Context<Env>,
    viewer: Viewer,
    typed: NextSeasonPageData['typed'] = null,
  ) => {
    const key = await season.keyOf(c, viewer);
    if (!key) return notFound(c);
    const view = nextSeasonAdmin(db, season.userOf(viewer), key);
    if (!view.ok) {
      if (view.error === 'not_allowed') return forbidden(c);
      return notFound(c);
    }
    c.header('Cache-Control', 'private, no-store');
    return render(
      c,
      nextSeasonPageView(locale, {
        view,
        done: NEXT_SEASON_DONE.find((entry) => entry === c.req.query('done')) ?? null,
        error: NEXT_SEASON_ERRORS.find((entry) => entry === c.req.query('error')) ?? null,
        typed,
        csrf: viewer.csrf,
      }),
      typed ? 400 : 200,
    );
  };

  app.get(PATH, async (c) => {
    const viewer = c.get('viewer');
    if (!deps.login) return notFound(c);
    if (!viewer) return c.redirect(`/auth/login?next=${encodeURIComponent(c.req.path)}`, 303);
    return show(c, viewer);
  });

  /** Back to the page with what happened; 404 and 403 as such. */
  const answer = (
    c: Context<Env>,
    key: Key,
    reply: { ok: true } | { ok: false; error: string },
    done: (typeof NEXT_SEASON_DONE)[number],
  ) => {
    const page = `${season.pageOf(key)}/next`;
    if (reply.ok) return c.redirect(`${page}?done=${done}`, 303);
    if (reply.error === 'not_found') return notFound(c);
    if (reply.error === 'not_allowed') return forbidden(c);
    return c.redirect(`${page}?error=${reply.error}`, 303);
  };

  app.post(`${PATH}/barrages`, async (c) => {
    const guarded = await guard(c);
    if (guarded instanceof Response) return guarded;
    const { viewer, form } = guarded;
    const key = await season.keyOf(c, viewer);
    if (!key) return notFound(c);
    const request = { barrages: text(form, 'barrages'), reason: text(form, 'reason') };
    const reply = setSeasonBarrages(db, season.userOf(viewer), key, request, deps.now());
    return answer(c, key, reply, 'barrages');
  });

  app.post(`${PATH}/create`, async (c) => {
    const guarded = await guard(c);
    if (guarded instanceof Response) return guarded;
    const { viewer, form } = guarded;
    const key = await season.keyOf(c, viewer);
    if (!key) return notFound(c);
    const values = {
      name: text(form, 'name'),
      starts_on: text(form, 'starts_on'),
      ends_on: text(form, 'ends_on'),
    };
    const reply = createNextSeason(db, season.userOf(viewer), key, values, deps.now(), {
      confirmed: text(form, 'confirmed') === 'yes',
    });
    if (reply.ok) return c.redirect(`${season.pageOf(key)}/next?done=created`, 303);
    if (reply.error === 'invalid') {
      return show(c, viewer, { values, errors: reply.errors, unconfirmed: false });
    }
    if (reply.error === 'unfinished') {
      return show(c, viewer, { values, errors: {}, unconfirmed: true });
    }
    return answer(c, key, reply, 'created');
  });

  app.post(`${PATH}/places/:action{change|add}`, async (c) => {
    const guarded = await guard(c);
    if (guarded instanceof Response) return guarded;
    const { viewer, form } = guarded;
    const key = await season.keyOf(c, viewer);
    if (!key) return notFound(c);
    const reason = text(form, 'reason');
    const target = text(form, 'division');
    const request: PlaceChange =
      c.req.param('action') === 'add'
        ? { action: 'add', teamId: id(form, 'team'), divisionId: id(form, 'division'), reason }
        : target === 'release'
          ? { action: 'release', placeId: id(form, 'place'), reason }
          : {
              action: 'move',
              placeId: id(form, 'place'),
              divisionId: id(form, 'division'),
              reason,
            };
    const reply = changeReservedPlace(db, season.userOf(viewer), key, request, deps.now());
    return answer(c, key, reply, 'places');
  });
}
