import { listLeagueMatches } from '@ligo/db';
import type { Context, Hono } from 'hono';
import {
  catchUpView,
  decideRefusal,
  fileRefusal,
  refusingSides,
  type RefusalDecision,
} from '../services/catch-up-refusals.ts';
import { requireStaff } from '../services/permissions.ts';
import type { Env } from './app.ts';
import type { Html } from './layout.ts';
import { catchUpPanel, REFUSAL_ERRORS, type CatchUpPanelData } from './pages/catch-up-refusal.ts';
import { webActor } from './roles.ts';
import type { RouteKit } from './route-kit.ts';

// A catch-up match on the website (M-68): the panel on its page, the team's refusal
// (`/matches/:id/catch-up/refuse`) and staff's answer (`/matches/:id/catch-up/:refusal/decide`).
// Permissions are read again from the database on every POST, and from Discord for staff.

const ROW_ID = /^[1-9]\d{0,9}$/;
const field = (form: Record<string, unknown>, name: string) =>
  typeof form[name] === 'string' ? form[name] : '';

export function catchUpRoutes(
  app: Hono<Env>,
  kit: RouteKit,
): { panel: (c: Context<Env>, matchId: number) => Promise<Html | string> } {
  const { deps, notFound, forbidden, guard } = kit;
  const { db, locale } = deps;

  const flashOf = (c: Context<Env>): CatchUpPanelData['flash'] => {
    const done = c.req.query('refusal');
    if (done === 'filed' || done === 'decided') return { done };
    const error = REFUSAL_ERRORS.find((entry) => entry === c.req.query('refusal_error'));
    return error ? { error } : null;
  };

  const panel = async (c: Context<Env>, matchId: number): Promise<Html | string> => {
    const view = catchUpView(db, matchId);
    const [found] = listLeagueMatches(db, { matchId });
    if (!view || !found) return '';
    const viewer = c.get('viewer');
    const actor = viewer
      ? await webActor(db, deps.roles, viewer, found.competitionId, deps.now())
      : null;
    return catchUpPanel(locale, {
      view,
      names: { a: found.a.name, b: found.b.name },
      scheduled: found.status === 'scheduled',
      refusingSide: viewer ? (refusingSides(db, viewer.playerId, found)[0] ?? null) : null,
      staff: actor !== null && requireStaff(db, actor, { matchId }).ok,
      flash: flashOf(c),
      csrf: viewer?.csrf ?? '',
    });
  };

  const back = (c: Context<Env>, matchId: number, query: string) =>
    c.redirect(`/matches/${String(matchId)}?${query}#catch-up`, 303);

  app.post('/matches/:id/catch-up/refuse', async (c) => {
    const guarded = await guard(c);
    if (guarded instanceof Response) return guarded;
    const id = c.req.param('id');
    if (!ROW_ID.test(id)) return notFound(c);
    const { viewer, form } = guarded;
    const reply = fileRefusal(
      db,
      viewer.playerId,
      {
        matchId: Number(id),
        reasonKey: field(form, 'reason'),
        details: field(form, 'details'),
        anotherWeek: field(form, 'another_week') === '1',
      },
      deps.now(),
    );
    if (!reply.ok && reply.error === 'not_found') return notFound(c);
    return back(c, Number(id), reply.ok ? 'refusal=filed' : `refusal_error=${reply.error}`);
  });

  app.post('/matches/:id/catch-up/:refusal/decide', async (c) => {
    const guarded = await guard(c);
    if (guarded instanceof Response) return guarded;
    const id = c.req.param('id');
    const refusalId = c.req.param('refusal');
    if (!ROW_ID.test(id) || !ROW_ID.test(refusalId)) return notFound(c);
    const [found] = listLeagueMatches(db, { matchId: Number(id) });
    if (!found) return notFound(c);
    const { viewer, form } = guarded;
    const actor = await webActor(db, deps.roles, viewer, found.competitionId, deps.now());
    if (!actor) return forbidden(c);
    const kind = field(form, 'decision');
    const week = field(form, 'week');
    const decision: RefusalDecision | null =
      kind === 'cancel'
        ? { kind }
        : kind === 'reject'
          ? { kind, note: field(form, 'note') }
          : kind === 'postpone' && /^\d{1,3}$/.test(week)
            ? { kind, week: Number(week) }
            : null;
    if (!decision) return back(c, found.id, 'refusal_error=no_other_week');
    const reply = decideRefusal(
      db,
      actor,
      viewer.playerId,
      { matchId: found.id, refusalId: Number(refusalId), decision },
      deps.now(),
    );
    if (!reply.ok && reply.error === 'not_found') return notFound(c);
    if (!reply.ok && reply.error === 'not_staff') return forbidden(c);
    return back(c, found.id, reply.ok ? 'refusal=decided' : `refusal_error=${reply.error}`);
  });

  return { panel };
}
