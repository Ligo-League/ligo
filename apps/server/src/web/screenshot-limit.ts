import { schema } from '@ligo/db';
import { eq } from 'drizzle-orm';
import type { Context, MiddlewareHandler } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { t } from '../i18n/index.ts';
import { SCREENSHOT_MAX_BYTES } from '../services/results.ts';
import type { Env } from './app.ts';
import { messagePage } from './pages/errors.ts';
import type { RouteKit } from './route-kit.ts';

// A result form carries a screenshot per map: one in a best of 1, up to five in a BO5. Each is at
// most what Discord accepts, and the rest of the form is small, so the body is limited by the
// match's best-of. A larger body is refused before it is read.

const ROW_ID = /^[1-9]\d{0,9}$/;
const FORM_BYTES = 64 * 1024;

export function screenshotBodyLimit(kit: RouteKit): MiddlewareHandler<Env> {
  const { deps, render } = kit;
  const { db, locale } = deps;
  // bodyLimit types its context loosely: it is this app's own.
  const onError = (c: Context<Env>) =>
    render(
      c,
      messagePage(
        locale,
        t(locale, 'web.report.tooBig.title'),
        t(locale, 'web.report.tooBig.body'),
      ),
      413,
    );
  return async (c, next) => {
    const id = c.req.param('id') ?? '';
    // An unknown match gets a best of 1's room: the route then finds nothing.
    const bestOf = ROW_ID.test(id)
      ? (db
          .select({ bestOf: schema.match.bestOf })
          .from(schema.match)
          .where(eq(schema.match.id, Number(id)))
          .get()?.bestOf ?? 1)
      : 1;
    const maxSize = Math.max(1, bestOf) * SCREENSHOT_MAX_BYTES + FORM_BYTES;
    return bodyLimit({ maxSize, onError })(c, next);
  };
}
