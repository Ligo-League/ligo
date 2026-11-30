import {
  findRoster,
  listLeagueMatches,
  schema,
  type Db,
  type LeagueMatch,
  type Theme,
} from '@ligo/db';
import { isOvertimeGame } from '@ligo/core';
import { and, eq } from 'drizzle-orm';
import { matchScoreboard } from './scoreboard.ts';

// What the social image of one match shows (design doc section 11), read from the database so
// that the picture always matches the stored state.

const { competition, game, season } = schema;

export interface MatchCardTeam {
  name: string;
  colors: string[];
  logoKey: string | null;
}

export interface MatchCardFacts {
  match: LeagueMatch;
  competition: string;
  season: string;
  theme: Theme;
  /** The league's time zone: a picture shows one time, so it says which zone. */
  timeZone: string;
  teams: { a: MatchCardTeam; b: MatchCardTeam };
  /** The first game's map, when the veto or a report named it. */
  map: string | null;
  /**
   * Each side's kills, deaths and assists over the match's games, once the result counts and
   * stats exist for a title that has them (5-12); best first, at most `CARD_ROWS` a side.
   */
  scoreboard: { a: CardPlayer[]; b: CardPlayer[] } | null;
  /** A one-map match whose map went to overtime (M-48), by the league's round rule. */
  overtime: boolean;
}

export interface CardPlayer {
  name: string;
  /** No stats consent: named, figures hidden. */
  hidden: boolean;
  kills: number;
  deaths: number;
  assists: number;
}

const CARD_ROWS = 6;
const CARD_METRICS = ['kills', 'deaths', 'assists'] as const;

/** The public scoreboard summed over the match's games, for the picture. */
function cardScoreboard(db: Pick<Db, 'select'>, matchId: number): MatchCardFacts['scoreboard'] {
  const board = matchScoreboard(db, matchId);
  const keys = new Set(board?.columns.map((column) => column.key));
  if (!board || !CARD_METRICS.every((key) => keys.has(key))) return null;
  const side = (which: 'a' | 'b'): CardPlayer[] => {
    const players = new Map<number, CardPlayer>();
    for (const played of board.games) {
      for (const row of played.sides.find((entry) => entry.side === which)?.rows ?? []) {
        const player = players.get(row.playerId) ?? {
          name: row.name,
          hidden: row.hidden,
          kills: 0,
          deaths: 0,
          assists: 0,
        };
        for (const key of CARD_METRICS) player[key] += row.values[key] ?? 0;
        players.set(row.playerId, player);
      }
    }
    return [...players.values()]
      .sort(
        (x, y) =>
          Number(x.hidden) - Number(y.hidden) ||
          y.kills - x.kills ||
          x.deaths - y.deaths ||
          x.name.localeCompare(y.name),
      )
      .slice(0, CARD_ROWS);
  };
  const a = side('a');
  const b = side('b');
  return a.length + b.length === 0 ? null : { a, b };
}

export function matchCardFacts(
  db: Pick<Db, 'select'>,
  matchId: number,
): MatchCardFacts | undefined {
  const [found] = listLeagueMatches(db, { matchId });
  if (!found) return undefined;
  const context = db
    .select({ competition, season })
    .from(season)
    .innerJoin(competition, eq(season.competitionId, competition.id))
    .where(eq(season.id, found.seasonId))
    .get();
  if (!context) return undefined;
  const teamOf = (teamId: number): MatchCardTeam => {
    const row = findRoster(db, { teamId });
    // The match's teams come from the same database read: a missing one is corrupt data.
    if (!row) throw new Error(`Team ${teamId} of match ${found.id} not found`);
    return { name: row.name, colors: row.colors, logoKey: row.logoKey };
  };
  const first = db
    .select({ map: game.map })
    .from(game)
    .where(and(eq(game.matchId, found.id), eq(game.n, 1)))
    .get();
  return {
    match: found,
    competition: context.competition.name,
    season: context.season.name,
    theme: context.competition.themeJson,
    timeZone: context.competition.schedulingJson.time_zone,
    teams: { a: teamOf(found.a.teamId), b: teamOf(found.b.teamId) },
    map: first?.map ?? null,
    scoreboard: cardScoreboard(db, found.id),
    overtime:
      found.bestOf === 1 &&
      found.game !== null &&
      found.game.forfeitSide === null &&
      isOvertimeGame(
        context.competition.rulesetJson.game_score ?? null,
        found.game.scoreA,
        found.game.scoreB,
      ),
  };
}
