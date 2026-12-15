import { randomInt } from 'node:crypto';
import { findGuildLeague, listLeagueMatches, schema, type LeagueMatch } from '@ligo/db';
import { eq } from 'drizzle-orm';
import type { Context, Hono } from 'hono';
import { html } from 'hono/html';
import { announceVetoReset, postVeto, refreshVeto } from '../discord/veto-message.ts';
import { actsFor, matchRolesOf } from '../services/permissions.ts';
import { chooseVetoStep, readVeto, resetVeto, startVeto, vetoAudience } from '../services/veto.ts';
import type { Env, Viewer } from './app.ts';
import type { Html } from './layout.ts';
import {
  isVetoError,
  VETO_DONE,
  VETO_RESET_REASON_MAX,
  vetoLink,
  vetoMarker,
  vetoSection,
  vetoBand,
  vetoSequence,
  vetoTab,
  type VetoDone,
  type VetoFlash,
  type VetoSectionData,
} from './pages/veto.ts';
import type { RouteKit } from './route-kit.ts';
import { mapPictureUrls } from '../services/game-maps.ts';
import { matchPage } from '../services/site.ts';
import { matchFrame, vetoSummary } from './pages/match.ts';
import { webActor } from './roles.ts';
import { matchPostChannel } from '../services/match-channels.ts';

// The map veto on the website (phase 3e, design doc section 5): `/matches/:id/veto` for the two
// sides and league staff, through the same service as `/match veto` and its buttons. A veto
// started here is posted in the league's schedule channel with the bot's buttons (M-32); a
// choice made here edits that message. Every route asks who the viewer is again.

const ROW_ID = /^[1-9]\d{0,9}$/;
const MARKER = /^(?:-1|\d{1,4})$/;
const field = (form: Record<string, unknown>, name: string) =>
  typeof form[name] === 'string' ? form[name] : '';
// A fair coin from the system's random source (O-11, O-12), as in Discord.
const coin = () => (randomInt(2) === 0 ? ('a' as const) : ('b' as const));

function flashOf(c: Context<Env>): VetoFlash {
  const done = VETO_DONE.find((entry) => entry === c.req.query('veto'));
  if (done) return { done };
  const error = c.req.query('veto_error');
  return isVetoError(error) ? { error } : null;
}

export function vetoRoutes(
  app: Hono<Env>,
  kit: RouteKit,
): { link: (c: Context<Env>, matchId: number) => Html | string } {
  const { deps, render, notFound, forbidden, guard } = kit;
  const { db, locale } = deps;
  const discord = { db, gateway: deps.gateway, locale, publicUrl: deps.login?.publicUrl };

  /** The match's link to its veto, for the sides of a match still to play; the database only. */
  const link = (c: Context<Env>, matchId: number): Html | string => {
    const viewer = c.get('viewer');
    const [found] = listLeagueMatches(db, { matchId });
    if (!viewer || found?.status !== 'scheduled') return '';
    const held = matchRolesOf(db, viewer.playerId, found.seasonId);
    const side = actsFor(held, found, 'a') || actsFor(held, found, 'b');
    return side ? vetoLink(locale, found.id) : '';
  };

  const matchOf = (c: Context<Env>): LeagueMatch | undefined => {
    const id = c.req.param('id') ?? '';
    return ROW_ID.test(id) ? listLeagueMatches(db, { matchId: Number(id) })[0] : undefined;
  };

  /** What the viewer sees of the veto, or null when they do not follow it. */
  const sectionFor = async (
    c: Context<Env>,
    viewer: Viewer,
    found: LeagueMatch,
  ): Promise<VetoSectionData | null> => {
    const actor = await webActor(db, deps.roles, viewer, found.competitionId, deps.now());
    if (!actor) return null;
    const audience = vetoAudience(db, actor, found);
    if (!audience.follows) return null;
    const view = readVeto(db, found, deps.now());
    const league = actor.guildId ? findGuildLeague(db, actor.guildId) : undefined;
    const competition = db
      .select({ scheduling: schema.competition.schedulingJson, title: schema.competition.title })
      .from(schema.competition)
      .where(eq(schema.competition.id, found.competitionId))
      .get();
    return {
      staff: audience.staff,
      matchId: found.id,
      names: { a: found.a.name, b: found.b.name },
      bestOf: found.bestOf,
      view,
      sides: audience.sides,
      staffActs: audience.staffActs,
      canStart:
        view === null &&
        found.status === 'scheduled' &&
        league !== undefined &&
        (audience.staff || audience.sides.length > 0),
      canReset: view !== null && found.status === 'scheduled' && audience.staff,
      confirmStart: c.req.query('confirm') === 'start',
      scheduledAt: found.scheduledAt,
      timeZone: competition?.scheduling.time_zone ?? 'Europe/Paris',
      pictures: competition ? mapPictureUrls(db, competition.title) : {},
      csrf: viewer.csrf,
      flash: flashOf(c),
    };
  };

  // The match's Veto tab: the choices for its sides and staff, the veto as it went for anyone.
  app.get('/matches/:id/veto', async (c) => {
    const viewer = c.get('viewer');
    const found = matchOf(c);
    const page = found ? matchPage(db, found.id) : null;
    if (!found || !page?.ok) return notFound(c);
    const data = viewer ? await sectionFor(c, viewer, found) : null;
    if (!data) {
      // Those who do not take part see the veto as the match page does: once its games are in.
      const view = page.veto.length > 0 ? readVeto(db, found, deps.now()) : null;
      const content = view
        ? html`${vetoBand(locale, view, page.mapPictures)} ${vetoSequence(locale, view)}`
        : vetoSummary(locale, page);
      return render(c, matchFrame(locale, page, { kind: 'veto' }, content, { staff: false }));
    }
    // Each side sees its own choices: kept by no shared cache.
    c.header('Cache-Control', 'private, no-store');
    return render(
      c,
      matchFrame(locale, page, { kind: 'veto' }, vetoTab(locale, data), {
        staff: data.staff ?? false,
      }),
    );
  });

  // Asked by the page every few seconds: nothing (204) while the veto has not moved since it
  // last showed, so the page stays as it is; the new section otherwise.
  app.get('/matches/:id/veto/live', async (c) => {
    const viewer = c.get('viewer');
    const found = matchOf(c);
    const shown = c.req.query('step') ?? '';
    if (!viewer || !found || !MARKER.test(shown)) return notFound(c);
    const data = await sectionFor(c, viewer, found);
    if (!data) return notFound(c);
    c.header('Cache-Control', 'private, no-store');
    if (vetoMarker(data.view) === Number(shown)) return c.body(null, 204);
    return c.html(vetoSection(locale, { ...data, flash: null, confirmStart: false }));
  });

  const back = (c: Context<Env>, matchId: number, query: string) =>
    c.redirect(`/matches/${String(matchId)}/veto?${query}`, 303);
  const done = (c: Context<Env>, matchId: number, what: VetoDone) =>
    back(c, matchId, `veto=${what}`);
  const failed = (c: Context<Env>, matchId: number, error: string) =>
    back(c, matchId, `veto_error=${isVetoError(error) ? error : 'not_your_match'}`);

  /** The match and the viewer as the services know them, with their Discord roles now. */
  const acting = async (c: Context<Env>, viewer: Viewer) => {
    const found = matchOf(c);
    if (!found) return notFound(c);
    const actor = await webActor(db, deps.roles, viewer, found.competitionId, deps.now());
    if (!actor) return forbidden(c);
    return { found, actor };
  };

  app.post('/matches/:id/veto/start', async (c) => {
    const guarded = await guard(c);
    if (guarded instanceof Response) return guarded;
    const target = await acting(c, guarded.viewer);
    if (target instanceof Response) return target;
    const { found, actor } = target;
    const reply = startVeto(db, actor, { matchId: found.id }, deps.now(), coin);
    if (!reply.ok) return failed(c, found.id, reply.error);
    const guild = actor.guildId ? findGuildLeague(db, actor.guildId)?.guild : undefined;
    const channelId = guild ? matchPostChannel(db, guild, found.id) : null;
    const posted = channelId !== null && (await postVeto(discord, channelId, reply));
    return done(c, found.id, posted ? 'started' : 'started_unposted');
  });

  app.post('/matches/:id/veto/choose', async (c) => {
    const guarded = await guard(c);
    if (guarded instanceof Response) return guarded;
    const target = await acting(c, guarded.viewer);
    if (target instanceof Response) return target;
    const { found, actor } = target;
    const step = field(guarded.form, 'step');
    const reply = chooseVetoStep(
      db,
      actor,
      {
        matchId: found.id,
        step: /^\d{1,4}$/.test(step) ? Number(step) : -1,
        choice: field(guarded.form, 'choice'),
      },
      deps.now(),
      coin,
    );
    if (!reply.ok) return failed(c, found.id, reply.error);
    await refreshVeto(discord, reply.view);
    return done(c, found.id, 'chosen');
  });

  // Staff only, checked again by the service; the reason goes into the audit log and Discord.
  app.post('/matches/:id/veto/reset', async (c) => {
    const guarded = await guard(c);
    if (guarded instanceof Response) return guarded;
    const target = await acting(c, guarded.viewer);
    if (target instanceof Response) return target;
    const { found, actor } = target;
    const reason = field(guarded.form, 'reason').trim().slice(0, VETO_RESET_REASON_MAX);
    const reply = resetVeto(db, actor, { matchId: found.id, reason }, deps.now());
    if (!reply.ok) return failed(c, found.id, reply.error);
    const guild = actor.guildId ? findGuildLeague(db, actor.guildId)?.guild : undefined;
    const channelId = guild ? matchPostChannel(db, guild, found.id) : null;
    await announceVetoReset(discord, reply, reason, channelId);
    return done(c, found.id, 'reset');
  });

  return { link };
}
