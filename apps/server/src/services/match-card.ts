import {
  findRoster,
  listLeagueMatches,
  schema,
  type Db,
  type LeagueMatch,
  type Theme,
} from '@ligo/db';
import { isOvertimeGame, nodeRound } from '@ligo/core';
import type { Title } from '@ligo/titles';
import { and, eq, sql } from 'drizzle-orm';
import { isCupMatch } from './cup-rules.ts';
import { cupBrackets } from './match-channels.ts';
import { matchScoreboard } from './scoreboard.ts';

// What the social image of one match shows (design doc section 11), read from the database so
// that the picture always matches the stored state.

const { competition, game, season, slot, stageEntry } = schema;

export interface MatchCardTeam {
  name: string;
  colors: string[];
  logoKey: string | null;
}

export interface MatchCardFacts {
  match: LeagueMatch;
  competition: string;
  /** The game, whose maps have pictures. */
  title: Title;
  season: string;
  theme: Theme;
  /** The league's logo for its images, in the asset store; null shows its name on a badge. */
  leagueLogoKey: string | null;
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
  /** A cup match's round and its bracket's shape, to name the round; null in a league. */
  cupRound: { round: number; rounds: number; firstRoundMatches: number } | null;
  /** Each team's seed in a cup, as the bracket page shows it; null in a league. */
  seeds: { a: number; b: number } | null;
  /** A series' maps with a score, in order (M-48 for overtime); empty in a best of 1. */
  maps: CardMap[];
}

export interface CardMap {
  name: string | null;
  scoreA: number;
  scoreB: number;
  overtime: boolean;
}

export interface CardPlayer {
  name: string;
  kills: number;
  deaths: number;
  assists: number;
}

/**
 * The zone's short standard name at that moment: CET, CEST, GMT, GMT+9… A picture shows one
 * time for every reader, so it names its zone in a form that reads the same in any language.
 */
export function zoneName(at: number, timeZone: string): string {
  const parts = new Intl.DateTimeFormat('en-GB', { timeZone, timeZoneName: 'short' });
  return parts.formatToParts(at).find((part) => part.type === 'timeZoneName')?.value ?? timeZone;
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
          kills: 0,
          deaths: 0,
          assists: 0,
        };
        for (const key of CARD_METRICS) player[key] += row.values[key] ?? 0;
        players.set(row.playerId, player);
      }
    }
    return [...players.values()]
      .sort((x, y) => y.kills - x.kills || x.deaths - y.deaths || x.name.localeCompare(y.name))
      .slice(0, CARD_ROWS);
  };
  const a = side('a');
  const b = side('b');
  return a.length + b.length === 0 ? null : { a, b };
}

/** Each team's seed in the match's cup, read as the bracket page reads it. */
function cupSeeds(
  db: Pick<Db, 'select'>,
  found: Pick<LeagueMatch, 'stageId' | 'a' | 'b'>,
): MatchCardFacts['seeds'] {
  const seedOf = (teamId: number) =>
    db
      .select({ seed: stageEntry.seed })
      .from(stageEntry)
      .leftJoin(slot, eq(stageEntry.slotId, slot.id))
      .where(
        and(
          eq(stageEntry.stageId, found.stageId),
          // A place's team may change during the season (`slot_team_change`): its current one.
          sql`coalesce(${slot.teamId}, ${stageEntry.teamId}) = ${teamId}`,
        ),
      )
      .get()?.seed;
  const a = seedOf(found.a.teamId);
  const b = seedOf(found.b.teamId);
  return a === undefined || b === undefined ? null : { a, b };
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
  const gameScore = context.competition.rulesetJson.game_score ?? null;
  const cup = isCupMatch(found);
  const round = cup ? nodeRound(found.bracketNode) : null;
  const bracket = cup ? cupBrackets(db, [found.stageId]).get(found.stageId) : undefined;
  return {
    match: found,
    competition: context.competition.name,
    title: context.competition.title,
    season: context.season.name,
    theme: context.competition.themeJson,
    leagueLogoKey: context.competition.logoKey,
    timeZone: context.competition.schedulingJson.time_zone,
    teams: { a: teamOf(found.a.teamId), b: teamOf(found.b.teamId) },
    map: first?.map ?? null,
    scoreboard: cardScoreboard(db, found.id),
    overtime:
      found.bestOf === 1 &&
      found.game !== null &&
      found.game.forfeitSide === null &&
      isOvertimeGame(gameScore, found.game.scoreA, found.game.scoreB),
    cupRound: round !== null && bracket ? { round, ...bracket } : null,
    seeds: cup ? cupSeeds(db, found) : null,
    maps:
      found.bestOf === 1
        ? []
        : found.games
            // A map not played yet has no score; a forfeited series shows its forfeit instead.
            .filter((one) => one.forfeitSide === null && one.scoreA + one.scoreB > 0)
            .map((one) => ({
              name: one.map,
              scoreA: one.scoreA,
              scoreB: one.scoreB,
              overtime: isOvertimeGame(gameScore, one.scoreA, one.scoreB),
            })),
  };
}
