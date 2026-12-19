import { nextMatchStatus, type MatchAction } from '@ligo/core';
import {
  findGuildLeague,
  latestScoreEvidence,
  listLeagueMatches,
  matchScreenshots,
  schema,
  type Db,
  type GuildLeague,
  type BroadcastLive,
  type LeagueMatch,
  type StreamEventSettings,
} from '@ligo/db';
import { eq } from 'drizzle-orm';
import type { Context, Hono } from 'hono';
import {
  announceForfeit,
  announceMatchTime,
  announceStaffResult,
} from '../discord/staff-actions.ts';
import { announceReportDecision } from '../discord/staff-decisions.ts';
import { t, type Locale, type MessageKey } from '../i18n/index.ts';
import { isCommentator } from '../services/accreditations.ts';
import {
  broadcastMvp,
  chooseBroadcastMvp,
  myOverlayLink,
  overlayLinks,
  overlayToken,
  putOnAir,
  readBroadcast,
  revokeOverlayLink,
  recordBroadcastGame,
  runningCountdown,
  setBroadcastCountdown,
  setBroadcastSettings,
  type CountdownRequest,
} from '../services/broadcasts.ts';
import { gameMapsOf, mapKey } from '../services/game-maps.ts';
import { vetoBoardOf } from '../services/veto.ts';
import { isCupMatch } from '../services/cup-rules.ts';
import { competitionHasReplays } from '../services/games.ts';
import { matchForfeitCounts, recordForfeit } from '../services/forfeits.ts';
import { requireStaff, type Actor } from '../services/permissions.ts';
import { rejectResult, validateResult, voidMatch } from '../services/reports.ts';
import { enterResult, OPEN_STATUSES } from '../services/results.ts';
import { readMatchTime, setMatchTime } from '../services/scheduling.ts';
import { replayMatch } from '../services/replay-uploads.ts';
import { mossOverview, setMossHold } from '../services/moss.ts';
import { validationBlockers } from '../services/validation-gates.ts';
import {
  controlStreamEvents,
  setStreamEventSettings,
  type EventScope,
  type StreamEventError,
} from '../services/stream-events.ts';
import {
  EVENT_ACTIONS,
  eventControlOfForm,
  eventPresetOfForm,
  eventSettingsOfForm,
  type EventAction,
} from './stream-event-forms.ts';
import type { Env, Viewer } from './app.ts';
import type { Html } from './layout.ts';
import {
  isStaffError,
  STAFF_DONE,
  broadcastLinkCard,
  broadcastPage,
  staffPanel,
  type BroadcastPanelData,
  type StaffBroadcastAddress,
  type StaffDone,
  type StaffFlash,
} from './pages/match-staff.ts';
import { mvpCard, mvpChoiceOfForm, mvpTabOf, mvpTabQuery } from './pages/mvp.ts';
import { mvpShown, type MatchMvp } from '../services/match-mvp.ts';
import { MVP_SCENES, OVERLAY_SCENES, type OverlayScene } from './pages/overlays.ts';
import {
  mapNamesOfForm,
  mapsOfForm,
  screenshotsOfForm,
  seriesMapsOf,
} from './pages/score-fields.ts';
import { seasonMapPool, storedMapNames } from '../services/series.ts';
import { uploaderConfig, uploaderPolicy, watcherConfig } from './replay-page.ts';
import type { EventsCardData } from './pages/stream-events.ts';
import { eventsOf, streamOffset } from '../services/stream-event-plan.ts';
import type { RouteKit } from './route-kit.ts';
import { screenshotBodyLimit } from './screenshot-limit.ts';
import { webActor } from './roles.ts';

// The staff panel on the match page (phase 3f; design doc section 3): league staff enter or
// correct a result, validate or refuse a report, set the time, record a forfeit and annul a match, through the
// same services as the staff queue, with the same Discord announcements. Staff is asked of
// Discord on every request and checked again by the service.

const ROW_ID = /^[1-9]\d{0,9}$/;
const ACTIONS = [
  'validate',
  'reject',
  'void',
  'forfeit',
  'time',
  'moss-hold',
  'moss-release',
] as const;
const BROADCAST_ACTIONS = [
  'on-air',
  'game',
  'countdown',
  'mvp',
  'settings',
  'renew',
  'revoke',
] as const;
const DONE = {
  validate: 'validated',
  reject: 'rejected',
  void: 'voided',
  forfeit: 'forfeited',
  time: 'timed',
  'moss-hold': 'moss_held',
  'moss-release': 'moss_released',
} as const satisfies Record<(typeof ACTIONS)[number], StaffDone>;
/** A page's event action: league staff's settings or preset, else a caster's control. */
export function streamEventAction(
  db: Db,
  actor: Actor,
  matchId: number,
  scope: EventScope,
  what: EventAction,
  form: Record<string, unknown>,
  locale: Locale,
  now: number,
): { ok: true } | { ok: false; error: StreamEventError } {
  if (what === 'events-settings')
    return setStreamEventSettings(db, actor, { matchId, settings: eventSettingsOfForm(form) }, now);
  if (what === 'events-preset') {
    const preset = eventPresetOfForm(form);
    return preset
      ? setStreamEventSettings(db, actor, { matchId, preset }, now)
      : { ok: false, error: 'invalid' };
  }
  const control = eventControlOfForm(what, form, t(locale, 'web.events.samplePlayer'));
  return control
    ? controlStreamEvents(db, actor, { matchId, scope, control }, now)
    : { ok: false, error: 'invalid' };
}

/** The page's error for an event action that was refused. */
export const eventErrorOf = (error: StreamEventError) =>
  error === 'events_off' || error === 'not_on_air' || error === 'no_rehearsal'
    ? error
    : 'events_invalid';

/** The events card of the broadcast or rehearsal page, from the scenes' live state. */
export function eventsCardOf(
  deps: RouteKit['deps'],
  viewer: Viewer,
  found: LeagueMatch,
  data: Pick<BroadcastPanelData, 'matchId' | 'csrf' | 'timeZone'>,
  source: {
    rehearsal: boolean;
    canSet: boolean;
    live: BroadcastLive;
    settings: StreamEventSettings;
  },
): EventsCardData {
  const live = eventsOf(source.live);
  return {
    matchId: data.matchId,
    csrf: data.csrf,
    timeZone: data.timeZone,
    rehearsal: source.rehearsal,
    canSet: source.canSet && !source.rehearsal,
    settings: source.settings,
    live,
    offsetMs: streamOffset(live, source.settings),
    watcher: watcherConfig(deps, viewer, found, source.rehearsal ? 'rehearsal' : 'live'),
  };
}

export const field = (form: Record<string, unknown>, name: string) =>
  typeof form[name] === 'string' ? form[name] : '';
// A score typed in the form: digits only, as the report form takes.
const scoreOf = (value: string) => (/^\d{1,3}$/.test(value) ? Number(value) : -1);
const integerOf = (value: string) => (/^\d{1,3}$/.test(value) ? Number(value) : -1);
const optionalIntegerOf = (value: string) =>
  value === '' ? null : /^\d{1,3}$/.test(value) ? Number(value) : -1;

function cameraOfForm(form: Record<string, unknown>, prefix: string) {
  const name = field(form, `${prefix}_name`);
  const handle = field(form, `${prefix}_handle`);
  const cameraUrl = field(form, `${prefix}_camera_url`);
  return {
    name,
    handle,
    camera_url: cameraUrl === '' ? null : cameraUrl,
    in_obs: field(form, `${prefix}_in_obs`) === 'yes',
  };
}

export function settingsOfForm(form: Record<string, unknown>) {
  const guest = cameraOfForm(form, 'guest');
  return {
    caster_count: integerOf(field(form, 'caster_count')),
    casters: Array.from({ length: 3 }, (_, index) => cameraOfForm(form, `caster_${String(index)}`)),
    guest: guest.name || guest.handle || guest.camera_url || guest.in_obs ? guest : null,
    host_count: integerOf(field(form, 'host_count')),
    hosts: Array.from({ length: 3 }, (_, index) => cameraOfForm(form, `host_${String(index)}`)),
    show_maps: field(form, 'show_maps') === 'yes',
  };
}

/** The countdown's card: its Stop button, so many minutes, or a time of day. */
export function countdownOfForm(form: Record<string, unknown>): CountdownRequest {
  if (field(form, 'stop') === 'yes') return 'stop';
  const minutes = field(form, 'minutes');
  return minutes === '' ? { time: field(form, 'time') } : { minutes: integerOf(minutes) };
}

/** One map's line of the live score: which map, who won it (`none` undoes it), its rounds. */
export function gameOfForm(form: Record<string, unknown>) {
  const winner = field(form, 'winner');
  return {
    game: integerOf(field(form, 'game')),
    winner: winner === 'none' ? null : winner,
    scoreA: optionalIntegerOf(field(form, 'score_a')),
    scoreB: optionalIntegerOf(field(form, 'score_b')),
  };
}

/** The casters' leaderboard, the same on the broadcast page and in a rehearsal. */
export function mvpCardData(
  deps: RouteKit['deps'],
  data: BroadcastPanelData,
  tags: { a: string | null; b: string | null },
  mvp: MatchMvp,
  tab: string | undefined,
) {
  const { live, onAir } = data.broadcast;
  const names = new Map(gameMapsOf(deps.db, 'r6').map((map) => [map.key, map.name]));
  const page = `/matches/${String(data.matchId)}/${data.rehearsal ? 'rehearsal' : 'broadcast'}`;
  return {
    page,
    action: data.rehearsal ? `${page}/mvp` : `/matches/${String(data.matchId)}/staff/broadcast/mvp`,
    csrf: data.csrf,
    names: data.names,
    tags: { a: tags.a ?? data.names.a, b: tags.b ?? data.names.b },
    mvp,
    tab: mvpTabOf(tab),
    shown: { map: mvpShown(mvp, live, 'map'), match: mvpShown(mvp, live, 'match') },
    typed: live.games.map((game) =>
      game.score_a === null || game.score_b === null ? null : game.score_a + game.score_b,
    ),
    canShow: onAir,
    mapName: (map: string | null) => (map === null ? '?' : (names.get(mapKey(map)) ?? map)),
  };
}

function flashOf(c: Context<Env>): StaffFlash {
  const done = STAFF_DONE.find((entry) => entry === c.req.query('staff'));
  if (done) return { done };
  const error = c.req.query('staff_error');
  return isStaffError(error) ? { error } : null;
}

export function matchStaffRoutes(
  app: Hono<Env>,
  kit: RouteKit,
): {
  panel: (c: Context<Env>, matchId: number) => Promise<Html | string>;
  role: (c: Context<Env>, matchId: number) => Promise<'staff' | 'commentator' | null>;
} {
  const { deps, notFound, forbidden, guard, render } = kit;
  const { db, locale } = deps;
  const discord = {
    db,
    gateway: deps.gateway,
    assets: deps.assets,
    evidence: deps.evidence,
    locale,
  };

  /** The viewer as staff of the match's league or of its division (M-05), or null. */
  const staffOf = async (viewer: Viewer, found: LeagueMatch): Promise<Actor | null> => {
    const actor = await webActor(db, deps.roles, viewer, found.competitionId, deps.now());
    return actor && requireStaff(db, actor, { matchId: found.id }).ok ? actor : null;
  };

  const vetoStartedAt = (matchId: number): number | null =>
    db
      .select({ at: schema.match.vetoStartedAt })
      .from(schema.match)
      .where(eq(schema.match.id, matchId))
      .get()?.at ?? null;

  /** Whether the viewer is the match's staff (its tab), a commentator, or neither. */
  const role = async (
    c: Context<Env>,
    matchId: number,
  ): Promise<'staff' | 'commentator' | null> => {
    const viewer = c.get('viewer');
    const [found] = listLeagueMatches(db, { matchId });
    if (!viewer || !found) return null;
    const actor = await webActor(db, deps.roles, viewer, found.competitionId, deps.now());
    if (!actor) return null;
    const staff = requireStaff(db, actor, { matchId: found.id });
    if (staff.ok && staff.league.competition.id === found.competitionId) return 'staff';
    return isCommentator(db, found.competitionId, actor.user.id) ? 'commentator' : null;
  };

  /** The staff panel, for league staff of the match's league; nothing for anyone else. */
  const panel = async (c: Context<Env>, matchId: number): Promise<Html | string> => {
    const viewer = c.get('viewer');
    const [found] = listLeagueMatches(db, { matchId });
    if (!viewer || !found) return '';
    const actor = await webActor(db, deps.roles, viewer, found.competitionId, deps.now());
    if (!actor) return '';
    const staff = requireStaff(db, actor, { matchId: found.id });
    const isStaff = staff.ok && staff.league.competition.id === found.competitionId;
    const commentator = isCommentator(db, found.competitionId, actor.user.id);
    if (!isStaff && !commentator) return '';
    const league = actor.guildId ? findGuildLeague(db, actor.guildId) : undefined;
    if (!league || league.competition.id !== found.competitionId) return '';
    const { rulesetJson } = league.competition;
    const allows = (action: MatchAction) =>
      nextMatchStatus({
        status: found.status,
        action,
        actor: 'staff',
        validation: rulesetJson.result_validation,
      }).ok;
    const single = found.bestOf === 1;
    const evidence = allows('validate') ? latestScoreEvidence(db, found.id) : undefined;
    // A cup forfeit settles a whole series too.
    const counts =
      (single || isCupMatch(found)) && allows('forfeit') ? matchForfeitCounts(db, found.id) : null;
    // Commentators see only the way to the broadcast page; staff see it in their panel.
    if (!isStaff) return broadcastLinkCard(locale, found.id);
    return staffPanel(locale, {
      matchId: found.id,
      names: { a: found.a.name, b: found.b.name },
      maps: seriesMapsOf(found, storedMapNames(db, found.id), seasonMapPool(db, found.seasonId)),
      entry: OPEN_STATUSES.includes(found.status)
        ? { correcting: found.status === 'validated' }
        : null,
      report: evidence
        ? {
            evidenceId: evidence.id,
            score:
              found.series ?? (found.game ? { a: found.game.scoreA, b: found.game.scoreB } : null),
          }
        : null,
      forfeit: counts && { counts: { a: counts.a, b: counts.b }, thresholds: counts.thresholds },
      canVoid: allows('void'),
      canTime: found.status === 'scheduled',
      vetoStarted: found.status === 'scheduled' && vetoStartedAt(found.id) !== null,
      gameScore: rulesetJson.game_score ?? null,
      // Shown whatever the match's status: staff check a result long after it counted.
      screenshots: matchScreenshots(db, found.id).map((shot) => ({
        evidenceId: shot.evidence.id,
        n: shot.n,
        map: shot.map,
        uploadedBy: shot.uploadedBy,
        at: shot.evidence.at,
        kept: shot.evidence.objectKey !== null && shot.evidence.deletedAt === null,
        url: shot.evidence.url,
        staffOnly: shot.evidence.visibility === 'staff',
      })),
      timeZone: league.competition.schedulingJson.time_zone,
      replays: competitionHasReplays(db, found.competitionId),
      moss: (() => {
        const overview = mossOverview(db, found);
        const any = overview.sides.a.length + overview.sides.b.length > 0;
        return overview.required || any ? overview : null;
      })(),
      waiverNeeded: found.status !== 'validated' && validationBlockers(db, found).length > 0,
      csrf: viewer.csrf,
      flash: flashOf(c),
    });
  };

  /** The broadcast page's data: each person sees their own addresses only. */
  const broadcastDataOf = (
    viewer: Viewer,
    actor: Actor,
    found: LeagueMatch,
    isStaff: boolean,
    competition: GuildLeague['competition'],
  ): BroadcastPanelData => {
    const addressesFor = (link: { id: number; nonce: string }): StaffBroadcastAddress[] => {
      const login = deps.login;
      if (!login) return [];
      const token = overlayToken(login.secret, link);
      const hasMvp = competitionHasReplays(db, found.competitionId);
      return OVERLAY_SCENES.filter((scene) => hasMvp || !MVP_SCENES.includes(scene)).map(
        (scene: OverlayScene) => ({
          scene,
          label: t(locale, `overlay.scene.${scene}` as MessageKey),
          url: new URL(`/overlay/${token}/${scene}`, deps.overlayOrigin ?? login.publicUrl).href,
        }),
      );
    };
    const broadcast = readBroadcast(db, found.competitionId);
    // Each map of the series by its name, once the veto has decided it.
    const names = new Map(gameMapsOf(db, competition.title).map((map) => [map.key, map.name]));
    const maps: (string | null)[] = Array.from({ length: found.bestOf }, () => null);
    for (const slot of vetoBoardOf(db, found, competition.rulesetJson) ?? []) {
      if (slot.game !== null && slot.map !== null && slot.game <= found.bestOf)
        maps[slot.game - 1] = names.get(mapKey(slot.map)) ?? slot.map;
    }
    const ownLink = deps.login
      ? myOverlayLink(db, actor, { matchId: found.id, renew: false }, deps.now())
      : null;
    return {
      matchId: found.id,
      names: { a: found.a.name, b: found.b.name },
      timeZone: competition.schedulingJson.time_zone,
      csrf: viewer.csrf,
      broadcast: {
        bestOf: found.bestOf,
        maps,
        onAir: broadcast.matchId === found.id,
        canManageLinks: isStaff,
        live: broadcast.live,
        settings: broadcast.settings,
        countdownAt: runningCountdown(broadcast.settings, deps.now()),
        ownAddresses: ownLink?.ok ? addressesFor(ownLink.link) : [],
        activeLinks: deps.login && isStaff ? overlayLinks(db, found.competitionId) : [],
      },
    };
  };

  app.get('/matches/:id/broadcast', async (c) => {
    const viewer = c.get('viewer');
    if (!deps.login) return notFound(c);
    if (!viewer) return c.redirect(`/auth/login?next=${encodeURIComponent(c.req.path)}`, 303);
    const id = c.req.param('id');
    const [found] = ROW_ID.test(id) ? listLeagueMatches(db, { matchId: Number(id) }) : [];
    if (!found) return notFound(c);
    const actor = await webActor(db, deps.roles, viewer, found.competitionId, deps.now());
    if (!actor) return forbidden(c);
    const staff = requireStaff(db, actor, { matchId: found.id });
    const isStaff = staff.ok && staff.league.competition.id === found.competitionId;
    if (!isStaff && !isCommentator(db, found.competitionId, actor.user.id)) return forbidden(c);
    const league = actor.guildId ? findGuildLeague(db, actor.guildId) : undefined;
    if (league?.competition.id !== found.competitionId) return forbidden(c);
    // Each person's own addresses are on it: never kept by a shared cache.
    c.header('Cache-Control', 'private, no-store');
    const data = broadcastDataOf(viewer, actor, found, isStaff, league.competition);
    const hasMvp = competitionHasReplays(db, found.competitionId);
    const replays = hasMvp && replayMatch(db, found.id).ok;
    const events = eventsCardOf(deps, viewer, found, data, {
      rehearsal: false,
      canSet: isStaff,
      live: data.broadcast.live,
      settings: data.broadcast.settings.events,
    });
    // The uploader and the round watcher read replays with the WebAssembly parser.
    if (replays || events.watcher) c.header('Content-Security-Policy', uploaderPolicy(deps, true));
    return render(
      c,
      broadcastPage(locale, {
        ...data,
        events,
        flash: flashOf(c),
        mvp: hasMvp
          ? mvpCard(
              locale,
              mvpCardData(
                deps,
                data,
                { a: found.a.tag, b: found.b.tag },
                broadcastMvp(db, found, league.competition, data.broadcast.live),
                c.req.query('mvp'),
              ),
            )
          : '',
        uploader: replays
          ? uploaderConfig(deps, viewer, found, { replays, raw: 'later', moss: null })
          : undefined,
      }),
    );
  });

  const back = (c: Context<Env>, matchId: number, query: string) =>
    c.redirect(`/matches/${String(matchId)}/staff?${query}`, 303);
  /** A refusal: someone who is not staff is refused outright; staff see why on the page. */
  const refused = (c: Context<Env>, matchId: number, error: string) =>
    error === 'not_staff' || error === 'not_linked'
      ? forbidden(c)
      : back(c, matchId, `staff_error=${isStaffError(error) ? error : 'wrong_status'}`);

  /** The match and the viewer as staff, or the response that refuses them. */
  const acting = async (c: Context<Env>, viewer: Viewer) => {
    const id = c.req.param('id') ?? '';
    const [found] = ROW_ID.test(id) ? listLeagueMatches(db, { matchId: Number(id) }) : [];
    if (!found) return notFound(c);
    const actor = await staffOf(viewer, found);
    if (!actor) return forbidden(c);
    return { found, actor };
  };

  const actingForBroadcast = async (c: Context<Env>, viewer: Viewer) => {
    const id = c.req.param('id') ?? '';
    const [found] = ROW_ID.test(id) ? listLeagueMatches(db, { matchId: Number(id) }) : [];
    if (!found) return notFound(c);
    const actor = await webActor(db, deps.roles, viewer, found.competitionId, deps.now());
    if (!actor) return forbidden(c);
    const staff = requireStaff(db, actor, { matchId: found.id });
    if (staff.ok && staff.league.competition.id === found.competitionId) return { found, actor };
    if (!isCommentator(db, found.competitionId, actor.user.id)) return forbidden(c);
    return { found, actor };
  };

  const limit = screenshotBodyLimit(kit);

  // The stream's events (beta): league staff's settings, casters' controls.
  app.post('/matches/:id/staff/broadcast/:action{events-[a-z]+}', async (c) => {
    const what = EVENT_ACTIONS.find((entry) => entry === c.req.param('action'));
    if (!what) return notFound(c);
    const guarded = await guard(c);
    if (guarded instanceof Response) return guarded;
    const target = await actingForBroadcast(c, guarded.viewer);
    if (target instanceof Response) return target;
    const { found, actor } = target;
    const { form } = guarded;
    const now = deps.now();
    const reply = streamEventAction(db, actor, found.id, 'live', what, form, locale, now);
    const page = `/matches/${String(found.id)}/broadcast`;
    if (!reply.ok)
      return reply.error === 'not_staff' || reply.error === 'not_linked'
        ? forbidden(c)
        : c.redirect(`${page}?staff_error=${eventErrorOf(reply.error)}#events`, 303);
    return c.redirect(`${page}?staff=broadcast#events`, 303);
  });

  app.post('/matches/:id/staff/broadcast/:action', async (c) => {
    const what = BROADCAST_ACTIONS.find((entry) => entry === c.req.param('action'));
    if (!what) return notFound(c);
    const guarded = await guard(c);
    if (guarded instanceof Response) return guarded;
    const target =
      what === 'revoke'
        ? await acting(c, guarded.viewer)
        : await actingForBroadcast(c, guarded.viewer);
    if (target instanceof Response) return target;
    const { found, actor } = target;
    const now = deps.now();
    const { form } = guarded;
    let reply: ReturnType<typeof putOnAir>;

    if (what === 'on-air') {
      const onAir = field(form, 'on_air');
      if (onAir !== 'yes' && onAir !== 'no') return refused(c, found.id, 'wrong_status');
      reply = putOnAir(db, actor, { matchId: found.id, onAir: onAir === 'yes' }, now);
    } else if (what === 'game') {
      reply = recordBroadcastGame(db, actor, { matchId: found.id, ...gameOfForm(form) }, now);
    } else if (what === 'countdown') {
      const countdown = countdownOfForm(form);
      reply = setBroadcastCountdown(db, actor, { matchId: found.id, countdown }, now);
    } else if (what === 'mvp') {
      const choice = mvpChoiceOfForm(form);
      reply = chooseBroadcastMvp(db, actor, { matchId: found.id, choice }, now);
    } else if (what === 'settings') {
      reply = setBroadcastSettings(
        db,
        actor,
        {
          matchId: found.id,
          settings: settingsOfForm(form),
        },
        now,
      );
    } else if (what === 'renew') {
      reply = myOverlayLink(db, actor, { matchId: found.id, renew: true }, now);
    } else {
      const linkId = field(form, 'link_id');
      reply = revokeOverlayLink(
        db,
        actor,
        { matchId: found.id, linkId: ROW_ID.test(linkId) ? Number(linkId) : -1 },
        now,
      );
    }
    const page = `/matches/${String(found.id)}/broadcast`;
    if (!reply.ok)
      return reply.error === 'not_staff' || reply.error === 'not_linked'
        ? forbidden(c)
        : c.redirect(
            `${page}?staff_error=${what === 'countdown' ? 'invalid_time' : isStaffError(reply.error) ? reply.error : 'wrong_status'}`,
            303,
          );
    if (what === 'mvp') return c.redirect(`${page}${mvpTabQuery(form)}`, 303);
    // A map's click shows itself on its line: no notice above the score each time.
    return c.redirect(what === 'game' ? page : `${page}?staff=broadcast`, 303);
  });

  // Registered before `/:action`, which would otherwise take `result`.
  app.post('/matches/:id/staff/result', limit, async (c) => {
    const guarded = await guard(c);
    if (guarded instanceof Response) return guarded;
    const target = await acting(c, guarded.viewer);
    if (target instanceof Response) return target;
    const { found, actor } = target;
    const upload = guarded.form.screenshot;
    const screenshot =
      upload instanceof File && upload.size > 0 ? new Uint8Array(await upload.arrayBuffer()) : null;
    const reply = await enterResult(
      db,
      deps.evidence,
      actor,
      {
        matchId: found.id,
        scoreA: scoreOf(field(guarded.form, 'score_a')),
        scoreB: scoreOf(field(guarded.form, 'score_b')),
        maps: mapsOfForm(guarded.form),
        screenshot,
        // A series' screenshots, one per map on its row, each optional for staff.
        screenshots:
          found.bestOf === 1 ? null : await screenshotsOfForm(guarded.form, found.bestOf),
        mapNames: found.bestOf === 1 ? null : mapNamesOfForm(guarded.form, found.bestOf),
        waiver: field(guarded.form, 'waiver'),
      },
      deps.now(),
    );
    if (!reply.ok) return refused(c, found.id, reply.error);
    await announceStaffResult(discord, reply, actor.user.id);
    return back(c, found.id, 'staff=entered');
  });

  app.post('/matches/:id/staff/:action', async (c) => {
    const what = ACTIONS.find((entry) => entry === c.req.param('action'));
    if (!what) return notFound(c);
    const guarded = await guard(c);
    if (guarded instanceof Response) return guarded;
    const target = await acting(c, guarded.viewer);
    if (target instanceof Response) return target;
    const { found, actor } = target;
    const { form } = guarded;
    const now = deps.now();

    if (what === 'forfeit') {
      const side = (['a', 'b', 'both'] as const).find((entry) => entry === field(form, 'side'));
      if (!side) return refused(c, found.id, 'wrong_status');
      // A forfeit that does not count towards warnings and exclusion needs staff's reason.
      const uncounted = field(form, 'uncounted') === 'yes';
      const uncountedReason = field(form, 'uncounted_reason').trim();
      if (uncounted && uncountedReason === '') return refused(c, found.id, 'reason_required');
      const reply = recordForfeit(
        db,
        actor,
        {
          matchId: found.id,
          side,
          warningReason: (count) => t(locale, 'sanction.reason.forfeits', { count }),
          exclusionReason: (count) => t(locale, 'sanction.reason.exclusion', { count }),
          uncountedReason: uncounted ? uncountedReason : null,
        },
        now,
      );
      if (!reply.ok) return refused(c, found.id, reply.error);
      await announceForfeit(discord, reply, actor.user.id);
      return back(c, found.id, `staff=${DONE.forfeit}`);
    }

    if (what === 'moss-hold' || what === 'moss-release') {
      const reply = setMossHold(
        db,
        actor,
        { matchId: found.id, hold: what === 'moss-hold', reason: field(form, 'reason') },
        now,
      );
      if (!reply.ok) return refused(c, found.id, reply.error);
      return back(c, found.id, `staff=${DONE[what]}`);
    }

    if (what === 'time') {
      // Read in the league's own time zone, as the teams' proposals are.
      const time = readMatchTime(db, actor, field(form, 'date'), field(form, 'time'));
      if (!time.ok) return refused(c, found.id, time.error);
      const reply = setMatchTime(db, actor, { matchId: found.id, at: time.at }, now);
      if (!reply.ok) return refused(c, found.id, reply.error);
      await announceMatchTime(discord, reply);
      return back(c, found.id, `staff=${DONE.time}`);
    }

    const evidence = field(form, 'evidence');
    const report = {
      matchId: found.id,
      // The report staff looked at: a newer one makes the click stale.
      evidenceId: ROW_ID.test(evidence) ? Number(evidence) : -1,
    };
    const reply =
      what === 'validate'
        ? validateResult(db, actor, { ...report, waiver: field(form, 'waiver') }, now)
        : what === 'reject'
          ? rejectResult(db, actor, report, now)
          : voidMatch(db, actor, { matchId: found.id, reason: field(form, 'reason') }, now);
    if (!reply.ok) return refused(c, found.id, reply.error);
    await announceReportDecision(discord, reply, actor.user.id);
    return back(c, found.id, `staff=${DONE[what]}`);
  });

  return { panel, role };
}
