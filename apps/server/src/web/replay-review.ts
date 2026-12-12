import { listLeagueMatches, type LeagueMatch } from '@ligo/db';
import type { Context, Hono } from 'hono';
import { competitionHasReplays } from '../services/games.ts';
import { requireStaff, type Actor } from '../services/permissions.ts';
import { replayReview, reviewReplays, type ReviewAction } from '../services/replay-review.ts';
import type { Env, Viewer } from './app.ts';
import {
  REVIEW_DONE,
  REVIEW_ERRORS,
  replayReviewPage,
  type ReviewDone,
  type ReviewFlash,
} from './pages/replay-review.ts';
import type { RouteKit } from './route-kit.ts';
import { webActor } from './roles.ts';

// The staff's replay review page (5-11), for league staff and the match's division staff. Staff
// is asked of Discord on every request and checked again by the service.

const ROW_ID = /^[1-9]\d{0,9}$/;
const DONE: Record<ReviewAction['kind'], ReviewDone> = {
  reparse: 'reparsed',
  apply: 'applied',
  reset: 'reset',
  ignore: 'ignored',
  restore: 'restored',
  called_by: 'called_by',
  link: 'linked',
  unlink: 'unlinked',
};

const field = (form: Record<string, unknown>, name: string) =>
  typeof form[name] === 'string' ? form[name] : '';
const rowId = (value: string) => (ROW_ID.test(value) ? Number(value) : -1);

/** The action a form asks for, or null when it names none. */
function actionOf(form: Record<string, unknown>): ReviewAction | null {
  const kind = field(form, 'action');
  if (kind === 'reparse') return { kind };
  if (kind === 'accounts') {
    // The players' form: a wrong link's own button, or every account given a player.
    const unlink = field(form, 'unlink');
    if (unlink !== '') return { kind: 'unlink', account: unlink };
    const links = Object.keys(form).flatMap((name) => {
      const account = /^account_(.{1,64})$/.exec(name)?.[1];
      const playerId = rowId(field(form, name));
      return account !== undefined && playerId > 0 ? [{ account, playerId }] : [];
    });
    return { kind: 'link', links };
  }
  const gameId = rowId(field(form, 'game'));
  const segmentId = rowId(field(form, 'segment'));
  if (kind === 'apply' || kind === 'reset') return { kind, gameId };
  if (kind === 'ignore' || kind === 'restore') return { kind, segmentId };
  if (kind === 'called_by') {
    const side = field(form, 'side');
    return { kind, segmentId, side: side === 'a' || side === 'b' ? side : null };
  }
  return null;
}

function flashOf(c: Context<Env>): ReviewFlash {
  const done = REVIEW_DONE.find((entry) => entry === c.req.query('done'));
  if (done) return { done };
  const error = REVIEW_ERRORS.find((entry) => entry === c.req.query('error'));
  return error ? { error } : null;
}

export function replayReviewRoutes(app: Hono<Env>, kit: RouteKit): void {
  const { deps, render, notFound, forbidden, guard } = kit;
  const { db, locale } = deps;

  const staffOf = async (viewer: Viewer, found: LeagueMatch): Promise<Actor | null> => {
    const actor = await webActor(db, deps.roles, viewer, found.competitionId, deps.now());
    return actor && requireStaff(db, actor, { matchId: found.id }).ok ? actor : null;
  };
  const matchOf = (c: Context<Env>) => {
    const id = c.req.param('id') ?? '';
    const found = ROW_ID.test(id) ? listLeagueMatches(db, { matchId: Number(id) })[0] : undefined;
    // A game without replays (Valorant) has nothing to review.
    return found && competitionHasReplays(db, found.competitionId) ? found : undefined;
  };

  app.get('/matches/:id/staff/replays', async (c) => {
    const found = matchOf(c);
    if (!found) return notFound(c);
    const viewer = c.get('viewer');
    if (!viewer || !(await staffOf(viewer, found))) return forbidden(c);
    return render(
      c,
      replayReviewPage(locale, found, replayReview(db, found), viewer.csrf, flashOf(c)),
    );
  });

  // Registered before the staff panel's `/matches/:id/staff/:action`.
  app.post('/matches/:id/staff/replays', async (c) => {
    const guarded = await guard(c);
    if (guarded instanceof Response) return guarded;
    const found = matchOf(c);
    if (!found) return notFound(c);
    const actor = await staffOf(guarded.viewer, found);
    if (!actor) return forbidden(c);
    const back = (query: string) =>
      c.redirect(`/matches/${String(found.id)}/staff/replays?${query}`, 303);
    const action = actionOf(guarded.form);
    if (!action) return back('error=not_found');
    const reply = reviewReplays(db, actor, found.id, action, deps.now());
    if (reply.ok) return back(`done=${DONE[action.kind]}`);
    if (reply.error === 'not_staff' || reply.error === 'not_linked') return forbidden(c);
    return back(`error=${reply.error}`);
  });
}
