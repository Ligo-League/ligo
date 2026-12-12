import { playPeriod } from './scheduling.ts';
import type { SchedulingSettings } from './settings.ts';

// What a team or a player still has to do (M-58, maintainer, 6 December 2026), shown on `/me`,
// the team's settings and the staff page, each item linking to the page that does it. Worked out
// from what Ligo knows each time, never stored. `needed`: the league cannot run without it;
// `advised`: it helps the team, and no rule asks for it.

export type TodoLevel = 'needed' | 'advised';

export interface TodoMatch {
  matchId: number;
  /** Only a match still `scheduled` waits for a time; one reported or settled does not. */
  status: string;
  scheduledAt: number | null;
  /** Its planned week. */
  window: { start: number; end: number };
  /** Which side made the time proposal waiting for an answer, if one does. */
  pendingFrom: 'own' | 'opponent' | null;
}

export interface TeamFacts {
  /** The roster's lineup of the season under way; null when it plays none. */
  lineup: readonly { role: 'player' | 'sub'; captain: boolean }[] | null;
  /** The players a lineup needs to play (`ruleset.registration.starters`). */
  starters: number;
  /** Its managers, the club's managers included; the owner and the coach are not counted. */
  managers: number;
  managersMax: number;
  /** Its matches of the season under way. */
  matches: readonly TodoMatch[];
  /**
   * Its reported matches still waiting for its side's MOSS files (M-66): `replays` where its
   * replays are missing, which say who owes a file; `files` with how many are missing.
   */
  moss: readonly { matchId: number; reason: 'replays' | 'files'; missing: number }[];
  scheduling: Pick<SchedulingSettings, 'time_zone' | 'extension_weeks' | 'auto_slot'>;
  now: number;
}

export type TeamTodo =
  | { kind: 'lineup_short'; level: 'needed'; count: number; needed: number }
  | { kind: 'no_captain'; level: 'needed' }
  | { kind: 'match_time_missing'; level: 'needed'; matchId: number }
  | { kind: 'match_time_answer'; level: 'needed'; matchId: number }
  | { kind: 'moss_replays'; level: 'needed'; matchId: number }
  | { kind: 'moss_files'; level: 'needed'; matchId: number; missing: number }
  | { kind: 'no_manager'; level: 'advised' };

export type TeamTodoKind = TeamTodo['kind'];

/** What the roster still has to do, what is needed first. */
export function teamTodos(facts: TeamFacts): TeamTodo[] {
  const todos: TeamTodo[] = [];
  const { lineup } = facts;
  if (lineup !== null) {
    // Substitutes play too: a lineup can play once it has enough players, whatever their role.
    if (lineup.length < facts.starters) {
      todos.push({
        kind: 'lineup_short',
        level: 'needed',
        count: lineup.length,
        needed: facts.starters,
      });
    }
    // The captain is a starter (O-30): with no starter, the lineup's players come first.
    const hasStarter = lineup.some((member) => member.role === 'player');
    if (hasStarter && !lineup.some((member) => member.captain)) {
      todos.push({ kind: 'no_captain', level: 'needed' });
    }
  }
  for (const match of facts.matches) {
    const todo = matchTodo(match, facts);
    if (todo) todos.push(todo);
  }
  for (const waiting of facts.moss) {
    todos.push(
      waiting.reason === 'replays'
        ? { kind: 'moss_replays', level: 'needed', matchId: waiting.matchId }
        : {
            kind: 'moss_files',
            level: 'needed',
            matchId: waiting.matchId,
            missing: waiting.missing,
          },
    );
  }
  if (facts.managersMax > 0 && facts.managers === 0) {
    todos.push({ kind: 'no_manager', level: 'advised' });
  }
  return todos;
}

/**
 * A match the teams must set a time for: from the start of its week to the end of its
 * extension, after which the automatic time or staff set it (design doc section 5).
 */
function matchTodo(match: TodoMatch, facts: TeamFacts): TeamTodo | null {
  if (match.status !== 'scheduled' || match.scheduledAt !== null) return null;
  const period = playPeriod(match.window, facts.scheduling);
  if (facts.now < period.start || facts.now >= period.extensionEnd) return null;
  if (match.pendingFrom === 'own') return null;
  return match.pendingFrom === 'opponent'
    ? { kind: 'match_time_answer', level: 'needed', matchId: match.matchId }
    : { kind: 'match_time_missing', level: 'needed', matchId: match.matchId };
}

export interface PlayerFacts {
  /** The titles of the lineups the player is in, in seasons under way. */
  titles: readonly string[];
  /** The titles the player has a game account for. */
  titlesWithAccount: readonly string[];
  /** Whether a league whose lineup they are in requires stats consent (O-20). */
  statsConsentRequired: boolean;
  statsConsent: boolean;
  /** Lineup invitations waiting for their answer (M-52). */
  pendingInvites: number;
  /** The reported matches waiting for this player's own MOSS file (M-66). */
  mossOwed: readonly { matchId: number; opponent: string }[];
}

export type PlayerTodo =
  | { kind: 'game_account'; level: 'needed'; title: string }
  | { kind: 'stats_consent'; level: 'needed' }
  | { kind: 'role_invite'; level: 'needed'; count: number }
  | { kind: 'moss_file'; level: 'needed'; matchId: number; opponent: string };

export function playerTodos(facts: PlayerFacts): PlayerTodo[] {
  // A result waits for them: first.
  const todos: PlayerTodo[] = facts.mossOwed.map((owed) => ({
    kind: 'moss_file',
    level: 'needed',
    ...owed,
  }));
  if (facts.pendingInvites > 0) {
    todos.push({ kind: 'role_invite', level: 'needed', count: facts.pendingInvites });
  }
  for (const title of new Set(facts.titles)) {
    if (!facts.titlesWithAccount.includes(title)) {
      todos.push({ kind: 'game_account', level: 'needed', title });
    }
  }
  if (facts.statsConsentRequired && !facts.statsConsent) {
    todos.push({ kind: 'stats_consent', level: 'needed' });
  }
  return todos;
}
