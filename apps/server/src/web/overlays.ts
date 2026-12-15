import { nodeRound } from '@ligo/core';
import { listLeagueMatches, type BroadcastLive, type BroadcastSettings } from '@ligo/db';
import type { Context, Hono } from 'hono';
import { t } from '../i18n/index.ts';
import { cupBrackets, cupRoundLabel } from '../services/match-channels.ts';
import { findCompetitionById } from '../services/competitions.ts';
import { isCupMatch } from '../services/cup-rules.ts';
import { gameMapsOf, mapKey, mapPictureUrls } from '../services/game-maps.ts';
import {
  findOverlayLink,
  overlayAllowed,
  readBroadcast,
  type OverlayLink,
} from '../services/broadcasts.ts';
import { readRehearsal, rehearsalBoard } from '../services/rehearsals.ts';
import { teamLooks } from '../services/site.ts';
import { vetoBoardOf } from '../services/veto.ts';
import { webActor } from './roles.ts';
import type { Env, WebDeps } from './app.ts';
import {
  OVERLAY_SCENES,
  overlayDocument,
  overlayFragment,
  type OverlayMap,
  type OverlayMatch,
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

function countdownAt(now: number, time: string | null, timeZone: string): string | null {
  if (!time) return null;
  const [hourText = '', minuteText = ''] = time.split(':');
  const hour = Number(hourText);
  const minute = Number(minuteText);
  const formatter = new Intl.DateTimeFormat('en-GB', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  });
  const parts = (at: number) =>
    Object.fromEntries(
      formatter.formatToParts(new Date(at)).map((part) => [part.type, part.value]),
    );
  const localNow = parts(now);
  const date = new Date(
    Date.UTC(Number(localNow.year), Number(localNow.month) - 1, Number(localNow.day)),
  );
  let target = Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate(), hour, minute);
  const toEpoch = (desired: number) => {
    let guess = desired;
    for (let iteration = 0; iteration < 3; iteration += 1) {
      const local = parts(guess);
      const represented = Date.UTC(
        Number(local.year),
        Number(local.month) - 1,
        Number(local.day),
        Number(local.hour),
        Number(local.minute),
        Number(local.second),
      );
      guess += desired - represented;
    }
    return guess;
  };
  if (toEpoch(target) <= now) {
    date.setUTCDate(date.getUTCDate() + 1);
    target = Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate(), hour, minute);
  }
  const remaining = Math.max(0, Math.floor((toEpoch(target) - now) / 1000));
  const hours = Math.floor(remaining / 3600);
  const minutes = Math.floor((remaining % 3600) / 60);
  const seconds = remaining % 60;
  return [hours, minutes, seconds].map((part) => String(part).padStart(2, '0')).join(':');
}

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
  return {
    competition: { name: competition.name, logoUrl: logoUrl(competition.logoKey) },
    match: null,
    settings,
    countdown: countdownAt(deps.now(), settings.countdown_to, competition.schedulingJson.time_zone),
  } satisfies OverlayPageData;
}

function pageData(db: WebDeps['db'], deps: WebDeps, competitionId: number): OverlayPageData | null {
  const competition = findCompetitionById(db, competitionId);
  if (!competition) return null;
  const broadcast = readBroadcast(db, competitionId);
  const base = baseData(deps, competition, broadcast.settings);
  if (broadcast.matchId === null) return base;

  const found = listLeagueMatches(db, { matchId: broadcast.matchId })[0];
  if (!found || found.competitionId !== competitionId) return base;
  const match = overlayMatch(db, competition, {
    stage: stageLabel(db, deps.locale, found),
    bestOf: found.bestOf,
    teams: { a: found.a, b: found.b },
    slots: vetoBoardOf(db, found, competition.rulesetJson) ?? [],
    live: broadcast.live,
  });
  return { ...base, match };
}

/** A caster's rehearsal scenes: their made-up match, marked as a rehearsal on every scene. */
function rehearsalData(
  db: WebDeps['db'],
  deps: WebDeps,
  link: OverlayLink,
): OverlayPageData | null {
  const competition = findCompetitionById(db, link.competitionId);
  if (!competition) return null;
  const rehearsal = readRehearsal(db, link.competitionId, link.owner.playerId);
  const settings = rehearsal?.settings ?? readBroadcast(db, link.competitionId).settings;
  const base = { ...baseData(deps, competition, settings), rehearsal: true };
  if (!rehearsal) return base;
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
  return { ...base, match };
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
  const headers = (c: Context<Env>) => {
    c.header('Cache-Control', 'no-store');
    c.header('Content-Security-Policy', contentSecurityPolicy({ frameSrc: ['https:'] }));
  };

  // A caster's rehearsal: the same scenes under their own addresses, registered first.
  app.get('/overlay/:token/rehearsal/:scene/live', async (c) => {
    const link = await allowed(c.req.param('token'));
    if (!link) return notFound(c);
    const sceneValue = c.req.param('scene');
    if (!isScene(sceneValue)) return notFound(c);
    const data = rehearsalData(deps.db, deps, link);
    if (!data) return notFound(c);
    headers(c);
    return c.html(overlayFragment(deps.locale, sceneValue, data));
  });

  app.get('/overlay/:token/rehearsal/:scene', async (c) => {
    const token = c.req.param('token');
    const link = await allowed(token);
    if (!link) return notFound(c);
    const sceneValue = c.req.param('scene');
    if (!isScene(sceneValue)) return notFound(c);
    const data = rehearsalData(deps.db, deps, link);
    if (!data) return notFound(c);
    headers(c);
    return c.html(
      overlayDocument(deps.locale, sceneValue, token, data, `/overlay/${token}/rehearsal`),
    );
  });

  app.get('/overlay/:token/:scene/live', async (c) => {
    const link = await allowed(c.req.param('token'));
    if (!link) return notFound(c);
    const sceneValue = c.req.param('scene');
    if (!isScene(sceneValue)) return notFound(c);
    const data = pageData(deps.db, deps, link.competitionId);
    if (!data) return notFound(c);
    headers(c);
    return c.html(overlayFragment(deps.locale, sceneValue, data));
  });

  app.get('/overlay/:token/:scene', async (c) => {
    const link = await allowed(c.req.param('token'));
    if (!link) return notFound(c);
    const sceneValue = c.req.param('scene');
    if (!isScene(sceneValue)) return notFound(c);
    const data = pageData(deps.db, deps, link.competitionId);
    if (!data) return notFound(c);
    headers(c);
    return c.html(overlayDocument(deps.locale, sceneValue, c.req.param('token'), data));
  });
}
