import {
  ADDABLE_TEAM_ROLES,
  categoryName,
  fillTemplate,
  ROSTER_COLORS_MAX,
  rulesetSchema,
  type FieldErrors,
} from '@ligo/core';
import { findRoster, schema } from '@ligo/db';
import { eq } from 'drizzle-orm';
import type { Context, Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { html } from 'hono/html';
import { announceDecision, announceFiled } from '../discord/request-text.ts';
import { officialRoleOf, requireStaff, type Actor } from '../services/permissions.ts';
import {
  listRequests,
  submitTeamChange,
  teamOfficials,
  withdrawRequest,
  type RequestInput,
} from '../services/requests.ts';
import { rosterInviteUrl } from '../services/invites.ts';
import { LOGO_MAX_BYTES } from '../services/logo.ts';
import {
  currentRosterInvite,
  managesPlayers,
  rosterMembers,
  rosterState,
} from '../services/rosters.ts';
import { registrationSteps } from '../services/registrations.ts';
import { teamChecklist } from '../services/checklist.ts';
import { teamRoleInvites } from '../services/role-invites.ts';
import { followedSeason } from '../services/lineup-follows.ts';
import { mercatoTeamView, moveCompetitionOf } from '../services/roster-moves.ts';
import { rosterPlayers } from '../services/site.ts';
import {
  editsIdentity,
  setTeamDarkLogo,
  setTeamLogo,
  updateTeamIdentity,
  updateTeamProfile,
  type IdentityFieldError,
} from '../services/team-identity.ts';
import { changeFreeRoster, rosterToManage, type ManagedRoster } from '../services/team-manage.ts';
import { listTeamStaff, type MemberRef } from '../services/team-staff.ts';
import { t } from '../i18n/index.ts';
import type { Env, Viewer } from './app.ts';
import type { RouteKit } from './route-kit.ts';
import {
  isManageError,
  MANAGE_DONE,
  MANAGE_TABS,
  manageTabPath,
  teamManagePage,
  type ManageDone,
  type ManageError,
  type ManageFlash,
  type ManageTab,
  type TeamManageData,
} from './pages/team-manage.ts';
import { registrationStepsBox, teamTodoBox } from './pages/checklist.ts';
import { messagePage } from './pages/errors.ts';
import { handlesSent } from './pages/register.ts';
import { socialFields } from '../services/clubs.ts';
import { webActor } from './roles.ts';

// `/teams/:slug/manage` and its tabs: the website's `/team` for one roster. Each POST is checked by `guard`
// (origin, login, CSRF), then by the same services as the bot, with the roles Discord gives the
// viewer now. What Discord shows of a request is done by the same helper as the command's. A
// roster in no competition yet (M-33) has no league staff: its officials change it at once.

const SNOWFLAKE = /^[1-9]\d{16,19}$/;
const ROW_ID = /^[1-9]\d{0,9}$/;
const field = (form: Record<string, unknown>, name: string) =>
  typeof form[name] === 'string' ? form[name] : '';

function flashOf(c: Context<Env>): ManageFlash {
  const done = c.req.query('done');
  const found = MANAGE_DONE.find((entry) => entry === done);
  if (found) return { done: found };
  const error = c.req.query('error');
  if (!isManageError(error)) return null;
  const max = Number(c.req.query('max'));
  return { error, max: Number.isInteger(max) && max >= 0 && max < 100 ? max : null };
}

export function teamManageRoutes(app: Hono<Env>, kit: RouteKit): void {
  const { deps, render, notFound, forbidden, guard } = kit;
  const { db, locale } = deps;
  const discord = { db, gateway: deps.gateway, locale };

  /**
   * The roster and the viewer as the services know them, or the refusal to send. A roster in no
   * competition has no league actor: its own officials only, read from the database.
   */
  const acting = async (c: Context<Env>, viewer: Viewer) => {
    const roster = rosterToManage(db, c.req.param('slug') ?? '');
    if (!roster) return notFound(c);
    if (roster.competitionId === null) {
      const myRole = officialRoleOf(db, viewer.playerId, roster.teamId);
      return myRole ? { roster, actor: null } : forbidden(c);
    }
    const actor = await webActor(db, deps.roles, viewer, roster.competitionId, deps.now());
    if (!actor) return forbidden(c);
    return { roster, actor };
  };

  /** The Discord servers a username is looked for in: the league's, or every league's of the group. */
  const serversFor = (roster: ManagedRoster, guildId: string | null): string[] =>
    guildId !== null
      ? [guildId]
      : db
          .select({ guildId: schema.leagueGuild.guildId })
          .from(schema.leagueGuild)
          .innerJoin(
            schema.competition,
            eq(schema.leagueGuild.competitionId, schema.competition.id),
          )
          .where(eq(schema.competition.orgId, roster.orgId))
          .all()
          .map((row) => row.guildId);
  // Every form here is on the officials' tab, but withdrawing a request.
  const back = (
    c: Context<Env>,
    roster: ManagedRoster,
    query: string,
    tab: ManageTab = 'officials',
  ) => c.redirect(`${manageTabPath(roster.slug, tab)}?${query}`, 303);
  const done = (
    c: Context<Env>,
    roster: ManagedRoster,
    what: ManageDone,
    tab: ManageTab = 'officials',
  ) => back(c, roster, `done=${what}`, tab);
  const failed = (
    c: Context<Env>,
    roster: ManagedRoster,
    reply: { error: string; max?: number },
    tab: ManageTab = 'officials',
  ) => {
    const error: ManageError = isManageError(reply.error) ? reply.error : 'not_official';
    const max = reply.max === undefined ? '' : `&max=${String(reply.max)}`;
    return back(c, roster, `error=${error}${max}`, tab);
  };

  /** What the identity form shows: what is stored, or what was typed and why it was refused. */
  const identityOf = (
    roster: ManagedRoster,
    canEdit: boolean,
    typed: {
      values: TeamManageData['identity']['values'];
      errors: FieldErrors<IdentityFieldError>;
      renameFrom: number | null;
    } | null,
  ): TeamManageData['identity'] => {
    const row = db
      .select({
        colors: schema.team.colorsJson,
        logoKey: schema.team.logoKey,
        logoDarkKey: schema.team.logoDarkKey,
        description: schema.team.description,
        canStream: schema.team.canStream,
        streamUrl: schema.team.streamUrl,
        socials: schema.team.socialsJson,
        clubSocials: schema.club.socialsJson,
        clubColors: schema.club.colorsJson,
      })
      .from(schema.team)
      .innerJoin(schema.club, eq(schema.team.clubId, schema.club.id))
      .where(eq(schema.team.id, roster.teamId))
      .get();
    const clubColors = row?.clubColors ?? [];
    const values = typed?.values ?? {
      name: roster.name,
      tag: roster.tag,
      colors: row?.colors ?? clubColors,
      clubColors: row?.colors === null,
    };
    // The Discord role's name, where Ligo runs the league's server.
    const ruleset =
      roster.competitionId === null
        ? null
        : db
            .select({ ruleset: schema.competition.rulesetJson })
            .from(schema.competition)
            .where(eq(schema.competition.id, roster.competitionId))
            .get()?.ruleset;
    const discord = ruleset ? rulesetSchema.parse(ruleset).discord : null;
    const rolePreview =
      discord?.manage === true
        ? categoryName(
            fillTemplate(discord.team_role_template, { name: roster.name, tag: roster.tag }),
          )
        : null;
    return {
      canEdit,
      values,
      clubColors,
      errors: typed?.errors ?? [],
      renameFrom: typed?.renameFrom ?? null,
      rolePreview,
      ownLogo: row?.logoKey != null,
      darkLogo: row?.logoDarkKey != null,
      profile: {
        description: row?.description ?? '',
        canStream: row?.canStream ?? false,
        streamUrl: row?.streamUrl ?? '',
        handles: socialFields(row?.socials ?? []).handles,
        clubHandles: socialFields(row?.clubSocials ?? []).handles,
      },
    };
  };

  /** A tab's page as the viewer may see it, or the refusal to send. */
  const pageData = async (
    c: Context<Env>,
    viewer: Viewer,
    tab: ManageTab,
    typed: Parameters<typeof identityOf>[2] = null,
  ): Promise<TeamManageData | Response> => {
    if (!deps.login) return notFound(c);
    const found = await acting(c, viewer);
    if (found instanceof Response) return found;
    const { roster, actor } = found;
    // A roster in no competition has no requests: no such tab.
    if (tab === 'requests' && actor === null) return notFound(c);
    const myRole = officialRoleOf(db, viewer.playerId, roster.teamId);
    const look = findRoster(db, { teamId: roster.teamId });
    const team = {
      ...roster,
      clubName: look?.club.name ?? '',
      logoKey: look?.logoKey ?? null,
      colors: look?.colors ?? [],
    };
    const state = rosterState(db, roster.teamId);
    const canManage = managesPlayers(db, viewer.playerId, roster.teamId);
    // Only the players' tab shows the link.
    const invite =
      tab === 'players' && state && canManage
        ? currentRosterInvite(db, roster.teamId, deps.now())
        : null;
    // The link holds the invitation's secret: the page is then kept by no cache.
    if (invite) c.header('Cache-Control', 'no-store');
    const rosterData = {
      inPlay: state?.inPlay ?? false,
      members: state ? rosterMembers(db, roster.teamId, state.team.title) : [],
      max: state?.max ?? 0,
      canManage,
      inviteUrl: invite ? rosterInviteUrl(deps.login.publicUrl, deps.login.secret, invite) : null,
      mercatoOff: (state?.inPlay ?? false) && followedSeason(db, roster.teamId) !== null,
    };
    const mayEdit = editsIdentity(db, viewer.playerId, roster.teamId);
    const todo = html`${
      canManage
        ? registrationStepsBox(
            locale,
            roster.slug,
            registrationSteps(db, roster.teamId, deps.now()),
          )
        : ''
    }${teamTodoBox(locale, roster.slug, teamChecklist(db, roster.teamId, deps.now()))}`;
    /**
     * The season's lineup on the players' tab. A team invited to the cup without a place is a
     * roster in no competition here (its officials change at once), yet plays the season: the
     * viewer's roles are then read in the cup's league (M-59).
     */
    const lineupOf = async (league: Actor | null) => {
      if (tab !== 'players' || !rosterData.inPlay) return null;
      const competitionId = moveCompetitionOf(db, roster.teamId);
      const who =
        league ??
        (competitionId === null
          ? null
          : await webActor(db, deps.roles, viewer, competitionId, deps.now()));
      const view = who && mercatoTeamView(db, who, roster.teamId, deps.now());
      return view?.ok ? view : null;
    };
    if (actor === null) {
      return {
        tab,
        todo,
        team,
        identity: identityOf(roster, mayEdit, typed),
        members: listTeamStaff(db, roster.teamId),
        players: rosterPlayers(db, roster.teamId),
        roster: rosterData,
        requests: [],
        roleInvites: canManage ? teamRoleInvites(db, roster.teamId, deps.now()) : [],
        staff: false,
        mercato: await lineupOf(null),
        free: true,
        myRole,
        csrf: viewer.csrf,
        timeZone: 'Europe/Paris',
        flash: flashOf(c),
      };
    }
    // The roster's officials and league staff only; anyone else is refused like a stranger.
    const officials = teamOfficials(db, actor, roster.teamId);
    if (!officials.ok) return forbidden(c);
    const requests = listRequests(db, actor, roster.teamId);
    const staff = requireStaff(db, actor).ok;
    const competition = db
      .select({ scheduling: schema.competition.schedulingJson })
      .from(schema.competition)
      .where(eq(schema.competition.id, roster.competitionId ?? 0))
      .get();
    return {
      tab,
      todo,
      team,
      identity: identityOf(roster, staff || mayEdit, typed),
      members: officials.members,
      players: rosterPlayers(db, roster.teamId),
      roster: rosterData,
      mercato: await lineupOf(actor),
      requests: requests.ok ? requests.requests : [],
      roleInvites: canManage || staff ? teamRoleInvites(db, roster.teamId, deps.now()) : [],
      staff,
      free: false,
      myRole,
      csrf: viewer.csrf,
      timeZone: competition?.scheduling.time_zone ?? 'Europe/Paris',
      flash: flashOf(c),
    };
  };

  const showTab = (tab: ManageTab) => async (c: Context<Env>) => {
    if (!deps.login) return notFound(c);
    const viewer = c.get('viewer');
    if (!viewer) return c.redirect(`/auth/login?next=${encodeURIComponent(c.req.path)}`, 303);
    const data = await pageData(c, viewer, tab);
    return data instanceof Response ? data : render(c, teamManagePage(locale, data));
  };
  for (const tab of MANAGE_TABS) app.get(manageTabPath(':slug', tab), showTab(tab));

  // The logo is at most 1 MB; a larger body is refused before it is read.
  const logoLimit = bodyLimit({
    maxSize: LOGO_MAX_BYTES + 64 * 1024,
    // bodyLimit types its context loosely: it is this app's own.
    onError: (c: Context<Env>) =>
      render(
        c,
        messagePage(
          locale,
          t(locale, 'web.register.tooBig.title'),
          t(locale, 'web.register.tooBig.body'),
        ),
        413,
      ),
  });

  app.post('/teams/:slug/manage/logo', logoLimit, async (c) => {
    const guarded = await guard(c);
    if (guarded instanceof Response) return guarded;
    const { viewer, form } = guarded;
    const found = await acting(c, viewer);
    if (found instanceof Response) return found;
    const { roster, actor } = found;
    const upload = form.logo;
    const file =
      field(form, 'club_logo') === '1'
        ? null
        : upload instanceof File && upload.size > 0
          ? new Uint8Array(await upload.arrayBuffer())
          : undefined;
    if (file === undefined) return failed(c, roster, { error: 'invalid_logo' }, 'identity');
    const reply = await setTeamLogo(
      db,
      deps.assets,
      { playerId: viewer.playerId, staff: actor !== null && requireStaff(db, actor).ok },
      roster.teamId,
      file,
      deps.now(),
    );
    if (reply.ok) return done(c, roster, 'logo', 'identity');
    if (reply.error === 'not_allowed') return forbidden(c);
    if (reply.error === 'team_not_found') return notFound(c);
    return failed(c, roster, reply, 'identity');
  });

  app.post('/teams/:slug/manage/logo-dark', logoLimit, async (c) => {
    const guarded = await guard(c);
    if (guarded instanceof Response) return guarded;
    const { viewer, form } = guarded;
    const found = await acting(c, viewer);
    if (found instanceof Response) return found;
    const { roster, actor } = found;
    const upload = form.logo;
    const file =
      field(form, 'remove') === '1'
        ? null
        : upload instanceof File && upload.size > 0
          ? new Uint8Array(await upload.arrayBuffer())
          : undefined;
    if (file === undefined) return failed(c, roster, { error: 'invalid_logo' }, 'identity');
    const reply = await setTeamDarkLogo(
      db,
      deps.assets,
      { playerId: viewer.playerId, staff: actor !== null && requireStaff(db, actor).ok },
      roster.teamId,
      file,
      deps.now(),
    );
    if (reply.ok) return done(c, roster, 'logo_dark', 'identity');
    if (reply.error === 'not_allowed') return forbidden(c);
    if (reply.error === 'team_not_found') return notFound(c);
    return failed(c, roster, reply, 'identity');
  });

  app.post('/teams/:slug/manage/profile', async (c) => {
    const guarded = await guard(c);
    if (guarded instanceof Response) return guarded;
    const { viewer, form } = guarded;
    const found = await acting(c, viewer);
    if (found instanceof Response) return found;
    const { roster, actor } = found;
    const reply = updateTeamProfile(
      db,
      { playerId: viewer.playerId, staff: actor !== null && requireStaff(db, actor).ok },
      roster.teamId,
      {
        description: field(form, 'description'),
        canStream: field(form, 'can_stream') === '1',
        streamUrl: field(form, 'stream_url'),
        handles: handlesSent((key) => field(form, key), 'handle_'),
      },
      deps.now(),
    );
    if (reply.ok) return done(c, roster, 'profile', 'identity');
    if (reply.error !== 'invalid') {
      return reply.error === 'not_allowed' ? forbidden(c) : notFound(c);
    }
    // The browser checks the others first: one error is enough to say.
    const error = reply.errors[0]?.error ?? 'invalid_stream_url';
    return failed(c, roster, { error }, 'identity');
  });

  app.post('/teams/:slug/manage/identity', async (c) => {
    const guarded = await guard(c);
    if (guarded instanceof Response) return guarded;
    const { viewer, form } = guarded;
    const found = await acting(c, viewer);
    if (found instanceof Response) return found;
    const { roster, actor } = found;
    const clubColors = field(form, 'club_colors') === '1';
    // Disabled pickers are not sent: the colours are the places that were, in order.
    const colors = Array.from({ length: ROSTER_COLORS_MAX }, (_, index) =>
      field(form, `color_${String(index + 1)}`),
    ).filter((color) => color.trim() !== '');
    const values = { name: field(form, 'name'), tag: field(form, 'tag'), colors, clubColors };
    const reply = updateTeamIdentity(
      db,
      { playerId: viewer.playerId, staff: actor !== null && requireStaff(db, actor).ok },
      roster.teamId,
      { name: values.name, tag: values.tag, colors: clubColors ? null : colors },
      deps.now(),
    );
    if (!reply.ok) {
      if (reply.error !== 'invalid') {
        return reply.error === 'not_allowed' ? forbidden(c) : notFound(c);
      }
      const typed = { values, errors: reply.errors, renameFrom: reply.renameFrom ?? null };
      const data = await pageData(c, viewer, 'identity', typed);
      if (data instanceof Response) return data;
      return render(c, teamManagePage(locale, { ...data, flash: null }), 400);
    }
    if (reply.renamed) {
      const { before, after } = reply.renamed;
      const message = {
        content: t(locale, 'team.identity.renamed', {
          before: before.name,
          beforeTag: before.tag,
          after: after.name,
          afterTag: after.tag,
          by: viewer.name,
        }),
      };
      for (const channelId of reply.queueChannelIds) {
        try {
          await deps.gateway.postMessage(channelId, message);
        } catch {
          // The change is made and audited; the notice is a courtesy to staff.
        }
      }
    }
    const slug = reply.renamed?.after.slug ?? roster.slug;
    return c.redirect(
      `${manageTabPath(slug, 'identity')}?done=${reply.changed ? 'identity' : 'unchanged'}`,
      303,
    );
  });

  /** Files the change, or makes it for league staff, then tells the staff queue on Discord. */
  const submit = async (c: Context<Env>, viewer: Viewer, input: RequestInput) => {
    const found = await acting(c, viewer);
    if (found instanceof Response) return found;
    const { roster, actor } = found;
    if (actor === null) {
      const change =
        input.kind === 'team_member_add'
          ? { kind: input.kind, member: input.member, role: input.role }
          : input.kind === 'team_owner'
            ? { kind: input.kind, member: input.member }
            : { kind: input.kind, member: input.member };
      const reply = changeFreeRoster(db, viewer, roster, change, deps.now());
      if (!reply.ok) return failed(c, roster, reply);
      if (input.kind === 'team_member_remove' && input.member === null) {
        return c.redirect('/me?left=1', 303);
      }
      return done(c, roster, 'changed');
    }
    const submitted = submitTeamChange(db, actor, { ...input, teamId: roster.teamId }, deps.now());
    if (!submitted.reply.ok) return failed(c, roster, submitted.reply);
    if (submitted.mode === 'direct') return done(c, roster, 'changed');
    const reply = submitted.reply;
    await announceFiled(discord, reply, deps.now());
    if (input.kind === 'team_member_remove' && input.member === null) {
      return reply.applied ? c.redirect('/me?left=1', 303) : done(c, roster, 'filed');
    }
    return done(c, roster, reply.applied ? 'applied' : 'filed');
  };

  /** The member of the league's Discord server (or the group's) a username names, or the refusal. */
  const memberNamed = async (
    c: Context<Env>,
    viewer: Viewer,
    username: string,
  ): Promise<{ member: MemberRef } | Response> => {
    const found = await acting(c, viewer);
    if (found instanceof Response) return found;
    const { roster, actor } = found;
    // Asked before Discord is: nobody else can use the form to learn who is on the server. A
    // roster in no competition was checked by `acting` (its own officials only).
    if (actor !== null && (actor.guildId === null || !teamOfficials(db, actor, roster.teamId).ok)) {
      return forbidden(c);
    }
    try {
      for (const guildId of serversFor(roster, actor?.guildId ?? null)) {
        const member = await deps.gateway.findMember(guildId, username);
        if (member) return { member: { id: member.id, displayName: member.displayName } };
      }
      return failed(c, roster, { error: 'member_not_found' });
    } catch {
      return failed(c, roster, { error: 'discord_unreachable' });
    }
  };

  app.post('/teams/:slug/manage/add', async (c) => {
    const guarded = await guard(c);
    if (guarded instanceof Response) return guarded;
    const { viewer, form } = guarded;
    const role = ADDABLE_TEAM_ROLES.find((entry) => entry === field(form, 'role'));
    if (!role) {
      const roster = rosterToManage(db, c.req.param('slug'));
      return roster ? failed(c, roster, { error: 'invalid_role' }) : notFound(c);
    }
    const named = await memberNamed(c, viewer, field(form, 'username'));
    if (named instanceof Response) return named;
    const note = field(form, 'note') || null;
    return submit(c, viewer, {
      kind: 'team_member_add',
      member: named.member,
      role,
      teamId: null,
      note,
    });
  });

  app.post('/teams/:slug/manage/owner', async (c) => {
    const guarded = await guard(c);
    if (guarded instanceof Response) return guarded;
    const { viewer, form } = guarded;
    const named = await memberNamed(c, viewer, field(form, 'username'));
    if (named instanceof Response) return named;
    const note = field(form, 'note') || null;
    return submit(c, viewer, { kind: 'team_owner', member: named.member, teamId: null, note });
  });

  app.post('/teams/:slug/manage/remove', async (c) => {
    const guarded = await guard(c);
    if (guarded instanceof Response) return guarded;
    const { viewer, form } = guarded;
    const roster = rosterToManage(db, c.req.param('slug'));
    if (!roster) return notFound(c);
    // The name comes from the database, not the form: only a current official can be removed.
    const id = field(form, 'member');
    const official = SNOWFLAKE.test(id)
      ? listTeamStaff(db, roster.teamId).find((member) => member.discordUserId === id)
      : undefined;
    if (!official) return failed(c, roster, { error: 'not_on_team' });
    const member = { id, displayName: official.displayName };
    const note = field(form, 'note') || null;
    return submit(c, viewer, { kind: 'team_member_remove', member, teamId: null, note });
  });

  app.post('/teams/:slug/manage/leave', async (c) => {
    const guarded = await guard(c);
    if (guarded instanceof Response) return guarded;
    const { viewer, form } = guarded;
    if (field(form, 'confirm') !== 'yes') {
      const roster = rosterToManage(db, c.req.param('slug'));
      return roster ? back(c, roster, '') : notFound(c);
    }
    return submit(c, viewer, {
      kind: 'team_member_remove',
      member: null,
      teamId: null,
      note: null,
    });
  });

  app.post('/teams/:slug/manage/requests/:id/withdraw', async (c) => {
    const guarded = await guard(c);
    if (guarded instanceof Response) return guarded;
    const found = await acting(c, guarded.viewer);
    if (found instanceof Response) return found;
    const { roster, actor } = found;
    const id = c.req.param('id');
    if (!ROW_ID.test(id) || actor === null) return notFound(c);
    const reply = withdrawRequest(db, actor, { requestId: Number(id) }, deps.now());
    if (!reply.ok) return failed(c, roster, reply, 'requests');
    await announceDecision(discord, reply);
    return done(c, roster, 'withdrawn', 'requests');
  });
}
