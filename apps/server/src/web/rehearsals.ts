import { randomInt } from 'node:crypto';
import {
  broadcastSettingsSchema,
  findGuildLeague,
  listLeagueMatches,
  type LeagueMatch,
} from '@ligo/db';
import type { Context, Hono } from 'hono';
import { t, type MessageKey } from '../i18n/index.ts';
import {
  myOverlayLink,
  overlayToken,
  readBroadcast,
  runningCountdown,
} from '../services/broadcasts.ts';
import { gameMapsOf, mapKey } from '../services/game-maps.ts';
import type { Actor } from '../services/permissions.ts';
import {
  chooseRehearsalMvp,
  myRehearsal,
  playRehearsalStep,
  recordRehearsalGame,
  rehearsalBoard,
  rehearsalMvp,
  rehearsalTeams,
  rehearsalVetoConfig,
  rehearsalVetoState,
  setRehearsalCountdown,
  setRehearsalSettings,
  startRehearsal,
} from '../services/rehearsals.ts';
import type { Env, Viewer } from './app.ts';
import {
  countdownOfForm,
  eventErrorOf,
  field,
  gameOfForm,
  mvpCardData,
  settingsOfForm,
  streamEventAction,
  eventsCardOf,
} from './match-staff.ts';
import { uploaderPolicy } from './replay-page.ts';
import { EVENT_ACTIONS } from './stream-event-forms.ts';
import { mvpCard, mvpChoiceOfForm, mvpTabQuery } from './pages/mvp.ts';
import { MVP_SCENES, OVERLAY_SCENES } from './pages/overlays.ts';
import { competitionHasReplays } from '../services/games.ts';
import {
  isRehearsalPageError,
  REHEARSAL_DONE,
  rehearsalPage,
  type RehearsalFlash,
  type RehearsalPageData,
} from './pages/rehearsal.ts';
import { webActor } from './roles.ts';
import type { RouteKit } from './route-kit.ts';

// A caster's rehearsal (maintainer, 13 December 2026): `/matches/:id/rehearsal`, reached from a
// match's broadcast page, for the league's staff and accredited commentators. The match only
// tells which league: the rehearsal is the caster's own, with their own scenes.

const ROW_ID = /^[1-9]\d{0,9}$/;
const ACTIONS = ['start', 'step', 'game', 'countdown', 'mvp', 'settings'] as const;
const integerOf = (value: string) => (/^\d{1,3}$/.test(value) ? Number(value) : -1);
const idOf = (value: string) => (ROW_ID.test(value) ? Number(value) : -1);

function flashOf(c: Context<Env>): RehearsalFlash {
  const done = REHEARSAL_DONE.find((entry) => entry === c.req.query('rehearsal'));
  if (done) return { done };
  const error = c.req.query('rehearsal_error');
  return isRehearsalPageError(error) ? { error } : null;
}

export function rehearsalRoutes(app: Hono<Env>, kit: RouteKit): void {
  const { deps, notFound, forbidden, guard, render } = kit;
  const { db, locale } = deps;

  /** The match and the viewer as staff or commentator of its league, or the refusal. */
  const access = async (c: Context<Env>, viewer: Viewer) => {
    const id = c.req.param('id') ?? '';
    const [found] = ROW_ID.test(id) ? listLeagueMatches(db, { matchId: Number(id) }) : [];
    if (!found) return notFound(c);
    const actor = await webActor(db, deps.roles, viewer, found.competitionId, deps.now());
    if (!actor) return forbidden(c);
    const mine = myRehearsal(db, actor, found.id);
    if (!mine.ok) return mine.error === 'not_found' ? notFound(c) : forbidden(c);
    const league = actor.guildId ? findGuildLeague(db, actor.guildId) : undefined;
    if (league?.competition.id !== found.competitionId) return forbidden(c);
    return { found, actor, league, rehearsal: mine.rehearsal };
  };

  const pageData = (
    viewer: Viewer,
    actor: Actor,
    found: LeagueMatch,
    league: NonNullable<ReturnType<typeof findGuildLeague>>,
    rehearsal: Extract<ReturnType<typeof myRehearsal>, { ok: true }>['rehearsal'],
    flash: RehearsalFlash,
  ): RehearsalPageData => {
    const login = deps.login;
    const hasMvp = competitionHasReplays(db, found.competitionId);
    const link = login
      ? myOverlayLink(db, actor, { matchId: found.id, renew: false }, deps.now())
      : null;
    const token = login && link?.ok ? overlayToken(login.secret, link.link) : null;
    const ownAddresses =
      login && token
        ? OVERLAY_SCENES.filter((scene) => hasMvp || !MVP_SCENES.includes(scene)).map((scene) => ({
            scene,
            label: t(locale, `overlay.scene.${scene}` as MessageKey),
            url: new URL(
              `/overlay/${token}/rehearsal/${scene}`,
              deps.overlayOrigin ?? login.publicUrl,
            ).href,
          }))
        : [];
    const names = new Map(
      gameMapsOf(db, league.competition.title).map((map) => [map.key, map.name]),
    );
    const nameOf = (map: string) => names.get(mapKey(map)) ?? map;
    const formats = [1, 3, 5].filter(
      (bestOf) => rehearsalVetoConfig(league, { best_of: bestOf, pool: [] }) !== null,
    );
    const teams = rehearsalTeams(db, found);
    const board = rehearsal ? rehearsalBoard(league, rehearsal) : [];
    const bestOf = rehearsal?.best_of ?? found.bestOf;
    const maps: (string | null)[] = Array.from({ length: bestOf }, () => null);
    for (const slot of board) {
      if (slot.game !== null && slot.map !== null && slot.game <= bestOf)
        maps[slot.game - 1] = nameOf(slot.map);
    }
    const teamNames = rehearsal
      ? { a: rehearsal.teams.a.name, b: rehearsal.teams.b.name }
      : { a: found.a.name, b: found.b.name };
    return {
      matchId: found.id,
      names: teamNames,
      timeZone: league.competition.schedulingJson.time_zone,
      csrf: viewer.csrf,
      rehearsal: true,
      broadcast: {
        bestOf,
        maps,
        onAir: true,
        canManageLinks: false,
        live: rehearsal?.live ?? { games: [], current: 1 },
        settings: rehearsal?.settings ?? broadcastSettingsSchema.parse({}),
        countdownAt: rehearsal ? runningCountdown(rehearsal.settings, deps.now()) : null,
        ownAddresses,
        activeLinks: [],
      },
      teams,
      chosen: {
        a: rehearsal?.teams.a.team_id ?? found.a.teamId,
        b: rehearsal?.teams.b.team_id ?? found.b.teamId,
        bestOf: formats.includes(bestOf) ? bestOf : (formats[0] ?? 1),
      },
      formats,
      started: rehearsal !== null,
      veto: rehearsal ? rehearsalVetoState(league, rehearsal) : null,
      vetoLines: board.flatMap((slot) =>
        slot.map === null
          ? []
          : [
              {
                action: slot.action,
                team: slot.side === null ? null : teamNames[slot.side],
                map: nameOf(slot.map),
              },
            ],
      ),
      mapNames: Object.fromEntries(
        (rehearsal?.pool ?? []).map((map) => [map, nameOf(map)] as const),
      ),
      flash,
    };
  };

  app.get('/matches/:id/rehearsal', async (c) => {
    const viewer = c.get('viewer');
    if (!deps.login) return notFound(c);
    if (!viewer) return c.redirect(`/auth/login?next=${encodeURIComponent(c.req.path)}`, 303);
    const target = await access(c, viewer);
    if (target instanceof Response) return target;
    const { found, actor, league, rehearsal } = target;
    // The caster's own addresses are on it: never kept by a shared cache.
    c.header('Cache-Control', 'private, no-store');
    const data = pageData(viewer, actor, found, league, rehearsal, flashOf(c));
    const mvp =
      rehearsal && competitionHasReplays(db, found.competitionId)
        ? mvpCard(
            locale,
            mvpCardData(
              deps,
              data,
              { a: rehearsal.teams.a.tag, b: rehearsal.teams.b.tag },
              rehearsalMvp(league, rehearsal),
              c.req.query('mvp'),
            ),
          )
        : '';
    const events = eventsCardOf(deps, viewer, found, data, {
      rehearsal: true,
      canSet: false,
      live: data.broadcast.live,
      settings: readBroadcast(db, found.competitionId).settings.events,
    });
    if (events.watcher) c.header('Content-Security-Policy', uploaderPolicy(deps, true));
    return render(c, rehearsalPage(locale, { ...data, events, mvp }));
  });

  // The stream's events (beta) on the caster's rehearsal scenes: their controls only.
  app.post('/matches/:id/rehearsal/:action{events-[a-z]+}', async (c) => {
    const what = EVENT_ACTIONS.find((entry) => entry === c.req.param('action'));
    if (!what || what === 'events-settings' || what === 'events-preset') return notFound(c);
    const guarded = await guard(c);
    if (guarded instanceof Response) return guarded;
    const target = await access(c, guarded.viewer);
    if (target instanceof Response) return target;
    const { found, actor } = target;
    const reply = streamEventAction(
      db,
      actor,
      found.id,
      'rehearsal',
      what,
      guarded.form,
      locale,
      deps.now(),
    );
    const page = `/matches/${String(found.id)}/rehearsal`;
    if (!reply.ok)
      return reply.error === 'not_staff' || reply.error === 'not_linked'
        ? forbidden(c)
        : c.redirect(`${page}?rehearsal_error=${eventErrorOf(reply.error)}#events`, 303);
    return c.redirect(`${page}#events`, 303);
  });

  app.post('/matches/:id/rehearsal/:action', async (c) => {
    const what = ACTIONS.find((entry) => entry === c.req.param('action'));
    if (!what) return notFound(c);
    const guarded = await guard(c);
    if (guarded instanceof Response) return guarded;
    const target = await access(c, guarded.viewer);
    if (target instanceof Response) return target;
    const { found, actor } = target;
    const { form } = guarded;
    const now = deps.now();
    const matchId = found.id;
    const reply =
      what === 'start'
        ? startRehearsal(
            db,
            actor,
            {
              matchId,
              teamA: idOf(field(form, 'team_a')),
              teamB: idOf(field(form, 'team_b')),
              bestOf: integerOf(field(form, 'best_of')),
            },
            now,
          )
        : what === 'step'
          ? playRehearsalStep(
              db,
              actor,
              { matchId, step: integerOf(field(form, 'step')), choice: field(form, 'choice') },
              now,
              () => (randomInt(2) === 0 ? 'A' : 'B'),
            )
          : what === 'game'
            ? recordRehearsalGame(db, actor, { matchId, ...gameOfForm(form) }, now)
            : what === 'countdown'
              ? setRehearsalCountdown(db, actor, { matchId, countdown: countdownOfForm(form) }, now)
              : what === 'mvp'
                ? chooseRehearsalMvp(db, actor, { matchId, choice: mvpChoiceOfForm(form) }, now)
                : setRehearsalSettings(db, actor, { matchId, settings: settingsOfForm(form) }, now);
    const page = `/matches/${String(matchId)}/rehearsal`;
    if (!reply.ok) {
      if (reply.error === 'not_staff' || reply.error === 'not_linked') return forbidden(c);
      const error = isRehearsalPageError(reply.error) ? reply.error : 'invalid';
      return c.redirect(`${page}?rehearsal_error=${error}`, 303);
    }
    if (what === 'mvp') return c.redirect(`${page}${mvpTabQuery(form)}`, 303);
    // A veto, score or countdown click shows itself where it was made: no notice each time.
    if (what === 'step' || what === 'game' || what === 'countdown') return c.redirect(page, 303);
    return c.redirect(`${page}?rehearsal=${what === 'start' ? 'started' : 'settings'}`, 303);
  });
}
