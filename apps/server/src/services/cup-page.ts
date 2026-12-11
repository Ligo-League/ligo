import {
  bracketRows,
  cupRoundTimes,
  resolveBracket,
  singleElimination,
  stageConfigSchema,
  type BracketOutcome,
} from '@ligo/core';
import { schema, type Db } from '@ligo/db';
import { and, asc, desc, eq, inArray, sql } from 'drizzle-orm';
import { findCompetitionAt, type CompetitionKey } from './competitions.ts';
import { seasonSlug } from './paths.ts';
import { leagueBarOf, type LeagueBarData } from './site.ts';

// The public bracket of a season's cup (`/:org/:competition/:season/bracket`, design doc
// section 10): every round with its days, every match with its teams once known, its result and
// its time. Worked out from the stored results, as the standings are.

const { game, match, season, slot, stage, stageEntry, team } = schema;

export interface BracketTeam {
  name: string;
  tag: string;
  slug: string;
  seed: number;
  logoKey: string | null;
  color: string | null;
}

export type BracketSide =
  | { kind: 'team'; team: BracketTeam }
  /** The winner of an earlier match, by its number on the page (from 1, top to bottom). */
  | { kind: 'winner_of'; number: number }
  /** Nobody: the earlier match sent no winner (both teams absent). */
  | { kind: 'none' };

export interface BracketMatchView {
  id: number;
  /** From 1, the order of the matches on the page, round by round, top to bottom. */
  number: number;
  round: number;
  /** Its row in its round's column when the bracket is drawn, from 1 at the top. */
  row: number;
  bestOf: number;
  a: BracketSide;
  b: BracketSide;
  status: string;
  /** Maps won in a series, rounds in a single map, or who forfeited. */
  result: { kind: 'score'; a: number; b: number } | { kind: 'forfeit'; by: string } | null;
  /** The side that went through, once known. */
  winner: 'a' | 'b' | null;
  /** Through without playing: the other side sent nobody. */
  walkover: boolean;
  scheduledAt: number | null;
}

export interface BracketRoundView {
  number: number;
  /** Rounds before the final: 0 for the final, 1 for the semi-finals. */
  fromEnd: number;
  /** A first round where the top seeds have byes: the preliminary round. */
  partial: boolean;
  bestOf: number;
  start: number;
  /** Excluded: the midnight after the last day. */
  end: number;
  agreeBy: number;
  fixedAt: number | null;
}

export type CupPage =
  | {
      ok: true;
      competition: { name: string; path: string; timeZone: string };
      season: { name: string; slug: string };
      rounds: BracketRoundView[];
      matches: BracketMatchView[];
      /** The cup's winner, once the final is decided. */
      champion: BracketTeam | null;
      bar: LeagueBarData;
    }
  | { ok: false; error: 'not_found' };

/** The season's cup, or not found when the season has none. */
export function cupPage(
  db: Pick<Db, 'select'>,
  key: CompetitionKey,
  wantedSeason: string,
): CupPage {
  const found = findCompetitionAt(db, key);
  if (!found) return { ok: false, error: 'not_found' };
  const seasonRow = db
    .select()
    .from(season)
    .where(eq(season.competitionId, found.id))
    .orderBy(desc(season.startsOn))
    .all()
    .find((candidate) => seasonSlug(candidate) === wantedSeason);
  const cupStage =
    seasonRow &&
    db
      .select()
      .from(stage)
      .where(and(eq(stage.seasonId, seasonRow.id), eq(stage.kind, 'single_elim')))
      .get();
  if (!seasonRow || !cupStage) return { ok: false, error: 'not_found' };
  const timeZone = found.schedulingJson.time_zone;

  const entries = db
    .select({
      seed: stageEntry.seed,
      name: team.name,
      tag: team.tag,
      slug: team.slug,
      teamLogo: team.logoKey,
      teamColors: team.colorsJson,
      clubLogo: schema.club.logoKey,
      clubColors: schema.club.colorsJson,
    })
    .from(stageEntry)
    .leftJoin(slot, eq(stageEntry.slotId, slot.id))
    .innerJoin(team, sql`${team.id} = coalesce(${slot.teamId}, ${stageEntry.teamId})`)
    .innerJoin(schema.club, eq(team.clubId, schema.club.id))
    .where(eq(stageEntry.stageId, cupStage.id))
    .all()
    // A roster without its own look wears its club's.
    .map(({ teamLogo, teamColors, clubLogo, clubColors, ...entry }) => ({
      ...entry,
      logoKey: teamLogo ?? clubLogo,
      color: (teamColors ?? clubColors)[0] ?? null,
    }));
  const teamOfSeed = new Map(entries.map((entry) => [entry.seed, entry]));
  const built = singleElimination(entries.length);
  if (!built.ok) return { ok: false, error: 'not_found' };

  const rows = db
    .select()
    .from(match)
    .where(eq(match.stageId, cupStage.id))
    .orderBy(asc(match.id))
    .all();
  const games = db
    .select()
    .from(game)
    .where(
      and(
        inArray(
          game.matchId,
          rows.map((row) => row.id),
        ),
        eq(game.status, 'final'),
      ),
    )
    .orderBy(asc(game.n))
    .all();
  const rowOfNode = new Map(rows.map((row) => [row.bracketNode, row]));
  const outcomes = new Map<string, BracketOutcome>();
  const results = new Map<string, BracketMatchView['result']>();
  for (const row of rows) {
    if (row.bracketNode === null) continue;
    const played = games.filter((candidate) => candidate.matchId === row.id);
    if (row.status === 'forfeit') {
      const by = played[0]?.forfeitSide ?? null;
      if (by === null) continue;
      results.set(row.bracketNode, { kind: 'forfeit', by });
      outcomes.set(row.bracketNode, by === 'both' ? 'none' : by === 'a' ? 'b' : 'a');
    } else if (row.status === 'validated' && played.length > 0) {
      const single = row.bestOf === 1 && played.length === 1 ? played[0] : undefined;
      const score = single
        ? { a: single.scoreA, b: single.scoreB }
        : {
            a: played.filter((one) => one.scoreA > one.scoreB).length,
            b: played.filter((one) => one.scoreB > one.scoreA).length,
          };
      results.set(row.bracketNode, { kind: 'score', ...score });
      if (score.a !== score.b) outcomes.set(row.bracketNode, score.a > score.b ? 'a' : 'b');
    }
  }
  // A result that no longer fits the bracket is left out rather than hiding the whole cup.
  let resolved = resolveBracket(built.matches, outcomes);
  if (!resolved.ok) resolved = resolveBracket(built.matches, new Map());
  if (!resolved.ok) return { ok: false, error: 'not_found' };

  const drawnRows = bracketRows(built.matches);
  const numberOf = new Map(built.matches.map((node, index) => [node.node, index + 1]));
  const teamView = (seed: number): BracketTeam | null => {
    const entry = teamOfSeed.get(seed);
    return entry ? { ...entry, seed } : null;
  };
  const matches = built.matches.flatMap((node): BracketMatchView[] => {
    const row = rowOfNode.get(node.node);
    const state = resolved.nodes.get(node.node);
    if (!row || !state) return [];
    const side = (which: 'a' | 'b'): BracketSide => {
      const participant = state[which];
      const source = node[which];
      if (participant.kind === 'seed') {
        const shown = teamView(participant.seed);
        if (shown) return { kind: 'team', team: shown };
      }
      if (participant.kind === 'none') return { kind: 'none' };
      return source.kind === 'winner_of'
        ? { kind: 'winner_of', number: numberOf.get(source.node) ?? 0 }
        : { kind: 'none' };
    };
    return [
      {
        id: row.id,
        number: numberOf.get(node.node) ?? 0,
        round: node.round,
        row: drawnRows.get(node.node) ?? 1,
        bestOf: row.bestOf,
        a: side('a'),
        b: side('b'),
        status: row.status,
        result: results.get(node.node) ?? null,
        winner: state.winner,
        walkover: state.state === 'walkover',
        scheduledAt: row.scheduledAt,
      },
    ];
  });

  const config = stageConfigSchema.parse(cupStage.configJson);
  const firstRound = built.matches.filter((node) => node.round === 1).length;
  const rounds = (config.rounds ?? []).map((round, index): BracketRoundView => {
    const times = cupRoundTimes(round, timeZone);
    return {
      number: index + 1,
      fromEnd: built.rounds - index - 1,
      partial: index === 0 && firstRound < 2 ** (built.rounds - 1),
      bestOf: round.best_of,
      ...times,
    };
  });
  const champion = resolved.champion.kind === 'seed' ? teamView(resolved.champion.seed) : null;
  return {
    ok: true,
    bar: leagueBarOf(db, found, seasonRow),
    competition: { name: found.name, path: found.path, timeZone },
    season: { name: seasonRow.name, slug: seasonSlug(seasonRow) },
    rounds,
    matches,
    champion,
  };
}
