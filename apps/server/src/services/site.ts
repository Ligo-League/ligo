import type { ForfeitSide } from '@ligo/core';
import { TITLES, type Title } from '@ligo/titles';
import {
  findClub,
  findLeague,
  findRoster,
  listClubRosters,
  listLeagueMatches,
  schema,
  type Db,
  type LeagueMatch,
} from '@ligo/db';
import { shownScore } from './series.ts';
import { cupBrackets, cupRoundName } from './match-channels.ts';
import { mapPictureUrls } from './game-maps.ts';
import { operatorIconUrls } from './operator-icons.ts';
import { and, asc, desc, eq, inArray, isNotNull, isNull, ne } from 'drizzle-orm';
import { findCompetitionAt, type CompetitionKey, type FoundCompetition } from './competitions.ts';
import { competitionPath, seasonSlug } from './paths.ts';
import { leftSideReader } from './left-teams.ts';
import { leagueStandings, type StandingsTable } from './standings.ts';
import { teamHistory, type HistoryLine } from './team-history.ts';
import { listTeamStaff } from './team-staff.ts';
import { seasonMoves, type PublicMove } from './roster-move-data.ts';

// What the public pages of the website show (design doc section 7). Everything here is public:
// results count only once validated, and no evidence or Discord ID leaves this module.

const { competition, division, game, gameRound, match, org, season, slot, stage, team } = schema;
const { vetoStep } = schema;

type SeasonStatus = (typeof season.$inferSelect)['status'];
type Side = 'a' | 'b';

export interface SeasonLink {
  name: string;
  slug: string;
  status: SeasonStatus;
}

export interface LeagueLinks {
  /** `path` is its address, `/:org/:comp`. */
  competition: { name: string; slug: string; path: string; title: Title };
  seasons: SeasonLink[];
}

const seasonLink = (row: typeof season.$inferSelect): SeasonLink => ({
  name: row.name,
  slug: seasonSlug(row),
  status: row.status,
});

/** Every competition with its seasons, newest first. */
export function listLeagues(db: Pick<Db, 'select'>): LeagueLinks[] {
  const competitions = db
    .select({ row: competition, orgSlug: org.slug })
    .from(competition)
    .innerJoin(org, eq(competition.orgId, org.id))
    .orderBy(asc(competition.name))
    .all();
  return competitions.map(({ row, orgSlug }) => ({
    competition: {
      name: row.name,
      slug: row.slug,
      path: competitionPath(orgSlug, row.slug),
      title: row.title,
    },
    seasons: db
      .select()
      .from(season)
      .where(eq(season.competitionId, row.id))
      .orderBy(desc(season.startsOn), desc(season.id))
      .all()
      .map(seasonLink),
  }));
}

export interface TeamLink {
  name: string;
  tag: string;
  slug: string;
  /** The roster's logo, or its club's; absent where a page does not show logos. */
  logoKey?: string | null;
  /** Its first colour, or its club's. */
  color?: string | null;
}

/** What a match's public line shows. A score appears only once the result counts. */
export type MatchResult =
  { kind: 'score'; a: number; b: number } | { kind: 'forfeit'; by: ForfeitSide } | null;

export interface MatchLine {
  id: number;
  division: string | null;
  week: number | null;
  status: LeagueMatch['status'];
  a: TeamLink;
  b: TeamLink;
  scheduledAt: number | null;
  result: MatchResult;
  /** A cup match's round, counted from the final; null for a league match. */
  cupRound: { fromEnd: number; partial: boolean } | null;
}

const counts = (status: LeagueMatch['status']) => status === 'validated' || status === 'forfeit';

function resultOf(found: LeagueMatch): MatchResult {
  // A series shows the maps won.
  const score = counts(found.status) ? shownScore(found) : null;
  if (!score) return null;
  const { scoreA, scoreB, forfeitSide } = score;
  if (forfeitSide) return { kind: 'forfeit', by: forfeitSide };
  return { kind: 'score', a: scoreA, b: scoreB };
}

interface TeamLook {
  slug: string;
  logoKey: string | null;
  color: string | null;
}

/** Each team's address and look: a roster without its own look wears its club's. */
export function teamLooks(db: Pick<Db, 'select'>, ids: readonly number[]): Map<number, TeamLook> {
  if (ids.length === 0) return new Map();
  const rows = db
    .select({
      id: team.id,
      slug: team.slug,
      logoKey: team.logoKey,
      colors: team.colorsJson,
      clubLogoKey: schema.club.logoKey,
      clubColors: schema.club.colorsJson,
    })
    .from(team)
    .innerJoin(schema.club, eq(team.clubId, schema.club.id))
    .where(inArray(team.id, [...new Set(ids)]))
    .all();
  return new Map(
    rows.map((row) => [
      row.id,
      {
        slug: row.slug,
        logoKey: row.logoKey ?? row.clubLogoKey,
        color: (row.colors ?? row.clubColors)[0] ?? null,
      },
    ]),
  );
}

function linesOf(db: Pick<Db, 'select'>, matches: readonly LeagueMatch[]): MatchLine[] {
  const looks = teamLooks(
    db,
    matches.flatMap((found) => [found.a.teamId, found.b.teamId]),
  );
  const link = (side: LeagueMatch['a']): TeamLink => {
    const look = looks.get(side.teamId);
    return {
      name: side.name,
      tag: side.tag,
      slug: look?.slug ?? '',
      logoKey: look?.logoKey ?? null,
      color: look?.color ?? null,
    };
  };
  const brackets = cupBrackets(db, [
    ...new Set(matches.filter(isBracketMatch).map((found) => found.stageId)),
  ]);
  const cupRoundOf = (found: LeagueMatch): MatchLine['cupRound'] => {
    const bracket = brackets.get(found.stageId);
    const round = Number(/^r(\d+)-/.exec(found.bracketNode ?? '')?.[1]);
    if (!isBracketMatch(found) || !bracket || !Number.isInteger(round)) return null;
    return {
      fromEnd: bracket.rounds - round,
      partial: cupRoundName(round, bracket).key === 'preliminary',
    };
  };
  const leftSide = leftSideReader(db, matches);
  // A match a team that left will not play: a forfeit for the other side, as the 50% rule counts
  // it in the standings; between two such teams it counts for neither. Nothing is stored.
  const settled = (found: LeagueMatch): Pick<MatchLine, 'status' | 'result'> => {
    const by = counts(found.status) || found.status === 'void' ? null : leftSide(found);
    if (by === null) return { status: found.status, result: resultOf(found) };
    return by === 'both'
      ? { status: 'void', result: null }
      : { status: 'forfeit', result: { kind: 'forfeit', by } };
  };
  return matches.map((found) => ({
    id: found.id,
    division: found.division?.name ?? null,
    week: found.week,
    ...settled(found),
    a: link(found.a),
    b: link(found.b),
    scheduledAt: found.scheduledAt,
    cupRound: cupRoundOf(found),
  }));
}

const isBracketMatch = (found: LeagueMatch) => found.stageKind === 'single_elim';

/**
 * Latest result first: by when it came to count, then by week (results imported together share
 * one time), then by when the match was played.
 */
const byLatestResult = (x: LeagueMatch, y: LeagueMatch) =>
  (y.validatedAt ?? 0) - (x.validatedAt ?? 0) ||
  (y.week ?? 0) - (x.week ?? 0) ||
  (y.scheduledAt ?? y.window.start) - (x.scheduledAt ?? x.window.start);

export interface DivisionFixtures {
  division: string;
  weeks: { week: number | null; matches: MatchLine[] }[];
}

/** What a competition's bar shows (proposal E): its badge, its organisation, its season. */
export interface LeagueBarData {
  name: string;
  /** Its game, shown beside its name. */
  title: Title;
  short: string;
  path: string;
  org: { name: string; slug: string };
  season: { name: string; slug: string; status: string } | null;
  hasCup: boolean;
  color: string | null;
}

/** The bar of a competition at one of its seasons (or none, for its rulebook). */
export function leagueBarOf(
  db: Pick<Db, 'select'>,
  found: FoundCompetition,
  seasonRow: typeof season.$inferSelect | null,
): LeagueBarData {
  const orgRow = db
    .select({ name: org.name, slug: org.slug })
    .from(org)
    .where(eq(org.id, found.orgId))
    .get();
  const hasCup =
    seasonRow !== null &&
    db
      .select({ id: stage.id })
      .from(stage)
      .where(and(eq(stage.seasonId, seasonRow.id), eq(stage.kind, 'single_elim')))
      .get() !== undefined;
  return {
    name: found.name,
    title: found.title,
    short: found.slug.toUpperCase(),
    path: found.path,
    org: orgRow ?? { name: found.orgSlug, slug: found.orgSlug },
    season: seasonRow && {
      name: seasonRow.name,
      slug: seasonSlug(seasonRow),
      status: seasonRow.status,
    },
    hasCup,
    color: found.themeJson.accent ?? null,
  };
}

/** The season a competition's pages show by default: the latest one under way, else the latest. */
export function currentSeasonOf(
  db: Pick<Db, 'select'>,
  competitionId: number,
): typeof season.$inferSelect | null {
  const rows = db
    .select()
    .from(season)
    .where(eq(season.competitionId, competitionId))
    .orderBy(desc(season.startsOn), desc(season.id))
    .all();
  return rows.find((row) => row.status === 'active' || row.status === 'cup') ?? rows[0] ?? null;
}

export type SeasonPage =
  | {
      ok: true;
      bar: LeagueBarData;
      competition: { name: string; slug: string; path: string; timeZone: string };
      season: SeasonLink;
      /** The competition's other seasons, for links. */
      seasons: SeasonLink[];
      standings: StandingsTable[];
      fixtures: DivisionFixtures[];
      /** Results that count, the cup's included, the latest to count first. */
      latest: MatchLine[];
      /** The season's approved mercato moves, latest first. */
      moves: PublicMove[];
      /** The season has a cup, shown on its bracket page. */
      hasCup: boolean;
    }
  | { ok: false; error: 'not_found' };

const LATEST_RESULTS = 10;

/** A season's page: standings, fixtures by division and week, and the latest results. */
export function seasonPage(
  db: Pick<Db, 'select'>,
  key: CompetitionKey,
  wantedSeason: string,
): SeasonPage {
  const found = findCompetitionAt(db, key);
  if (!found) return { ok: false, error: 'not_found' };
  const seasons = db
    .select()
    .from(season)
    .where(eq(season.competitionId, found.id))
    .orderBy(desc(season.startsOn), desc(season.id))
    .all();
  const row = seasons.find((candidate) => seasonSlug(candidate) === wantedSeason);
  const league = row && findLeague(db, found.id, row.id);
  if (!row || !league) return { ok: false, error: 'not_found' };

  const standings = leagueStandings(db, league);
  // The league's matches: the cup has its own page, the bracket.
  const all = listLeagueMatches(db, { seasonId: row.id });
  const lines = linesOf(
    db,
    all.filter((found) => found.stageKind === 'round_robin'),
  );
  const bar = leagueBarOf(db, found, row);
  const hasCup = bar.hasCup;
  const fixtures: DivisionFixtures[] = [];
  for (const line of lines) {
    const name = line.division ?? '';
    let group = fixtures.find((candidate) => candidate.division === name);
    if (!group) {
      group = { division: name, weeks: [] };
      fixtures.push(group);
    }
    let week = group.weeks.find((candidate) => candidate.week === line.week);
    if (!week) {
      week = { week: line.week, matches: [] };
      group.weeks.push(week);
    }
    week.matches.push(line);
  }
  // The cup's results too: during the cup, they are the season's latest (13 December 2026).
  const latest = linesOf(
    db,
    all
      .filter((found) => counts(found.status))
      .sort(byLatestResult)
      .slice(0, LATEST_RESULTS),
  ).filter((line) => line.result !== null);

  return {
    ok: true,
    bar,
    competition: {
      name: found.name,
      slug: found.slug,
      path: found.path,
      timeZone: found.schedulingJson.time_zone,
    },
    season: seasonLink(row),
    seasons: seasons.map(seasonLink),
    standings: standings.ok ? standings.tables : [],
    fixtures,
    latest,
    moves: seasonMoves(db, row.id),
    hasCup,
  };
}

/** Where a roster plays: the latest season it has a place in, if any. */
interface Place {
  competition: { name: string; slug: string; path: string; timeZone: string };
  season: SeasonLink;
  division: string;
  seasonId: number;
}

function latestPlace(db: Pick<Db, 'select'>, teamId: number): Place | null {
  const latest = db
    .select({ season, competition, division: division.name, orgSlug: org.slug })
    .from(slot)
    .innerJoin(division, eq(slot.divisionId, division.id))
    .innerJoin(season, eq(division.seasonId, season.id))
    .innerJoin(competition, eq(season.competitionId, competition.id))
    .innerJoin(org, eq(competition.orgId, org.id))
    .where(and(eq(slot.teamId, teamId), ne(season.status, 'registration')))
    .orderBy(desc(season.startsOn), desc(season.id))
    .get();
  if (!latest) return null;
  return {
    competition: {
      name: latest.competition.name,
      slug: latest.competition.slug,
      path: competitionPath(latest.orgSlug, latest.competition.slug),
      timeZone: latest.competition.schedulingJson.time_zone,
    },
    season: seasonLink(latest.season),
    division: latest.division,
    seasonId: latest.season.id,
  };
}

/**
 * A roster's players in the latest season it has a roster in, registration included, so an
 * approved team shows its players before its season starts: starters first, the captain marked.
 */
export function rosterPlayers(
  db: Pick<Db, 'select'>,
  teamId: number,
): {
  name: string;
  slug: string;
  role: (typeof schema.rosterEntry.$inferSelect)['role'];
  captain: boolean;
}[] {
  const { player, rosterEntry } = schema;
  const rosterSeason = db
    .select({ seasonId: rosterEntry.seasonId })
    .from(rosterEntry)
    .innerJoin(season, eq(rosterEntry.seasonId, season.id))
    .where(and(eq(rosterEntry.teamId, teamId), isNull(rosterEntry.validTo)))
    .orderBy(desc(season.startsOn), desc(season.id))
    .get();
  if (!rosterSeason) return [];
  return db
    .select({
      name: player.displayName,
      slug: player.slug,
      role: rosterEntry.role,
      captain: rosterEntry.captain,
    })
    .from(rosterEntry)
    .innerJoin(player, eq(rosterEntry.playerId, player.id))
    .where(
      and(
        eq(rosterEntry.teamId, teamId),
        eq(rosterEntry.seasonId, rosterSeason.seasonId),
        isNull(rosterEntry.validTo),
      ),
    )
    .orderBy(asc(rosterEntry.role), asc(player.displayName))
    .all();
}

/** Who is on a team's roster now, by name, whatever season they are registered for. */
function currentMembers(db: Pick<Db, 'select'>, teamId: number): { name: string; slug: string }[] {
  const { player, rosterPlayer } = schema;
  return db
    .select({ name: player.displayName, slug: player.slug })
    .from(rosterPlayer)
    .innerJoin(player, eq(rosterPlayer.playerId, player.id))
    .where(and(eq(rosterPlayer.teamId, teamId), isNull(rosterPlayer.leftAt)))
    .orderBy(asc(player.displayName))
    .all();
}

export type TeamPage =
  | {
      ok: true;
      team: TeamLink & { id: number; logoKey: string | null; colors: string[] };
      /** What the team says of itself, and where it streams, when it does. */
      about: { description: string | null; streamUrl: string | null };
      club: { name: string; slug: string };
      /** The club's other rosters. */
      siblings: TeamLink[];
      officials: { name: string; role: string }[];
      /** Its roster of the latest season it has one: starters first, the captain marked. */
      players: { name: string; slug: string; role: string; captain: boolean }[];
      /**
       * The team's current members, while it has no roster for any season: a team invited to the
       * cup, or one whose players have joined but not yet been registered. Empty otherwise.
       */
      members: { name: string; slug: string }[];
      /** The latest changes of its people, latest first; all of them are on its own page. */
      history: HistoryLine[];
      /** The latest season the team plays in, if any. */
      season: Omit<Place, 'seasonId'> | null;
      matches: MatchLine[];
    }
  | { ok: false; error: 'not_found' };

/** A team in no competition has no time zone of its own. */
const TIME_ZONE = 'Europe/Paris';
/** How many of its latest changes a team's page shows. */
const HISTORY_SHOWN = 10;

/** A team's page: its club, its officials, and its matches of the latest season it plays in. */
export function teamPage(db: Pick<Db, 'select'>, slug: string): TeamPage {
  const roster = findRoster(db, { slug });
  if (!roster) return { ok: false, error: 'not_found' };
  const officials = listTeamStaff(db, roster.teamId).map((member) => ({
    name: member.displayName,
    role: member.role,
  }));
  const place = latestPlace(db, roster.teamId);
  const matches = place
    ? listLeagueMatches(db, { seasonId: place.seasonId }).filter(
        (found) => found.a.teamId === roster.teamId || found.b.teamId === roster.teamId,
      )
    : [];
  const players = rosterPlayers(db, roster.teamId);
  const members = players.length > 0 ? [] : currentMembers(db, roster.teamId);
  const history = teamHistory(
    db,
    { teamId: roster.teamId, clubId: roster.club.id },
    place?.competition.timeZone ?? TIME_ZONE,
  ).slice(0, HISTORY_SHOWN);
  const siblings = listClubRosters(db, roster.club.id)
    .filter((other) => other.teamId !== roster.teamId)
    .map((other) => ({ name: other.name, tag: other.tag, slug: other.slug }));
  const profile = db
    .select({
      description: schema.team.description,
      canStream: schema.team.canStream,
      streamUrl: schema.team.streamUrl,
    })
    .from(schema.team)
    .where(eq(schema.team.id, roster.teamId))
    .get();
  return {
    ok: true,
    about: {
      description: profile?.description ?? null,
      streamUrl: profile?.canStream ? profile.streamUrl : null,
    },
    team: {
      id: roster.teamId,
      name: roster.name,
      tag: roster.tag,
      slug: roster.slug,
      logoKey: roster.logoKey,
      colors: roster.colors,
    },
    club: { name: roster.club.name, slug: roster.club.slug },
    siblings,
    officials,
    players,
    members,
    history,
    season: place && {
      competition: place.competition,
      season: place.season,
      division: place.division,
    },
    matches: linesOf(db, matches),
  };
}

export type TeamHistoryPage =
  | {
      ok: true;
      team: TeamLink & { id: number };
      club: { id: number; name: string; slug: string };
      timeZone: string;
      lines: HistoryLine[];
    }
  | { ok: false; error: 'not_found' };

/**
 * `/teams/:slug/history`: every change of the team, latest first. `withHidden`: the lines staff
 * have hidden too, for league staff only.
 */
export function teamHistoryPage(
  db: Pick<Db, 'select'>,
  slug: string,
  withHidden = false,
): TeamHistoryPage {
  const roster = findRoster(db, { slug });
  if (!roster) return { ok: false, error: 'not_found' };
  const timeZone = latestPlace(db, roster.teamId)?.competition.timeZone ?? TIME_ZONE;
  return {
    ok: true,
    team: { id: roster.teamId, name: roster.name, tag: roster.tag, slug: roster.slug },
    club: { id: roster.club.id, name: roster.club.name, slug: roster.club.slug },
    timeZone,
    lines: teamHistory(db, { teamId: roster.teamId, clubId: roster.club.id }, timeZone, withHidden),
  };
}

export type ClubPage =
  | {
      ok: true;
      club: {
        id: number;
        name: string;
        slug: string;
        city: string | null;
        colors: string[];
        logoKey: string | null;
      };
      /** Each roster, with where it plays now. */
      /** Grouped by game, in Ligo's order of games. */
      rosters: (TeamLink & { title: Title; place: Omit<Place, 'seasonId'> | null })[];
    }
  | { ok: false; error: 'not_found' };

/** A club's page: its rosters and where each plays. */
export function clubPage(db: Pick<Db, 'select'>, slug: string): ClubPage {
  const found = findClub(db, slug);
  if (!found) return { ok: false, error: 'not_found' };
  const titles = new Map(
    db
      .select({ id: team.id, title: team.title })
      .from(team)
      .where(eq(team.clubId, found.id))
      .all()
      .map((row) => [row.id, row.title]),
  );
  const gameOrder = (title: Title) => TITLES.indexOf(title);
  const rosters = listClubRosters(db, found.id).map((roster) => {
    const place = latestPlace(db, roster.teamId);
    return {
      title: titles.get(roster.teamId) ?? 'r6',
      name: roster.name,
      tag: roster.tag,
      slug: roster.slug,
      place: place && {
        competition: place.competition,
        season: place.season,
        division: place.division,
      },
    };
  });
  return {
    ok: true,
    club: {
      id: found.id,
      name: found.name,
      slug: found.slug,
      city: found.city,
      colors: found.colorsJson,
      logoKey: found.logoKey,
    },
    // Stable: within a game, the rosters keep their order by name.
    rosters: rosters.sort((a, b) => gameOrder(a.title) - gameOrder(b.title)),
  };
}

export interface GameLine {
  n: number;
  map: string | null;
  /** Null until the result counts. */
  score: { a: number; b: number } | null;
  bans: { team: string; map: string }[];
  /**
   * Each counted round's winner and how it won (the replay's win condition, null for a round
   * staff awarded), once the result counts and the stitch applies (by itself or as staff
   * decided); empty otherwise (5-11).
   */
  rounds: { winner: 'a' | 'b'; how: string | null }[];
}

/** One map of the veto, in the order the veto settled it. */
export interface VetoLine {
  action: 'ban' | 'pick' | 'decider';
  map: string;
  /** The team that banned or picked it; null for the decider. */
  team: string | null;
  /** The game it is played as; null for a ban. */
  game: number | null;
}

export type MatchPage =
  | {
      ok: true;
      match: MatchLine;
      league: {
        competition: { name: string; slug: string; path: string; timeZone: string };
        season: SeasonLink;
      };
      /** The host the veto named; null when the teams agree on it, or before the veto. */
      host: string | null;
      games: GameLine[];
      /**
       * The veto run on Ligo, map by map in its own order (bans, picks, bans, decider), once its
       * games exist; empty otherwise, and each game then shows its own bans (M-59).
       */
      veto: VetoLine[];
      bestOf: number;
      bar: LeagueBarData;
      /** The pictures the Ligo admin uploaded for the game's maps, by map key. */
      mapPictures: Record<string, string>;
      /** The icons the Ligo admin uploaded for the game's operators, by `operatorKey`. */
      operatorIcons: Record<string, string>;
    }
  | { ok: false; error: 'not_found' };

/** A match's page: its teams, time, result, and each game's map and bans. */
export function matchPage(db: Pick<Db, 'select'>, matchId: number): MatchPage {
  const [found] = listLeagueMatches(db, { matchId });
  if (!found) return { ok: false, error: 'not_found' };
  const [line] = linesOf(db, [found]);
  const context = db
    .select({ season, competition, hostSide: match.hostSide, orgSlug: org.slug })
    .from(match)
    .innerJoin(schema.stage, eq(match.stageId, schema.stage.id))
    .innerJoin(season, eq(schema.stage.seasonId, season.id))
    .innerJoin(competition, eq(season.competitionId, competition.id))
    .innerJoin(org, eq(competition.orgId, org.id))
    .where(eq(match.id, found.id))
    .get();
  if (!line || !context) return { ok: false, error: 'not_found' };
  const nameOf = (side: Side) => found[side].name;
  const games = db
    .select()
    .from(game)
    .where(and(eq(game.matchId, found.id), ne(game.status, 'void')))
    .orderBy(asc(game.n))
    .all()
    .map((row): GameLine => ({
      n: row.n,
      map: row.map,
      score: counts(found.status) ? { a: row.scoreA, b: row.scoreB } : null,
      bans: row.bansJson.map((ban) => ({ team: nameOf(ban.side), map: ban.map })),
      rounds:
        counts(found.status) && (row.stitchStatus === 'auto' || row.stitchStatus === 'staff')
          ? db
              .select({ winner: gameRound.winnerSide, how: schema.segmentRound.winCondition })
              .from(gameRound)
              .leftJoin(
                schema.segmentRound,
                and(
                  eq(schema.segmentRound.segmentId, gameRound.segmentId),
                  eq(schema.segmentRound.localN, gameRound.localN),
                ),
              )
              .where(and(eq(gameRound.gameId, row.id), isNotNull(gameRound.n)))
              .orderBy(asc(gameRound.n))
              .all()
              .flatMap((round) =>
                round.winner === null ? [] : [{ winner: round.winner, how: round.how }],
              )
          : [],
    }));
  const veto =
    games.length === 0
      ? []
      : db
          .select({
            action: vetoStep.action,
            side: vetoStep.side,
            map: vetoStep.map,
            game: vetoStep.gameN,
          })
          .from(vetoStep)
          .where(
            and(
              eq(vetoStep.matchId, found.id),
              inArray(vetoStep.action, ['ban', 'pick', 'decider']),
            ),
          )
          .orderBy(asc(vetoStep.seq))
          .all()
          .flatMap((step): VetoLine[] =>
            step.map === null ||
            (step.action !== 'ban' && step.action !== 'pick' && step.action !== 'decider')
              ? []
              : [
                  {
                    action: step.action,
                    map: step.map,
                    team: step.side === null ? null : nameOf(step.side),
                    game: step.action === 'ban' ? null : step.game,
                  },
                ],
          );
  return {
    ok: true,
    match: line,
    league: {
      competition: {
        name: context.competition.name,
        slug: context.competition.slug,
        path: competitionPath(context.orgSlug, context.competition.slug),
        timeZone: context.competition.schedulingJson.time_zone,
      },
      season: seasonLink(context.season),
    },
    host: context.hostSide ? nameOf(context.hostSide) : null,
    games,
    veto,
    bestOf: found.bestOf,
    bar: leagueBarOf(
      db,
      {
        ...context.competition,
        orgSlug: context.orgSlug,
        path: competitionPath(context.orgSlug, context.competition.slug),
      },
      context.season,
    ),
    mapPictures: mapPictureUrls(db, context.competition.title),
    operatorIcons: operatorIconUrls(db, context.competition.title),
  };
}
