import type { Context, Hono } from 'hono';
import type { OrgUser } from '../services/orgs.ts';
import { publishTakeover, takeoverDraft } from '../services/slot-takeover.ts';
import type { Env, Viewer } from './app.ts';
import { TAKEOVER_ERRORS, takeoverPageView } from './pages/slot-takeover.ts';
import type { RouteKit } from './route-kit.ts';

// A team taking over a place withdrawn or excluded before mid-season (M-68), from the season's
// places page: `…/places/:slot/takeover` shows what it would do for the team, the weeks added and
// the draw asked (`?team=&weeks=&seed=`); a POST to it makes the takeover. Season staff only.

type Key = { orgSlug: string; compSlug: string; staffIds: readonly number[]; seasonId: number };

const ROW_ID = /^\d{1,9}$/;
const SMALL = /^\d{1,2}$/;
const SEED = /^\d{1,10}$/;

export function takeoverRoutes(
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
  const path = '/admin/:org/:comp/seasons/:id/places/:slot/takeover';

  const slotOf = (c: Context<Env>) => {
    const raw = c.req.param('slot') ?? '';
    return ROW_ID.test(raw) ? Number(raw) : null;
  };
  /** The team, the weeks added and the draw: none, none and the place's own seed by default. */
  const optionsOf = (team: unknown, weeks: unknown, seed: unknown, slotId: number) => ({
    teamId: typeof team === 'string' && ROW_ID.test(team) ? Number(team) : null,
    addedWeeks: typeof weeks === 'string' && SMALL.test(weeks) ? Number(weeks) : 0,
    seed: typeof seed === 'string' && SEED.test(seed) ? Number(seed) % 2 ** 31 : slotId,
  });

  app.get(path, async (c) => {
    const viewer = c.get('viewer');
    if (!deps.login) return notFound(c);
    if (!viewer) return c.redirect(`/auth/login?next=${encodeURIComponent(c.req.path)}`, 303);
    const key = await season.keyOf(c, viewer);
    const slotId = slotOf(c);
    if (!key || slotId === null) return notFound(c);
    const query = (name: string) => c.req.query(name);
    const options = optionsOf(query('team'), query('weeks'), query('seed'), slotId);
    const draft = takeoverDraft(db, season.userOf(viewer), key, slotId, options, deps.now());
    if (!draft.ok && draft.error === 'not_found') return notFound(c);
    if (!draft.ok && draft.error === 'not_allowed') return forbidden(c);
    c.header('Cache-Control', 'private, no-store');
    return render(
      c,
      takeoverPageView(locale, {
        places: `${season.pageOf(key)}/places`,
        action: c.req.path,
        draft,
        error: TAKEOVER_ERRORS.find((entry) => entry === c.req.query('error')) ?? null,
        ...options,
        csrf: viewer.csrf,
      }),
    );
  });

  app.post(path, async (c) => {
    const guarded = await guard(c);
    if (guarded instanceof Response) return guarded;
    const { viewer, form } = guarded;
    const key = await season.keyOf(c, viewer);
    const slotId = slotOf(c);
    if (!key || slotId === null) return notFound(c);
    const options = optionsOf(form.team, form.weeks, form.seed, slotId);
    const reply = publishTakeover(
      db,
      season.userOf(viewer),
      key,
      slotId,
      { ...options, acceptOverrun: form.accept_overrun === 'yes' },
      deps.now(),
    );
    if (reply.ok) return c.redirect(`${season.pageOf(key)}/places?done=takeover`, 303);
    if (reply.error === 'not_found') return notFound(c);
    if (reply.error === 'not_allowed') return forbidden(c);
    const team = options.teamId === null ? '' : String(options.teamId);
    const back = `team=${team}&weeks=${String(options.addedWeeks)}&seed=${String(options.seed)}`;
    return c.redirect(`${c.req.path}?${back}&error=${reply.error}`, 303);
  });
}
