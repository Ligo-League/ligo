import type { Hono } from 'hono';
import { adminChanges, isLigoAdmin } from '../services/ligo-admin.ts';
import type { Env } from './app.ts';
import { ligoAdminPage } from './pages/ligo-admin.ts';
import type { RouteKit } from './route-kit.ts';

// `/admin/ligo` (M-57): the Ligo admin's changes. To anyone else, the page does not exist.
// Registered before `/admin/:org`, which would read `ligo` as an organisation.

export function ligoAdminRoutes(
  app: Hono<Env>,
  kit: Pick<RouteKit, 'deps' | 'render' | 'notFound'>,
) {
  const { deps, render, notFound } = kit;
  app.get('/admin/ligo', (c) => {
    const viewer = c.get('viewer');
    if (!deps.login || !viewer || !isLigoAdmin(viewer.discordUserId)) return notFound(c);
    c.header('Cache-Control', 'private, no-store');
    return render(c, ligoAdminPage(deps.locale, adminChanges(deps.db)));
  });
}
