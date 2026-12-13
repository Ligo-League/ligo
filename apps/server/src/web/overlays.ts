import { nodeRound } from '@ligo/core';
import { listLeagueMatches, type BroadcastLive } from '@ligo/db';
import type { Context, Hono } from 'hono';
import { t } from '../i18n/index.ts';
import { cupBrackets, cupRoundLabel } from '../services/match-channels.ts';
import { findCompetitionById } from '../services/competitions.ts';
import { isCupMatch } from '../services/cup-rules.ts';
import { gameMapsOf, mapKey, mapPictureUrls } from '../services/game-maps.ts';
import { findOverlayLink, overlayAllowed, readBroadcast } from '../services/broadcasts.ts';
import { teamLooks } from '../services/site.ts';
import { vetoBoardOf } from '../services/veto.ts';
import { webActor } from './roles.ts';
import type { Env, WebDeps } from './app.ts';
import {
  OVERLAY_SCENES,
  overlayDocument,
  overlayFragment,
  type OverlayMap,
  type OverlayPageData,
  type OverlayScene,
  type OverlayTeam,
} from './pages/overlays.ts';
import { contentSecurityPolicy } from './csp.ts';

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
      pictureUrl: key ? (pictures[key] ?? null) : null,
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

function pageData(db: WebDeps['db'], deps: WebDeps, competitionId: number): OverlayPageData | null {
  const competition = findCompetitionById(db, competitionId);
  if (!competition) return null;
  const broadcast = readBroadcast(db, competitionId);
  const settings = broadcast.settings;
  const timeZone = competition.schedulingJson.time_zone;
  const countdown = countdownAt(deps.now(), settings.countdown_to, timeZone);
  const base = {
    competition: { name: competition.name, logoUrl: logoUrl(competition.logoKey) },
    match: null,
    settings,
    countdown,
  } satisfies OverlayPageData;
  if (broadcast.matchId === null) return base;

  const found = listLeagueMatches(db, { matchId: broadcast.matchId })[0];
  if (!found || found.competitionId !== competitionId) return base;
  const board = vetoBoardOf(db, found, competition.rulesetJson);
  const slots = board ?? [];
  const teamLooksById = teamLooks(db, [found.a.teamId, found.b.teamId]);
  const team = (side: 'a' | 'b'): OverlayTeam => {
    const source = found[side];
    return {
      name: source.name,
      tag: source.tag,
      logoUrl: logoUrl(teamLooksById.get(source.teamId)?.logoKey ?? null),
    };
  };
  const allVeto = mapData(db, competition.title, slots, broadcast.live, broadcast.live.current);
  const allMaps = allVeto.filter((slot) => slot.action !== 'ban');
  const wins = {
    a: broadcast.live.games.filter((game) => game.winner === 'a').length,
    b: broadcast.live.games.filter((game) => game.winner === 'b').length,
  };
  const needed = Math.ceil(found.bestOf / 2);
  const winner: 'a' | 'b' | null = wins.a >= needed ? 'a' : wins.b >= needed ? 'b' : null;
  const maps = winner ? allMaps.filter((map) => map.state === 'played') : allMaps;
  const match = {
    stage: stageLabel(db, deps.locale, found),
    bestOf: found.bestOf,
    needed,
    teams: { a: team('a'), b: team('b') },
    maps,
    veto: allVeto,
    wins,
    winner,
    current: broadcast.live.current,
  };
  return { ...base, match };
}

function isScene(value: string): value is OverlayScene {
  return OVERLAY_SCENES.some((scene) => scene === value);
}

export function overlayRoutes(app: Hono<Env>, deps: WebDeps): void {
  const notFound = (c: Context<Env>) => {
    c.header('Cache-Control', 'no-store');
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
