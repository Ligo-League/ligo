import type { Context, Hono } from 'hono';
import { lateEntryDraft, publishLateEntry } from '../services/late-entry.ts';
import type { OrgUser } from '../services/orgs.ts';
import type { Env, Viewer } from './app.ts';
import { LATE_ENTRY_ERRORS, lateEntryPageView } from './pages/late-entry.ts';
import type { RouteKit } from './route-kit.ts';

// A team entering a published division late (M-68), from the season's schedule page:
// `…/schedule/:division/late/:slot` shows its draft for the weeks added and the draw asked
// (`?weeks=&seed=`); a POST to it makes the team enter. For the season's staff only.

type Key = { orgSlug: string; compSlug: string; staffIds: readonly number[]; seasonId: number };

const ROW_ID = /^\d{1,9}$/;
const SMALL = /^\d{1,2}$/;
const SEED = /^\d{1,10}$/;

export function lateEntryRoutes(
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
  const path = '/admin/:org/:comp/seasons/:id/schedule/:division/late/:slot';

  const idsOf = (c: Context<Env>) => {
    const divisionId = c.req.param('division') ?? '';
    const slotId = c.req.param('slot') ?? '';
    return ROW_ID.test(divisionId) && ROW_ID.test(slotId)
      ? { divisionId: Number(divisionId), slotId: Number(slotId) }
      : null;
  };
  /** The weeks added and the draw: none and the slot's own seed until staff choose others. */
  const optionsOf = (weeks: unknown, seed: unknown, reroll: unknown, slotId: number) => ({
    addedWeeks: typeof weeks === 'string' && SMALL.test(weeks) ? Number(weeks) : 0,
    seed: typeof seed === 'string' && SEED.test(seed) ? Number(seed) % 2 ** 31 : slotId,
    reroll: reroll === '1',
  });

  app.get(path, async (c) => {
    const viewer = c.get('viewer');
    if (!deps.login) return notFound(c);
    if (!viewer) return c.redirect(`/auth/login?next=${encodeURIComponent(c.req.path)}`, 303);
    const key = await season.keyOf(c, viewer);
    const ids = idsOf(c);
    if (!key || !ids) return notFound(c);
    const query = (name: string) => c.req.query(name);
    const options = optionsOf(query('weeks'), query('seed'), query('reroll'), ids.slotId);
    const draft = lateEntryDraft(db, season.userOf(viewer), key, ids, options, deps.now());
    if (!draft.ok && draft.error === 'not_found') return notFound(c);
    if (!draft.ok && draft.error === 'not_allowed') return forbidden(c);
    c.header('Cache-Control', 'private, no-store');
    return render(
      c,
      lateEntryPageView(locale, {
        schedule: `${season.pageOf(key)}/schedule#division-${String(ids.divisionId)}`,
        action: c.req.path,
        draft,
        error: LATE_ENTRY_ERRORS.find((entry) => entry === c.req.query('error')) ?? null,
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
    const ids = idsOf(c);
    if (!key || !ids) return notFound(c);
    const options = optionsOf(form.weeks, form.seed, form.reroll, ids.slotId);
    const reply = publishLateEntry(
      db,
      season.userOf(viewer),
      key,
      ids,
      { ...options, acceptOverrun: form.accept_overrun === 'yes' },
      deps.now(),
    );
    if (reply.ok) {
      return c.redirect(
        `${season.pageOf(key)}/schedule?done=late#division-${String(ids.divisionId)}`,
        303,
      );
    }
    if (reply.error === 'not_found') return notFound(c);
    if (reply.error === 'not_allowed') return forbidden(c);
    const back = `weeks=${String(options.addedWeeks)}&seed=${String(options.seed)}&reroll=${options.reroll ? '1' : '0'}`;
    return c.redirect(`${c.req.path}?${back}&error=${reply.error}`, 303);
  });
}
