import type { Context, Hono } from 'hono';
import { isLigoAdmin } from '../services/ligo-admin.ts';
import { requireStaff } from '../services/permissions.ts';
import { teamHistoryPage } from '../services/site.ts';
import { setLineHidden } from '../services/team-history.ts';
import { rosterToManage } from '../services/team-manage.ts';
import type { Env, Viewer } from './app.ts';
import { teamHistoryView } from './pages/team-history.ts';
import { webActor } from './roles.ts';
import type { RouteKit } from './route-kit.ts';

// `/teams/:slug/history`: a team's changes, for everyone. The staff of the league it plays in, or
// last played in, may hide a line and show it again; for a team in none yet, the Ligo admin. The
// team's own officials may not: the history is there for others to check.

export function teamHistoryRoutes(app: Hono<Env>, kit: RouteKit): void {
  const { deps, render, notFound, forbidden, guard } = kit;
  const { db, locale } = deps;

  /** Whether the viewer is that league's staff, with the roles Discord gives them now. */
  const isStaff = async (viewer: Viewer, slug: string): Promise<boolean> => {
    if (isLigoAdmin(viewer.discordUserId)) return true;
    const competitionId = rosterToManage(db, slug)?.competitionId ?? null;
    if (competitionId === null) return false;
    const actor = await webActor(db, deps.roles, viewer, competitionId, deps.now());
    return actor !== null && requireStaff(db, actor).ok;
  };

  app.get('/teams/:slug/history', async (c) => {
    const slug = c.req.param('slug');
    const viewer = c.get('viewer');
    const staff = viewer !== null && (await isStaff(viewer, slug));
    const page = teamHistoryPage(db, slug, staff);
    return page.ok
      ? render(c, teamHistoryView(locale, page, staff ? viewer.csrf : null))
      : notFound(c);
  });

  const setHidden = async (c: Context<Env>, slug: string, hidden: boolean) => {
    const guarded = await guard(c);
    if (guarded instanceof Response) return guarded;
    const { viewer, form } = guarded;
    const page = teamHistoryPage(db, slug);
    if (!page.ok) return notFound(c);
    const reply = setLineHidden(
      db,
      { playerId: viewer.playerId, staff: await isStaff(viewer, slug) },
      { teamId: page.team.id, clubId: page.club.id },
      { key: typeof form.line === 'string' ? form.line : '', hidden, timeZone: page.timeZone },
      deps.now(),
    );
    if (reply.ok) return c.redirect(`/teams/${page.team.slug}/history`, 303);
    return reply.error === 'not_allowed' ? forbidden(c) : notFound(c);
  };
  app.post('/teams/:slug/history/hide', (c) => setHidden(c, c.req.param('slug'), true));
  app.post('/teams/:slug/history/show', (c) => setHidden(c, c.req.param('slug'), false));
}
