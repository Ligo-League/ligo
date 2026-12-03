import type { Hono } from 'hono';
import {
  answerRoleInvite,
  changeRoleInvite,
  type RoleInviteChange,
} from '../services/role-invites.ts';
import { rosterToManage } from '../services/team-manage.ts';
import type { Env } from './app.ts';
import type { RouteKit } from './route-kit.ts';
import { webActor } from './roles.ts';

// TEMPORARY, Season 3 only (M-52, maintainer, 1 December 2026): invitations from a team's
// Discord role. The invited answer on `/me`; the team's officials and league staff choose starter
// or substitute, or cancel, on `/teams/:slug/manage`. Each POST is checked by `guard` (origin,
// login, CSRF); who answers is the logged-in Discord account, never a form field. To be removed
// for Season 4, with `/handover` and `/roster-add`.

const ROW_ID = /^[1-9]\d{0,9}$/;
const CHANGES: readonly RoleInviteChange[] = ['player', 'sub', 'cancel'];

export function roleInviteRoutes(app: Hono<Env>, kit: RouteKit): void {
  const { deps, notFound, guard } = kit;
  const { db } = deps;

  app.post('/me/role-invites/:id/:answer', async (c) => {
    const guarded = await guard(c);
    if (guarded instanceof Response) return guarded;
    const { viewer } = guarded;
    const id = c.req.param('id');
    const answer = c.req.param('answer');
    if (!ROW_ID.test(id) || (answer !== 'accept' && answer !== 'decline')) return notFound(c);
    // Only a Discord account can hold a role, so only one can have been invited.
    if (viewer.discordUserId === null) return c.redirect('/me?error=invite_not_found', 303);
    const reply = answerRoleInvite(
      db,
      {
        inviteId: Number(id),
        discordUserId: viewer.discordUserId,
        displayName: viewer.name,
        accept: answer === 'accept',
      },
      deps.now(),
    );
    if (!reply.ok) return c.redirect(`/me?error=invite_${reply.error}#invites`, 303);
    return c.redirect(`/me?invite=${reply.accepted ? 'accepted' : 'declined'}`, 303);
  });

  app.post('/teams/:slug/manage/role-invites/:id', async (c) => {
    const guarded = await guard(c);
    if (guarded instanceof Response) return guarded;
    const { viewer, form } = guarded;
    const roster = rosterToManage(db, c.req.param('slug'));
    const id = c.req.param('id');
    if (!roster || !ROW_ID.test(id)) return notFound(c);
    const back = (query: string) =>
      c.redirect(`/teams/${roster.slug}/manage/players?${query}#role-invites`, 303);
    const change = CHANGES.find((entry) => entry === form.change);
    if (!change) return back('error=invalid_role');
    // League staff are read from the league's Discord server now; officials from the database.
    const actor =
      roster.competitionId === null
        ? null
        : await webActor(db, deps.roles, viewer, roster.competitionId, deps.now());
    const reply = changeRoleInvite(
      db,
      { playerId: viewer.playerId, actor },
      { teamId: roster.teamId, inviteId: Number(id), change },
      deps.now(),
    );
    if (!reply.ok) {
      return back(
        `error=${reply.error === 'not_allowed' ? 'not_allowed' : `invite_${reply.error}`}`,
      );
    }
    return back(`done=${change === 'cancel' ? 'role_invite_cancelled' : 'role_invite_changed'}`);
  });
}
