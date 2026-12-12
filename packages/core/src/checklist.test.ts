import { describe, expect, it } from 'vitest';
import { playerTodos, teamTodos, type TeamFacts, type TodoMatch } from './checklist.ts';
import { schedulingSchema } from './settings.ts';
import { weekWindow } from './time.ts';

// What a team or a player still has to do (M-58, maintainer, 6 December 2026): worked out from
// what Ligo knows each time it is shown, never stored, so it is never out of date.

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
// LFR: one extension week, then Sunday 21:00 French time.
const LFR = schedulingSchema.parse({ rounds_per_week: 1 });
// Season 3, week 6: Monday 23 to Sunday 29 November 2026; its extension runs to 6 December.
const WEEK_6 = weekWindow('2026-10-19', 6, 'Europe/Paris');
const WEDNESDAY = WEEK_6.start + 2 * DAY + 12 * HOUR;

const starter = { role: 'player', captain: false } as const;
const captain = { role: 'player', captain: true } as const;
const sub = { role: 'sub', captain: false } as const;

const MATCH: TodoMatch = {
  matchId: 7,
  status: 'scheduled',
  scheduledAt: null,
  window: WEEK_6,
  pendingFrom: null,
};

const READY: TeamFacts = {
  lineup: [captain, starter, starter, starter, starter, sub],
  starters: 5,
  managers: 1,
  managersMax: 3,
  matches: [{ ...MATCH, scheduledAt: WEDNESDAY + DAY }],
  moss: [],
  scheduling: LFR,
  now: WEDNESDAY,
};

describe('teamTodos', () => {
  it('asks nothing of a roster with a captain, a full lineup, a manager and its times set', () => {
    expect(teamTodos(READY)).toEqual([]);
  });

  it('asks for a captain among the lineup’s players', () => {
    expect(teamTodos({ ...READY, lineup: [starter, starter, starter, starter, starter] })).toEqual([
      { kind: 'no_captain', level: 'needed' },
    ]);
  });

  it('counts substitutes toward the players a lineup needs to play', () => {
    expect(teamTodos({ ...READY, lineup: [captain, starter, starter, sub] })).toEqual([
      { kind: 'lineup_short', level: 'needed', count: 4, needed: 5 },
    ]);
    expect(teamTodos({ ...READY, lineup: [captain, starter, starter, sub, sub] })).toEqual([]);
  });

  it('asks an empty lineup for players first, not for a captain it cannot name yet', () => {
    expect(teamTodos({ ...READY, lineup: [] })).toEqual([
      { kind: 'lineup_short', level: 'needed', count: 0, needed: 5 },
    ]);
    expect(teamTodos({ ...READY, lineup: [sub, sub] })).toEqual([
      { kind: 'lineup_short', level: 'needed', count: 2, needed: 5 },
    ]);
  });

  it('asks nothing of the lineup of a roster playing no season under way', () => {
    expect(teamTodos({ ...READY, lineup: null, matches: [] })).toEqual([]);
  });

  it('advises naming a manager, unless the league allows none', () => {
    expect(teamTodos({ ...READY, managers: 0 })).toEqual([
      { kind: 'no_manager', level: 'advised' },
    ]);
    expect(teamTodos({ ...READY, managers: 0, managersMax: 0 })).toEqual([]);
  });

  it('asks for a time for a match of a week under way that has none and no proposal', () => {
    expect(teamTodos({ ...READY, matches: [MATCH] })).toEqual([
      { kind: 'match_time_missing', level: 'needed', matchId: 7 },
    ]);
  });

  it('asks to answer the opponent’s proposal, and nothing while waiting for theirs', () => {
    expect(teamTodos({ ...READY, matches: [{ ...MATCH, pendingFrom: 'opponent' }] })).toEqual([
      { kind: 'match_time_answer', level: 'needed', matchId: 7 },
    ]);
    expect(teamTodos({ ...READY, matches: [{ ...MATCH, pendingFrom: 'own' }] })).toEqual([]);
  });

  it('still asks during the extension, until the teams can no longer set a time', () => {
    const extension = WEEK_6.end + 2 * DAY;
    expect(teamTodos({ ...READY, matches: [MATCH], now: extension })).toEqual([
      { kind: 'match_time_missing', level: 'needed', matchId: 7 },
    ]);
    // 7 December 2026 at midnight, Paris: the extension is over; the automatic time or staff set it.
    const over = WEEK_6.end + 7 * DAY;
    expect(teamTodos({ ...READY, matches: [MATCH], now: over })).toEqual([]);
  });

  it('asks nothing of a match whose week has not started, or that is played or settled', () => {
    const before = WEEK_6.start - HOUR;
    expect(teamTodos({ ...READY, matches: [MATCH], now: before })).toEqual([]);
    for (const status of ['reported', 'validated', 'forfeit', 'void']) {
      expect(teamTodos({ ...READY, matches: [{ ...MATCH, status }] })).toEqual([]);
    }
  });

  it('lists what is needed before what is advised, matches in the order given', () => {
    const facts: TeamFacts = {
      ...READY,
      lineup: [starter, starter, starter],
      managers: 0,
      matches: [MATCH, { ...MATCH, matchId: 9, pendingFrom: 'opponent' }],
    };
    expect(teamTodos(facts).map((todo) => todo.kind)).toEqual([
      'lineup_short',
      'no_captain',
      'match_time_missing',
      'match_time_answer',
      'no_manager',
    ]);
  });

  it('asks for the replays, then the MOSS files, a reported match still waits for (M-66)', () => {
    const facts: TeamFacts = {
      ...READY,
      moss: [
        { matchId: 7, reason: 'replays', missing: 0 },
        { matchId: 9, reason: 'files', missing: 2 },
      ],
    };
    expect(teamTodos(facts)).toEqual([
      { kind: 'moss_replays', level: 'needed', matchId: 7 },
      { kind: 'moss_files', level: 'needed', matchId: 9, missing: 2 },
    ]);
  });
});

describe('playerTodos', () => {
  const PLAYER = {
    titles: ['r6'],
    titlesWithAccount: ['r6'],
    statsConsentRequired: false,
    statsConsent: false,
    pendingInvites: 0,
    mossOwed: [],
  } as const;

  it('asks nothing of a player whose account is complete', () => {
    expect(playerTodos(PLAYER)).toEqual([]);
  });

  it('asks for the game account of each title the player plays a season of', () => {
    expect(playerTodos({ ...PLAYER, titles: ['r6', 'valorant'] })).toEqual([
      { kind: 'game_account', level: 'needed', title: 'valorant' },
    ]);
    expect(playerTodos({ ...PLAYER, titles: [], titlesWithAccount: [] })).toEqual([]);
  });

  it('asks for stats consent only where a league of theirs requires it', () => {
    expect(playerTodos({ ...PLAYER, statsConsentRequired: true })).toEqual([
      { kind: 'stats_consent', level: 'needed' },
    ]);
    expect(playerTodos({ ...PLAYER, statsConsentRequired: true, statsConsent: true })).toEqual([]);
  });

  it('asks to answer the lineup invitations waiting', () => {
    expect(playerTodos({ ...PLAYER, pendingInvites: 2 })).toEqual([
      { kind: 'role_invite', level: 'needed', count: 2 },
    ]);
  });

  it('asks for the player’s own MOSS file of each match that waits for it, first (M-66)', () => {
    expect(
      playerTodos({
        ...PLAYER,
        pendingInvites: 1,
        mossOwed: [
          { matchId: 7, opponent: 'Bravo' },
          { matchId: 9, opponent: 'Charlie' },
        ],
      }),
    ).toEqual([
      { kind: 'moss_file', level: 'needed', matchId: 7, opponent: 'Bravo' },
      { kind: 'moss_file', level: 'needed', matchId: 9, opponent: 'Charlie' },
      { kind: 'role_invite', level: 'needed', count: 1 },
    ]);
  });
});
