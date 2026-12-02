import type { Context, Hono } from 'hono';
import { openCompetition } from '../services/admin-competitions.ts';
import { syncLeague } from '../services/reconciler.ts';
import { sendRoleInvites } from '../discord/role-invite-posts.ts';
import { roleInviteCounts } from '../services/role-invites.ts';
import {
  inviteLinkedRoleHolders,
  saveTeamRoles,
  teamRoleChoices,
  type TeamRoleError,
} from '../services/team-roles.ts';
import type { Env, Viewer } from './app.ts';
import { SYNC_REFUSALS, syncPageView, TEAM_ROLE_ERRORS } from './pages/admin-sync.ts';
import type { RouteKit } from './route-kit.ts';
import { staffCompetitions } from './roles.ts';

// The league server's sync (phase 4; design doc section 6), for the organisation's owner and the
// competition's staff: `/admin/:org/:comp/discord/sync` shows a dry run; its POST syncs now.
// The same page links an existing role to a team, or unlinks it (M-46), and invites the holders
// of roles linked earlier (M-52, temporary).

const COUNT = /^\d{1,6}$/;
const SNOWFLAKE = /^\d{17,20}$/;
const TEAM_ID = /^\d{1,9}$/;

const oneOf = <T extends string>(list: readonly T[], value: string | undefined): T | null =>
  list.find((entry) => entry === value) ?? null;

export function adminSyncRoutes(app: Hono<Env>, kit: RouteKit): void {
  const { deps, render, notFound, forbidden, guard } = kit;
  const { db, locale } = deps;
  // The invited get the bot's direct message after the page has answered, one a second
  // (M-52, temporary): relinking a league's roles may invite a hundred people.
  const sendInvitesLater = () => {
    if (!deps.login) return;
    void sendRoleInvites({
      db,
      gateway: deps.gateway,
      locale,
      now: deps.now,
      publicUrl: deps.login.publicUrl,
      logger: deps.logger,
    }).catch((error: unknown) => {
      deps.logger.error({ err: error }, 'Could not send the role invitations');
    });
  };
  const access = async (c: Context<Env>, viewer: Viewer) =>
    openCompetition(
      db,
      { playerId: viewer.playerId, discordUserId: viewer.discordUserId },
      c.req.param('org') ?? '',
      c.req.param('comp') ?? '',
      (await staffCompetitions(db, deps.roles, viewer, deps.now())).map((entry) => entry.id),
    );

  app.get('/admin/:org/:comp/discord/sync', async (c) => {
    const viewer = c.get('viewer');
    if (!deps.login) return notFound(c);
    if (!viewer) return c.redirect(`/auth/login?next=${encodeURIComponent(c.req.path)}`, 303);
    const found = await access(c, viewer);
    if (!found.ok) return found.error === 'not_found' ? notFound(c) : forbidden(c);
    const preview = await syncLeague(db, deps.gateway, found.row.id, {
      dryRun: true,
      now: deps.now(),
      actorPlayerId: viewer.playerId,
    });
    const teamRoles = await teamRoleChoices(db, deps.gateway, found.row.id);
    const applied = c.req.query('applied') ?? '';
    const invited = c.req.query('invited') ?? '';
    const failed = c.req.query('failed') ?? '';
    c.header('Cache-Control', 'private, no-store');
    return render(
      c,
      syncPageView(locale, {
        org: found.orgRow,
        competition: found.row,
        preview,
        done:
          COUNT.test(applied) && COUNT.test(failed)
            ? { applied: Number(applied), failed: Number(failed) }
            : null,
        syncError: oneOf(SYNC_REFUSALS, c.req.query('sync_error')),
        teamRoles,
        rolesSaved: savedOf(c.req.query('saved'), c.req.query('refused')),
        roleError: oneOf(TEAM_ROLE_ERRORS, c.req.query('role_error')),
        invited: COUNT.test(invited) ? Number(invited) : null,
        invites: roleInviteCounts(
          db,
          teamRoles.ok ? teamRoles.rosters.map((roster) => roster.teamId) : [],
          deps.now(),
        ),
        csrf: viewer.csrf,
      }),
    );
  });

  app.post('/admin/:org/:comp/discord/sync', async (c) => {
    const guarded = await guard(c);
    if (guarded instanceof Response) return guarded;
    const { viewer } = guarded;
    const found = await access(c, viewer);
    if (!found.ok) return found.error === 'not_found' ? notFound(c) : forbidden(c);
    const reply = await syncLeague(db, deps.gateway, found.row.id, {
      dryRun: false,
      now: deps.now(),
      actorPlayerId: viewer.playerId,
    });
    const page = `/admin/${found.orgRow.slug}/${found.row.slug}/discord/sync`;
    // A refusal (not managed, Discord down) is said on the page, which runs its dry run again.
    if (!reply.ok) {
      const refusal = oneOf(SYNC_REFUSALS, reply.error) ?? 'not_linked';
      return c.redirect(`${page}?sync_error=${refusal}`, 303);
    }
    return c.redirect(
      `${page}?applied=${String(reply.applied)}&failed=${String(reply.failures.length)}`,
      303,
    );
  });

  // Every roster's role from one form: `role-<teamId>` is the role linked to it, or empty for
  // Ligo's own (maintainer, 2 December 2026).
  app.post('/admin/:org/:comp/discord/team-roles', async (c) => {
    const guarded = await guard(c);
    if (guarded instanceof Response) return guarded;
    const { viewer, form } = guarded;
    const found = await access(c, viewer);
    if (!found.ok) return found.error === 'not_found' ? notFound(c) : forbidden(c);
    const page = `/admin/${found.orgRow.slug}/${found.row.slug}/discord/sync`;
    const choices = new Map<number, string>();
    for (const [name, value] of Object.entries(form)) {
      const teamId = ROLE_FIELD.exec(name)?.[1];
      if (teamId === undefined || typeof value !== 'string') continue;
      // Anything but a role ID is read as no role ID, which the service refuses as unknown.
      choices.set(Number(teamId), value === '' || SNOWFLAKE.test(value) ? value : '0');
    }
    const reply = await saveTeamRoles(db, deps.gateway, {
      competitionId: found.row.id,
      actorPlayerId: viewer.playerId,
      now: deps.now(),
      choices,
    });
    if (!reply.ok) return c.redirect(`${page}?role_error=${reply.error}#roles`, 303);
    if (reply.invites.length > 0) sendInvitesLater();
    const refused = reply.errors.map((entry) => `${String(entry.teamId)}.${entry.error}`).join(',');
    return c.redirect(
      `${page}?saved=${String(reply.changed)}${refused ? `&refused=${refused}` : ''}#roles`,
      303,
    );
  });
  // The holders of one roster's linked role (`team` is its ID), or of every linked role (`all`),
  // from the roles form's own buttons (M-52, temporary; maintainer, 2 December 2026).
  app.post('/admin/:org/:comp/discord/team-roles/invite', async (c) => {
    const guarded = await guard(c);
    if (guarded instanceof Response) return guarded;
    const { viewer, form } = guarded;
    const found = await access(c, viewer);
    if (!found.ok) return found.error === 'not_found' ? notFound(c) : forbidden(c);
    const page = `/admin/${found.orgRow.slug}/${found.row.slug}/discord/sync`;
    const team = typeof form.team === 'string' ? form.team : '';
    if (team !== 'all' && !TEAM_ID.test(team))
      return c.redirect(`${page}?role_error=not_a_roster#roles`, 303);
    const reply = await inviteLinkedRoleHolders(db, deps.gateway, {
      competitionId: found.row.id,
      actorPlayerId: viewer.playerId,
      now: deps.now(),
      teamId: team === 'all' ? null : Number(team),
    });
    if (!reply.ok) return c.redirect(`${page}?role_error=${reply.error}#roles`, 303);
    const count = reply.invites.reduce((sum, entry) => sum + entry.invites.invite.length, 0);
    if (count > 0) sendInvitesLater();
    return c.redirect(`${page}?invited=${String(count)}#roles`, 303);
  });
}

const ROLE_FIELD = /^role-(\d{1,9})$/;

/** The last save of the team roles, read back from the address: anything else shows nothing. */
function savedOf(
  saved: string | undefined,
  refused: string | undefined,
): { changed: number; errors: { teamId: number; error: TeamRoleError }[] } | null {
  if (saved === undefined || !COUNT.test(saved)) return null;
  const errors = (refused ?? '')
    .split(',')
    .filter((entry) => entry !== '')
    .slice(0, 100)
    .flatMap((entry) => {
      const [teamId = '', code] = entry.split('.');
      const error = oneOf(TEAM_ROLE_ERRORS, code);
      return TEAM_ID.test(teamId) && error ? [{ teamId: Number(teamId), error }] : [];
    });
  return { changed: Number(saved), errors };
}
