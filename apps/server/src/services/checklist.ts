import {
  playerTodos,
  teamTodos,
  type PlayerTodo,
  type TeamFacts,
  type TeamTodo,
  type TodoMatch,
} from '@ligo/core';
import { leftSideReader } from './left-teams.ts';
import { listLeagueMatches, schema, type Db, type LeagueMatch } from '@ligo/db';
import { and, asc, desc, eq, inArray, isNull, ne } from 'drizzle-orm';
import { mossCheck } from './moss.ts';
import { highestRole, teamsOfPlayer } from './permissions.ts';
import { pendingInvitesOf } from './role-invites.ts';
import { lineupOf, seasonOf, type MoveSeason } from './roster-move-data.ts';

// What a team or a player still has to do (M-58), read from the database each time it is shown:
// on `/me`, on the team's settings and on the staff page. The rules are core's `teamTodos` and
// `playerTodos`; this file only gathers what they need.

type Reader = Pick<Db, 'select'>;

/** One thing to do, with the opponent's name for a match. */
export interface TeamItem {
  todo: TeamTodo;
  opponent: string | null;
}

/** The season's matches and the time proposals waiting in them, read once for many rosters. */
export interface SeasonMatches {
  matches: LeagueMatch[];
  /** By match ID, the side whose proposal waits for an answer. */
  pending: Map<number, 'a' | 'b'>;
}

export function seasonMatches(db: Reader, seasonId: number): SeasonMatches {
  const all = listLeagueMatches(db, { seasonId });
  // Nothing is left to do for a match against a team that left the season.
  const leftSide = leftSideReader(db, all);
  const matches = all.filter((match) => match.status !== 'scheduled' || leftSide(match) === null);
  const ids = matches.filter((match) => match.status === 'scheduled').map((match) => match.id);
  const pending = new Map<number, 'a' | 'b'>();
  if (ids.length > 0) {
    const rows = db
      .select({ matchId: schema.matchProposal.matchId, side: schema.matchProposal.side })
      .from(schema.matchProposal)
      .where(
        and(inArray(schema.matchProposal.matchId, ids), eq(schema.matchProposal.status, 'pending')),
      )
      .all();
    for (const row of rows) pending.set(row.matchId, row.side);
  }
  return { matches, pending };
}

/** Results that wait for something, and so may wait for their MOSS files (M-66). */
const WAITING: ReadonlySet<string> = new Set(['reported', 'confirmed', 'disputed']);

/** What one side of a reported match still owes of its MOSS files, where they are required. */
function sideMoss(
  db: Reader,
  found: LeagueMatch,
  side: 'a' | 'b',
): { reason: 'replays' | 'files'; missing: number } | null {
  const check = mossCheck(db, found);
  if (!check.required) return null;
  const here = check.gaps.filter((gap) => gap.side === side);
  if (here.some((gap) => gap.kind === 'too_few_players')) return { reason: 'replays', missing: 0 };
  const missing = here.filter((gap) => gap.kind === 'missing' || gap.kind === 'missing_slot');
  return missing.length > 0 ? { reason: 'files', missing: missing.length } : null;
}

/** The roster's managers and its club's: those who help its owner run it. */
function managerCount(db: Reader, teamId: number): number {
  const { clubStaff, team, teamStaff } = schema;
  const own = db
    .select({ playerId: teamStaff.playerId })
    .from(teamStaff)
    .where(
      and(eq(teamStaff.teamId, teamId), eq(teamStaff.role, 'manager'), isNull(teamStaff.until)),
    )
    .all();
  const club = db
    .select({ playerId: clubStaff.playerId })
    .from(clubStaff)
    .innerJoin(team, eq(team.clubId, clubStaff.clubId))
    .where(and(eq(team.id, teamId), eq(clubStaff.role, 'manager'), isNull(clubStaff.until)))
    .all();
  return new Set([...own, ...club].map((row) => row.playerId)).size;
}

/**
 * What the roster still has to do in its season under way; nothing for a roster playing none,
 * where no league's rules apply yet. `known` saves reading the season's matches again when the
 * staff page asks for every roster of a season.
 */
export function teamChecklist(
  db: Reader,
  teamId: number,
  now: number,
  known?: { found: MoveSeason; matches: SeasonMatches },
): TeamItem[] {
  const found = known?.found ?? seasonOf(db, teamId);
  if (!found) return [];
  const { season, competition } = found;
  const { matches, pending } = known?.matches ?? seasonMatches(db, season.id);
  const opponents = new Map<number, string>();
  const todoMatches: TodoMatch[] = matches.flatMap((match) => {
    const side = match.a.teamId === teamId ? 'a' : match.b.teamId === teamId ? 'b' : null;
    if (side === null) return [];
    opponents.set(match.id, side === 'a' ? match.b.name : match.a.name);
    const waiting = pending.get(match.id);
    return [
      {
        matchId: match.id,
        status: match.status,
        scheduledAt: match.scheduledAt,
        window: match.window,
        pendingFrom: waiting === undefined ? null : waiting === side ? 'own' : 'opponent',
      },
    ];
  });
  const ruleset = competition.rulesetJson;
  const moss = ruleset.moss.required
    ? matches.flatMap((match) => {
        const side = match.a.teamId === teamId ? 'a' : match.b.teamId === teamId ? 'b' : null;
        if (side === null || !WAITING.has(match.status)) return [];
        const owed = sideMoss(db, match, side);
        return owed ? [{ matchId: match.id, ...owed }] : [];
      })
    : [];
  const facts: TeamFacts = {
    lineup: lineupOf(db, season.id, teamId, now).map((member) => ({
      role: member.role === 'sub' ? 'sub' : 'player',
      captain: member.captain,
    })),
    starters: ruleset.registration.starters,
    managers: managerCount(db, teamId),
    managersMax: ruleset.team_roles.managers_max,
    matches: todoMatches,
    moss,
    scheduling: competition.schedulingJson,
    now,
  };
  return teamTodos(facts).map((todo) => ({
    todo,
    opponent: 'matchId' in todo ? (opponents.get(todo.matchId) ?? null) : null,
  }));
}

const MATCH_KINDS: ReadonlySet<TeamTodo['kind']> = new Set([
  'match_time_missing',
  'match_time_answer',
  'moss_replays',
  'moss_files',
]);

export interface MeChecklist {
  player: PlayerTodo[];
  /** The rosters the player acts for or captains, with what each still has to do. */
  teams: { name: string; slug: string; items: TeamItem[] }[];
}

/**
 * What the player still has to do, and the rosters they act for. Officials who manage the
 * players see all of a roster's items; a coach and a captain act in matches only, and see the
 * matches' items.
 */
export function meChecklist(
  db: Reader,
  player: { id: number; discordUserId: string | null; statsConsentAt: number | null },
  now: number,
): MeChecklist {
  const { competition, gameAccount, rosterEntry, season, team } = schema;
  const lineups = db
    .select({
      seasonId: rosterEntry.seasonId,
      teamId: rosterEntry.teamId,
      captain: rosterEntry.captain,
      title: competition.title,
      ruleset: competition.rulesetJson,
    })
    .from(rosterEntry)
    .innerJoin(season, eq(rosterEntry.seasonId, season.id))
    .innerJoin(competition, eq(season.competitionId, competition.id))
    .where(
      and(
        eq(rosterEntry.playerId, player.id),
        isNull(rosterEntry.validTo),
        ne(rosterEntry.role, 'coach'),
        inArray(season.status, ['active', 'cup']),
      ),
    )
    .all();
  const accounts = db
    .select({ title: gameAccount.title })
    .from(gameAccount)
    .where(eq(gameAccount.playerId, player.id))
    .all();
  const invites =
    player.discordUserId === null ? [] : pendingInvitesOf(db, player.discordUserId, now);
  const own = playerTodos({
    titles: lineups.map((entry) => entry.title),
    titlesWithAccount: accounts.map((entry) => entry.title),
    statsConsentRequired: lineups.some(
      (entry) => entry.ruleset.registration.stats_consent_required,
    ),
    statsConsent: player.statsConsentAt !== null,
    pendingInvites: invites.length,
    mossOwed: mossOwedBy(db, player.id, lineups),
  });

  const held = teamsOfPlayer(db, player.id);
  const captained = lineups.filter((entry) => entry.captain).map((entry) => entry.teamId);
  const teamIds = [...new Set([...held.map((entry) => entry.teamId), ...captained])];
  const rows =
    teamIds.length === 0
      ? []
      : db
          .select({ id: team.id, name: team.name, slug: team.slug })
          .from(team)
          .where(inArray(team.id, teamIds))
          .all();
  const teams = rows
    .map((row) => {
      const role = highestRole(held, row.id);
      const all = teamChecklist(db, row.id, now);
      const items = role !== null && role !== 'coach' ? all : all.filter(isMatchItem);
      return { name: row.name, slug: row.slug, items };
    })
    .filter((entry) => entry.items.length > 0)
    .sort((x, y) => x.name.localeCompare(y.name));
  return { player: own, teams };
}

const isMatchItem = (item: TeamItem) => MATCH_KINDS.has(item.todo.kind);

/** The reported matches of the player's lineups that wait for their own MOSS file (M-66). */
function mossOwedBy(
  db: Reader,
  playerId: number,
  lineups: readonly {
    seasonId: number;
    teamId: number;
    ruleset: { moss: { required: boolean } };
  }[],
): { matchId: number; opponent: string }[] {
  const owed: { matchId: number; opponent: string }[] = [];
  for (const lineup of lineups) {
    if (!lineup.ruleset.moss.required) continue;
    for (const found of listLeagueMatches(db, { seasonId: lineup.seasonId })) {
      const side =
        found.a.teamId === lineup.teamId ? 'a' : found.b.teamId === lineup.teamId ? 'b' : null;
      if (side === null || !WAITING.has(found.status)) continue;
      const mine = mossCheck(db, found).gaps.some(
        (gap) => gap.kind === 'missing' && gap.playerId === playerId,
      );
      if (mine) owed.push({ matchId: found.id, opponent: found[side === 'a' ? 'b' : 'a'].name });
    }
  }
  return owed;
}

/** The rosters with one kind of thing to do, for the staff page. */
export interface LeagueTodo {
  kind: TeamTodo['kind'];
  level: TeamTodo['level'];
  teams: { name: string; slug: string; opponent: string | null; matchId: number | null }[];
}

const KIND_ORDER: readonly TeamTodo['kind'][] = [
  'lineup_short',
  'no_captain',
  'match_time_missing',
  'match_time_answer',
  'moss_replays',
  'moss_files',
  'no_manager',
];

/**
 * The rosters of the competition's season under way, gathered by what each still has to do,
 * for its staff to remind them in a league channel. `divisions`: a division's staff see their
 * divisions only (M-05); null for league staff. A roster that withdrew or was excluded is left
 * out; a cup's invited rosters, with no place in a division, are not listed.
 */
export function leagueChecklist(
  db: Reader,
  competitionId: number,
  divisions: readonly number[] | null,
  now: number,
): LeagueTodo[] {
  const { competition, division, season, slot, team } = schema;
  const found = db
    .select({ season, competition })
    .from(season)
    .innerJoin(competition, eq(season.competitionId, competition.id))
    .where(and(eq(season.competitionId, competitionId), inArray(season.status, ['active', 'cup'])))
    .orderBy(desc(season.startsOn), desc(season.id))
    .get();
  if (!found) return [];
  const rosters = db
    .select({ id: team.id, name: team.name, slug: team.slug, divisionId: slot.divisionId })
    .from(slot)
    .innerJoin(division, eq(slot.divisionId, division.id))
    .innerJoin(team, eq(slot.teamId, team.id))
    .where(and(eq(division.seasonId, found.season.id), inArray(slot.status, ['active', 'frozen'])))
    .orderBy(asc(team.name))
    .all()
    .filter((row) => divisions === null || divisions.includes(row.divisionId));
  const matches = seasonMatches(db, found.season.id);
  const byKind = new Map<TeamTodo['kind'], LeagueTodo>();
  for (const roster of rosters) {
    for (const { todo, opponent } of teamChecklist(db, roster.id, now, { found, matches })) {
      const entry = byKind.get(todo.kind) ?? { kind: todo.kind, level: todo.level, teams: [] };
      entry.teams.push({
        name: roster.name,
        slug: roster.slug,
        opponent,
        matchId: 'matchId' in todo ? todo.matchId : null,
      });
      byKind.set(todo.kind, entry);
    }
  }
  return KIND_ORDER.flatMap((kind) => byKind.get(kind) ?? []);
}
