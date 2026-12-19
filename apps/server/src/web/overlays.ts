import { nodeRound } from '@ligo/core';
import { listLeagueMatches, type BroadcastLive, type BroadcastSettings } from '@ligo/db';
import type { Context, Hono } from 'hono';
import { t } from '../i18n/index.ts';
import { cupBrackets, cupRoundLabel } from '../services/match-channels.ts';
import { findCompetitionById } from '../services/competitions.ts';
import { isCupMatch } from '../services/cup-rules.ts';
import { gameMapsOf, mapKey, mapPictureUrls } from '../services/game-maps.ts';
import {
  broadcastMvp,
  findOverlayLink,
  overlayAllowed,
  readBroadcast,
  runningCountdown,
  type OverlayLink,
} from '../services/broadcasts.ts';
import { MAP_VIDEO_MAX_BYTES, mapVideoFile, mapVideoFiles } from '../services/map-videos.ts';
import { mvpShown, type MatchMvp } from '../services/match-mvp.ts';
import { operatorIconUrls, operatorKey } from '../services/operator-icons.ts';
import { readRehearsal, rehearsalBoard, rehearsalMvp } from '../services/rehearsals.ts';
import { sceneEvents, type SceneEvent } from '../services/stream-event-plan.ts';
import { seasonMapPool } from '../services/series.ts';
import { teamLooks } from '../services/site.ts';
import { vetoBoardOf } from '../services/veto.ts';
import { sendStoredFile } from './stored-file.ts';
import { webActor } from './roles.ts';
import type { Env, WebDeps } from './app.ts';
import {
  MVP_SCENES,
  OVERLAY_SCENES,
  overlayDocument,
  overlayFragment,
  type OverlayMap,
  type OverlayMatch,
  type OverlayMvp,
  type OverlayOperator,
  type OverlayPageData,
  type OverlayScene,
  type OverlayTeam,
} from './pages/overlays.ts';
import { contentSecurityPolicy } from './csp.ts';
import { mapPictureUrl } from './parts.ts';

const LOGO_KEY = /^logos\/([a-z0-9][a-z0-9_-]{0,63})\.png$/;
const logoUrl = (key: string | null): string | null => {
  const name = key && LOGO_KEY.exec(key)?.[1];
  return name ? `/logos/dark/${name}.png` : null;
};

function stageLabel(
  db: WebDeps['db'],
  locale: WebDeps['locale'],
  found: ReturnType<typeof listLeagueMatches>[number],
): string {
  if (isCupMatch(found)) {
    const round = nodeRound(found.bracketNode);
    const bracket = cupBrackets(db, [found.stageId]).get(found.stageId);
    return round !== null && bracket
      ? cupRoundLabel(locale, round, bracket)
      : t(locale, 'overlay.stage.cup');
  }
  if (found.division && found.week !== null)
    return t(locale, 'overlay.stage.week', { division: found.division.name, week: found.week });
  return t(locale, 'overlay.stage.match');
}

function mapData(
  db: WebDeps['db'],
  title: Parameters<typeof gameMapsOf>[1],
  slots: NonNullable<ReturnType<typeof vetoBoardOf>>,
  live: BroadcastLive,
  current: number,
): OverlayMap[] {
  const names = new Map(gameMapsOf(db, title).map((map) => [map.key, map.name]));
  const pictures = mapPictureUrls(db, title);
  return slots.map((slot): OverlayMap => {
    const key = slot.map === null ? null : mapKey(slot.map);
    const game = slot.game === null ? undefined : live.games[slot.game - 1];
    const winner = game?.winner ?? null;
    const state: OverlayMap['state'] =
      slot.action === 'ban'
        ? slot.map === null
          ? 'tbd'
          : 'banned'
        : winner !== null
          ? 'played'
          : slot.game === current
            ? 'current'
            : slot.map === null
              ? 'tbd'
              : 'upcoming';
    return {
      action: slot.action,
      team: slot.side,
      map: slot.map,
      name: key ? (names.get(key) ?? slot.map) : null,
      pictureUrl: slot.map === null ? null : mapPictureUrl(slot.map, pictures),
      game: slot.game,
      state,
      winner,
      score:
        game && game.score_a !== null && game.score_b !== null
          ? { a: game.score_a, b: game.score_b }
          : null,
    };
  });
}

/** The scenes' match: the same for a match on air and a rehearsal. */
function overlayMatch(
  db: WebDeps['db'],
  competition: NonNullable<ReturnType<typeof findCompetitionById>>,
  input: {
    stage: string;
    bestOf: number;
    teams: { a: { teamId: number; name: string; tag: string | null }; b: typeof input.teams.a };
    slots: NonNullable<ReturnType<typeof vetoBoardOf>>;
    live: BroadcastLive;
  },
): OverlayMatch {
  const looks = teamLooks(db, [input.teams.a.teamId, input.teams.b.teamId]);
  const team = (side: 'a' | 'b'): OverlayTeam => {
    const source = input.teams[side];
    return {
      name: source.name,
      tag: source.tag ?? '',
      logoUrl: logoUrl(looks.get(source.teamId)?.logoKey ?? null),
    };
  };
  const { live } = input;
  const allVeto = mapData(db, competition.title, input.slots, live, live.current);
  const allMaps = allVeto.filter((slot) => slot.action !== 'ban');
  const wins = {
    a: live.games.filter((game) => game.winner === 'a').length,
    b: live.games.filter((game) => game.winner === 'b').length,
  };
  const needed = Math.ceil(input.bestOf / 2);
  const winner: 'a' | 'b' | null = wins.a >= needed ? 'a' : wins.b >= needed ? 'b' : null;
  const maps = winner ? allMaps.filter((map) => map.state === 'played') : allMaps;
  return {
    stage: input.stage,
    bestOf: input.bestOf,
    needed,
    teams: { a: team('a'), b: team('b') },
    maps,
    veto: allVeto,
    wins,
    winner,
    current: live.current,
  };
}

function baseData(
  deps: WebDeps,
  competition: NonNullable<ReturnType<typeof findCompetitionById>>,
  settings: BroadcastSettings,
) {
  const now = deps.now();
  return {
    competition: { name: competition.name, logoUrl: logoUrl(competition.logoKey) },
    match: null,
    settings,
    countdown: runningCountdown(settings, now),
    clips: [],
    now,
  } satisfies OverlayPageData;
}

/**
 * The addresses of the cinematics a scene plays, under the caster's own private address: the map
 * being played alone once the veto has given it (maintainer, 17 December 2026), the pool before.
 */
function clipUrls(
  db: WebDeps['db'],
  token: string,
  title: Parameters<typeof mapVideoFiles>[1],
  pool: readonly string[],
  match: OverlayMatch | null,
): string[] {
  const current = match?.maps.find((map) => map.game === match.current)?.map ?? null;
  return mapVideoFiles(db, title, current === null ? pool : [current]).map(
    (file) => `/overlay/${token}/clips/${file}`,
  );
}

/** Who an MVP scene shows, with their operators' pictures; null on the other scenes. */
function mvpData(
  db: WebDeps['db'],
  title: Parameters<typeof gameMapsOf>[1],
  scene: OverlayScene,
  mvp: () => MatchMvp,
  live: BroadcastLive,
): OverlayMvp | null {
  if (!MVP_SCENES.includes(scene)) return null;
  const figures = mvp();
  const shown = mvpShown(figures, live, scene === 'mvp-map' ? 'map' : 'match');
  if (!shown) return null;
  const { row, board, game } = shown;
  const art = operatorIconUrls(db, title, 'art');
  const icons = operatorIconUrls(db, title);
  const operator = (name: string | null): OverlayOperator | null => {
    if (name === null) return null;
    const key = operatorKey(name);
    const url = art[key] ?? icons[key];
    return { name, picture: url ? { url, large: key in art } : null };
  };
  const names = new Map(gameMapsOf(db, title).map((map) => [map.key, map.name]));
  return {
    row,
    title: row.key === board.mvp ? 'mvp' : row.key === board.svp ? 'svp' : null,
    game: game && {
      n: game.n,
      name: game.map === null ? null : (names.get(mapKey(game.map)) ?? game.map),
    },
    counted: figures.match?.counted ?? 0,
    played: figures.match?.played ?? 0,
    attack: operator(row.attack),
    defense: operator(row.defense),
  };
}

function pageData(
  db: WebDeps['db'],
  deps: WebDeps,
  link: OverlayLink,
  token: string,
  scene: OverlayScene,
): OverlayPageData | null {
  const { competitionId } = link;
  const competition = findCompetitionById(db, competitionId);
  if (!competition) return null;
  const broadcast = readBroadcast(db, competitionId);
  const base = baseData(deps, competition, broadcast.settings);
  const found =
    broadcast.matchId === null
      ? undefined
      : listLeagueMatches(db, { matchId: broadcast.matchId })[0];
  if (found?.competitionId !== competitionId)
    return { ...base, clips: clipUrls(db, token, competition.title, [], null) };
  const match = overlayMatch(db, competition, {
    stage: stageLabel(db, deps.locale, found),
    bestOf: found.bestOf,
    teams: { a: found.a, b: found.b },
    slots: vetoBoardOf(db, found, competition.rulesetJson) ?? [],
    live: broadcast.live,
  });
  const pool = seasonMapPool(db, found.seasonId);
  const mvp = mvpData(
    db,
    competition.title,
    scene,
    () => broadcastMvp(db, found, competition, broadcast.live),
    broadcast.live,
  );
  return { ...base, match, mvp, clips: clipUrls(db, token, competition.title, pool, match) };
}

/** A caster's rehearsal scenes: their made-up match, marked as a rehearsal on every scene. */
function rehearsalData(
  db: WebDeps['db'],
  deps: WebDeps,
  link: OverlayLink,
  token: string,
  scene: OverlayScene,
): OverlayPageData | null {
  const competition = findCompetitionById(db, link.competitionId);
  if (!competition) return null;
  const rehearsal = readRehearsal(db, link.competitionId, link.owner.playerId);
  const settings = rehearsal?.settings ?? readBroadcast(db, link.competitionId).settings;
  const base = {
    ...baseData(deps, competition, settings),
    rehearsal: true,
  };
  const clips = (match: OverlayMatch | null) =>
    clipUrls(db, token, competition.title, rehearsal?.pool ?? [], match);
  if (!rehearsal) return { ...base, clips: clips(null) };
  const { a, b } = rehearsal.teams;
  const match = overlayMatch(db, competition, {
    stage: t(deps.locale, 'overlay.stage.rehearsal'),
    bestOf: rehearsal.best_of,
    teams: {
      a: { teamId: a.team_id, name: a.name, tag: a.tag },
      b: { teamId: b.team_id, name: b.name, tag: b.tag },
    },
    slots: rehearsalBoard({ competition }, rehearsal),
    live: rehearsal.live,
  });
  const mvp = mvpData(
    db,
    competition.title,
    scene,
    () => rehearsalMvp({ competition }, rehearsal),
    rehearsal.live,
  );
  return { ...base, match, mvp, clips: clips(match) };
}

const MULTI_KILL = {
  2: 'overlay.event.multiKill.2',
  3: 'overlay.event.multiKill.3',
  4: 'overlay.event.multiKill.4',
  5: 'overlay.event.multiKill.5',
} as const;

/** How a round was won, as the replay says it. */
const HOW = {
  KilledOpponents: 'overlay.event.how.eliminated',
  Time: 'overlay.event.how.time',
  DefusedBomb: 'overlay.event.how.exploded',
  DisabledDefuser: 'overlay.event.how.defused',
} as const;

/** An event of the stream as a beta scene draws it, its words already written. */
interface EventJson {
  id: string;
  kind: SceneEvent['kind'];
  form: SceneEvent['form'];
  at: number;
  title: string;
  line: string;
  /** The team's side, which the in-game bar lights up. */
  side: 'a' | 'b' | null;
  team: OverlayTeam | null;
}

function eventJson(
  locale: WebDeps['locale'],
  event: SceneEvent,
  teams: { a: OverlayTeam; b: OverlayTeam },
): EventJson {
  const team = event.side ? teams[event.side] : null;
  const player = event.player ?? '';
  const how =
    event.how !== null && Object.hasOwn(HOW, event.how) ? (event.how as keyof typeof HOW) : null;
  const [title, line] = ((): [string, string] => {
    switch (event.kind) {
      case 'multi_kill':
        return [
          t(locale, MULTI_KILL[Math.min(Math.max(event.level, 2), 5) as 2 | 3 | 4 | 5]),
          player,
        ];
      case 'clutch':
        return [t(locale, 'overlay.event.clutch', { n: event.level }), player];
      case 'opening_kill':
        return [t(locale, 'overlay.event.openingKill'), player];
      case 'trade':
        return [t(locale, 'overlay.event.trade'), player];
      case 'round_won':
        return [
          t(locale, 'overlay.event.roundWon', { tag: team?.tag ?? '' }),
          how ? t(locale, HOW[how]) : '',
        ];
      case 'map_won':
        return [
          t(locale, 'overlay.event.mapWon', { n: event.level }),
          [team?.name, event.how].filter(Boolean).join(' · '),
        ];
      case 'series_won':
        return [
          t(locale, 'overlay.event.seriesWon'),
          [team?.name, event.how].filter(Boolean).join(' · '),
        ];
      case 'custom':
        return [event.custom?.title ?? '', event.custom?.line ?? ''];
    }
  })();
  return {
    id: event.id,
    kind: event.kind,
    form: event.form,
    at: event.at,
    title,
    line,
    side: event.side,
    team,
  };
}

/** The events a beta scene shows soon: the match on air's, or the caster's rehearsal's. */
function eventsData(
  db: WebDeps['db'],
  deps: WebDeps,
  link: OverlayLink,
  scope: 'live' | 'rehearsal',
  scene: OverlayScene,
): EventJson[] {
  const broadcast = readBroadcast(db, link.competitionId);
  const source =
    scope === 'rehearsal'
      ? (() => {
          const rehearsal = readRehearsal(db, link.competitionId, link.owner.playerId);
          if (!rehearsal) return null;
          const { a, b } = rehearsal.teams;
          return {
            live: rehearsal.live,
            teams: {
              a: { teamId: a.team_id, name: a.name, tag: a.tag },
              b: { teamId: b.team_id, name: b.name, tag: b.tag },
            },
          };
        })()
      : (() => {
          const found =
            broadcast.matchId === null
              ? undefined
              : listLeagueMatches(db, { matchId: broadcast.matchId })[0];
          return found?.competitionId === link.competitionId
            ? { live: broadcast.live, teams: { a: found.a, b: found.b } }
            : null;
        })();
  if (!source) return [];
  const looks = teamLooks(db, [source.teams.a.teamId, source.teams.b.teamId]);
  const team = (side: 'a' | 'b'): OverlayTeam => {
    const entry = source.teams[side];
    return {
      name: entry.name,
      tag: entry.tag ?? '',
      logoUrl: logoUrl(looks.get(entry.teamId)?.logoKey ?? null),
    };
  };
  const teams = { a: team('a'), b: team('b') };
  return sceneEvents(
    source.live,
    broadcast.settings.events,
    scene === 'ingame' ? 'ingame' : 'other',
    deps.now(),
  ).map((event) => eventJson(deps.locale, event, teams));
}

function isScene(value: string): value is OverlayScene {
  return OVERLAY_SCENES.some((scene) => scene === value);
}

export function overlayRoutes(app: Hono<Env>, deps: WebDeps): void {
  const notFound = (c: Context<Env>) => {
    c.header('Cache-Control', 'no-store');
    // Discord may not have answered yet, as when Ligo restarts: the OBS source tries again by
    // itself. The same for every refused address, so it tells nothing about one.
    c.header('Refresh', '15');
    return c.text('Not Found', 404);
  };
  const allowed = async (token: string) => {
    const secret = deps.login?.secret;
    if (!secret) return null;
    const link = findOverlayLink(deps.db, secret, token);
    if (!link) return null;
    const actor = await webActor(deps.db, deps.roles, link.owner, link.competitionId, deps.now());
    return actor && overlayAllowed(deps.db, actor, link) ? link : null;
  };
  const storage = deps.replays?.uploadOrigin;
  const policy = contentSecurityPolicy({
    frameSrc: ['https:'],
    mediaSrc: storage ? [storage] : [],
  });
  const headers = (c: Context<Env>) => {
    c.header('Cache-Control', 'no-store');
    c.header('Content-Security-Policy', policy);
  };

  // A map's cinematic, for the casters' own scenes only: from the storage by a short-lived link.
  app.get('/overlay/:token/clips/:file', async (c) => {
    const link = await allowed(c.req.param('token'));
    const competition = link && findCompetitionById(deps.db, link.competitionId);
    const video = competition && mapVideoFile(deps.db, competition.title, c.req.param('file'));
    if (!video || !deps.replays) return notFound(c);
    return (
      (await sendStoredFile(c, deps.replays.objects, video, MAP_VIDEO_MAX_BYTES)) ?? notFound(c)
    );
  });

  // The stream's events (beta), which the beta scenes ask for every two seconds. Registered
  // before the scenes, whose addresses would take `events` for one.
  for (const scope of ['live', 'rehearsal'] as const)
    app.get(`/overlay/:token${scope === 'rehearsal' ? '/rehearsal' : ''}/events`, async (c) => {
      const link = await allowed(c.req.param('token'));
      if (!link) return notFound(c);
      const scene = c.req.query('scene') ?? '';
      if (!isScene(scene)) return notFound(c);
      headers(c);
      // The league's logo, for its own messages.
      const competition = findCompetitionById(deps.db, link.competitionId);
      return c.json({
        now: deps.now(),
        league: competition
          ? { name: competition.name, logoUrl: logoUrl(competition.logoKey) }
          : null,
        events: eventsData(deps.db, deps, link, scope, scene),
      });
    });

  // A caster's rehearsal: the same scenes under their own addresses, registered first.
  app.get('/overlay/:token/rehearsal/:scene/live', async (c) => {
    const link = await allowed(c.req.param('token'));
    if (!link) return notFound(c);
    const sceneValue = c.req.param('scene');
    if (!isScene(sceneValue)) return notFound(c);
    const data = rehearsalData(deps.db, deps, link, c.req.param('token'), sceneValue);
    if (!data) return notFound(c);
    headers(c);
    c.header('X-Ligo-Now', String(data.now));
    return c.html(overlayFragment(deps.locale, sceneValue, data));
  });

  app.get('/overlay/:token/rehearsal/:scene', async (c) => {
    const token = c.req.param('token');
    const link = await allowed(token);
    if (!link) return notFound(c);
    const sceneValue = c.req.param('scene');
    if (!isScene(sceneValue)) return notFound(c);
    const data = rehearsalData(deps.db, deps, link, c.req.param('token'), sceneValue);
    if (!data) return notFound(c);
    headers(c);
    return c.html(
      overlayDocument(
        deps.locale,
        sceneValue,
        token,
        data,
        `/overlay/${token}/rehearsal`,
        c.req.query('beta') === '1',
      ),
    );
  });

  app.get('/overlay/:token/:scene/live', async (c) => {
    const link = await allowed(c.req.param('token'));
    if (!link) return notFound(c);
    const sceneValue = c.req.param('scene');
    if (!isScene(sceneValue)) return notFound(c);
    const data = pageData(deps.db, deps, link, c.req.param('token'), sceneValue);
    if (!data) return notFound(c);
    headers(c);
    c.header('X-Ligo-Now', String(data.now));
    return c.html(overlayFragment(deps.locale, sceneValue, data));
  });

  app.get('/overlay/:token/:scene', async (c) => {
    const link = await allowed(c.req.param('token'));
    if (!link) return notFound(c);
    const sceneValue = c.req.param('scene');
    if (!isScene(sceneValue)) return notFound(c);
    const data = pageData(deps.db, deps, link, c.req.param('token'), sceneValue);
    if (!data) return notFound(c);
    headers(c);
    const token = c.req.param('token');
    return c.html(
      overlayDocument(
        deps.locale,
        sceneValue,
        token,
        data,
        `/overlay/${token}`,
        c.req.query('beta') === '1',
      ),
    );
  });
}
