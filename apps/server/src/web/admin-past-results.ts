import type { Context, Hono } from 'hono';
import { pastResults, savePastResults, type PastResultsDraft } from '../services/past-results.ts';
import type { Env, Viewer } from './app.ts';
import { pastResultsView, type PastResultsPageData } from './pages/admin-past-results.ts';
import { staffCompetitions } from './roles.ts';
import type { RouteKit } from './route-kit.ts';

// The results of the seasons played before Ligo (maintainer, 15 December 2026), for the
// organisation's owner and the competition's staff: `/admin/:org/:comp/past-results`.

export function adminPastResultsRoutes(app: Hono<Env>, kit: RouteKit): void {
  const { deps, render, notFound, forbidden, guard } = kit;
  const { db, locale } = deps;
  const PATH = '/admin/:org/:comp/past-results';
  const userOf = (viewer: Viewer) => ({
    playerId: viewer.playerId,
    discordUserId: viewer.discordUserId,
  });
  const keyOf = async (c: Context<Env>, viewer: Viewer) => ({
    orgSlug: c.req.param('org') ?? '',
    compSlug: c.req.param('comp') ?? '',
    // The staff role is asked of Discord again on every request.
    staffIds: (await staffCompetitions(db, deps.roles, viewer, deps.now())).map(({ id }) => id),
  });
  const show = (
    c: Context<Env>,
    viewer: Viewer,
    key: Awaited<ReturnType<typeof keyOf>>,
    season: string | null,
    extra: Pick<PastResultsPageData, 'refused' | 'saved'>,
  ) => {
    const view = pastResults(db, userOf(viewer), key, season);
    if (!view.ok) return view.error === 'not_found' ? notFound(c) : forbidden(c);
    c.header('Cache-Control', 'private, no-store');
    return render(
      c,
      pastResultsView(locale, { view, csrf: viewer.csrf, ...extra }),
      extra.refused ? 400 : 200,
    );
  };

  app.get(PATH, async (c) => {
    const viewer = c.get('viewer');
    if (!deps.login) return notFound(c);
    if (!viewer) return c.redirect(`/auth/login?next=${encodeURIComponent(c.req.path)}`, 303);
    return show(c, viewer, await keyOf(c, viewer), c.req.query('season') ?? null, {
      refused: null,
      saved: c.req.query('done') === 'saved',
    });
  });

  app.post(PATH, async (c) => {
    const guarded = await guard(c);
    if (guarded instanceof Response) return guarded;
    const { viewer, form } = guarded;
    const text = (name: string) => {
      const value = form[name];
      return typeof value === 'string' ? value : '';
    };
    const draft: PastResultsDraft = {
      was: text('was'),
      season: text('season'),
      rows: Object.keys(form).flatMap((name) => {
        const id = /^division-(\d{1,9})$/.exec(name)?.[1];
        if (id === undefined) return [];
        return [
          {
            teamId: Number(id),
            division: text(name),
            rank: text(`rank-${id}`),
            cup: text(`cup-${id}`),
          },
        ];
      }),
    };
    const key = await keyOf(c, viewer);
    const reply = savePastResults(db, userOf(viewer), key, draft, deps.now());
    if (!reply.ok) {
      if (reply.error === 'not_found') return notFound(c);
      if (reply.error === 'not_allowed') return forbidden(c);
      return show(c, viewer, key, draft.was || null, { refused: { draft, reply }, saved: false });
    }
    const query = new URLSearchParams({ season: reply.season, done: 'saved' });
    return c.redirect(`/admin/${key.orgSlug}/${key.compSlug}/past-results?${String(query)}`, 303);
  });
}
