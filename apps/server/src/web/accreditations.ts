import { schema } from '@ligo/db';
import { eq } from 'drizzle-orm';
import type { Context, Hono } from 'hono';
import type { Env, Viewer } from './app.ts';
import type { RouteKit } from './route-kit.ts';
import { webActor } from './roles.ts';
import { requireStaff } from '../services/permissions.ts';
import { grantAccreditation, revokeAccreditation } from '../services/accreditations.ts';

const ROW_ID = /^[1-9]\d{0,9}$/;
const field = (form: Record<string, unknown>, name: string) =>
  typeof form[name] === 'string' ? form[name] : '';

export function accreditationRoutes(app: Hono<Env>, kit: RouteKit): void {
  const { deps, notFound, forbidden, guard } = kit;
  const { db } = deps;
  // Back to the league's Commentateurs tab: every route here names its league, checked first.
  const back = (c: Context<Env>, query: string) => {
    const league = c.req.param('competitionId') ?? '';
    const tab = ROW_ID.test(league) ? `league=${league}&view=casters&` : '';
    return c.redirect(`/staff?${tab}${query}`, 303);
  };

  const competitionStaff = async (viewer: Viewer, competitionId: number) => {
    const actor = await webActor(db, deps.roles, viewer, competitionId, deps.now());
    if (!actor) return null;
    const staff = requireStaff(db, actor);
    return staff.ok && staff.league.competition.id === competitionId ? actor : null;
  };

  app.post('/staff/accreditations/:competitionId/grant', async (c) => {
    const guarded = await guard(c);
    if (guarded instanceof Response) return guarded;
    const rawCompetitionId = c.req.param('competitionId');
    if (!ROW_ID.test(rawCompetitionId)) return notFound(c);
    const competitionId = Number(rawCompetitionId);
    const actor = await competitionStaff(guarded.viewer, competitionId);
    if (!actor) return forbidden(c);
    const username = field(guarded.form, 'username').trim();
    if (username.length === 0 || username.length > 32)
      return back(c, 'error=invalid_accreditation');
    if (actor.guildId === null) return forbidden(c);

    let member: { id: string; displayName: string } | null;
    try {
      member = await deps.gateway.findMember(actor.guildId, username);
    } catch {
      return back(c, 'error=discord_unavailable');
    }
    if (!member) return back(c, 'error=member_not_found');
    const target = db
      .select({ id: schema.player.id })
      .from(schema.player)
      .where(eq(schema.player.discordUserId, member.id))
      .get();
    if (!target) return back(c, 'error=player_not_found');

    const reply = grantAccreditation(
      db,
      actor,
      { competitionId, playerId: target.id, kind: 'commentator' },
      deps.now(),
    );
    if (!reply.ok) {
      return back(
        c,
        reply.error === 'already_granted' ? 'error=already_accredited' : 'error=not_found',
      );
    }
    return back(c, 'done=accreditation_granted');
  });

  app.post('/staff/accreditations/:competitionId/:id/revoke', async (c) => {
    const guarded = await guard(c);
    if (guarded instanceof Response) return guarded;
    const rawCompetitionId = c.req.param('competitionId');
    const rawId = c.req.param('id');
    if (!ROW_ID.test(rawCompetitionId) || !ROW_ID.test(rawId)) return notFound(c);
    const competitionId = Number(rawCompetitionId);
    const actor = await competitionStaff(guarded.viewer, competitionId);
    if (!actor) return forbidden(c);
    const reply = revokeAccreditation(
      db,
      actor,
      { competitionId, accreditationId: Number(rawId) },
      deps.now(),
    );
    if (!reply.ok) return back(c, 'error=accreditation_not_found');
    return back(c, 'done=accreditation_revoked');
  });
}
