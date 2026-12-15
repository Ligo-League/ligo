import { schema, type Db } from '@ligo/db';
import { describe, expect, it } from 'vitest';
import { leagueDatabase, TEST_GUILD, TEST_STAFF_ROLE } from '../testing.ts';
import { grantAccreditation } from './accreditations.ts';
import { readBroadcast, setBroadcastSettings } from './broadcasts.ts';
import type { Actor } from './permissions.ts';
import {
  myRehearsal,
  playRehearsalStep,
  recordRehearsalGame,
  rehearsalBoard,
  rehearsalTeams,
  rehearsalVetoState,
  setRehearsalCountdown,
  setRehearsalSettings,
  startRehearsal,
} from './rehearsals.ts';

// A caster's rehearsal (maintainer, 13 December 2026): a made-up match on their own rehearsal
// scenes, to try the veto, the live score and the scenes before a first stream.

const STAFF: Actor = {
  guildId: TEST_GUILD,
  user: { id: '200000000000000001', displayName: 'Régie' },
  memberRoleIds: [TEST_STAFF_ROLE],
};
const OTHER_STAFF: Actor = { ...STAFF, user: { id: '200000000000000002', displayName: 'Autre' } };
const PLAYER: Actor = {
  ...STAFF,
  user: { id: '200000000000000003', displayName: 'Joueur' },
  memberRoleIds: [],
};
const MATCH = 3; // BRV v CHA, a BO1
const coin = () => 'A' as const;

function leagueOf(db: Db) {
  const league = db.select().from(schema.competition).get();
  if (!league) throw new Error('no competition');
  return { competition: league };
}

function started(db: Db, actor: Actor = STAFF, bestOf = 1) {
  const [a, b] = rehearsalTeams(db, matchOf(db));
  if (!a || !b) throw new Error('no teams');
  const reply = startRehearsal(
    db,
    actor,
    { matchId: MATCH, teamA: a.teamId, teamB: b.teamId, bestOf },
    10,
  );
  if (!reply.ok) throw new Error(reply.error);
  const mine = myRehearsal(db, actor, MATCH);
  if (!mine.ok || !mine.rehearsal) throw new Error('no rehearsal');
  return mine.rehearsal;
}

function matchOf(db: Db) {
  const mine = myRehearsal(db, STAFF, MATCH);
  if (!mine.ok) throw new Error(mine.error);
  return mine.found;
}

describe('a rehearsal', () => {
  it('starts with two of the season’s teams, a format with a sequence, and the season’s pool', () => {
    const db = leagueDatabase();
    const teams = rehearsalTeams(db, matchOf(db));
    expect(teams.length).toBeGreaterThan(2);
    const [a, b] = teams;
    if (!a || !b) throw new Error('no teams');
    const start = (teamA: number, teamB: number, bestOf: number) =>
      startRehearsal(db, STAFF, { matchId: MATCH, teamA, teamB, bestOf }, 10);
    expect(start(a.teamId, a.teamId, 1)).toEqual({ ok: false, error: 'invalid' });
    expect(start(a.teamId, 9999, 1)).toEqual({ ok: false, error: 'invalid' });
    expect(start(a.teamId, b.teamId, 2)).toEqual({ ok: false, error: 'invalid' });
    expect(start(a.teamId, b.teamId, 1)).toEqual({ ok: true });

    const mine = myRehearsal(db, STAFF, MATCH);
    if (!mine.ok || !mine.rehearsal) throw new Error('no rehearsal');
    expect(mine.rehearsal).toMatchObject({
      teams: { a: { team_id: a.teamId, name: a.name }, b: { team_id: b.teamId } },
      best_of: 1,
      steps: [],
      live: { games: [], current: 1 },
    });
    expect(mine.rehearsal.pool).toHaveLength(9);
    expect(
      db
        .select()
        .from(schema.auditLog)
        .all()
        .map((row) => row.action)
        .filter((action) => action.startsWith('broadcast.')),
    ).toEqual(['broadcast.rehearsal_start']);
  });

  it('is for staff and commentators only, and each person has their own', () => {
    const db = leagueDatabase();
    const [a, b] = rehearsalTeams(db, matchOf(db));
    if (!a || !b) throw new Error('no teams');
    expect(
      startRehearsal(
        db,
        PLAYER,
        { matchId: MATCH, teamA: a.teamId, teamB: b.teamId, bestOf: 1 },
        10,
      ),
    ).toEqual({ ok: false, error: 'not_staff' });
    expect(myRehearsal(db, PLAYER, MATCH)).toEqual({ ok: false, error: 'not_staff' });

    started(db, STAFF);
    expect(myRehearsal(db, OTHER_STAFF, MATCH)).toMatchObject({ ok: true, rehearsal: null });

    const competition = leagueOf(db).competition;
    const caster = db
      .insert(schema.player)
      .values({
        orgId: competition.orgId,
        slug: 'rehearsal-caster',
        displayName: 'Caster',
        discordUserId: PLAYER.user.id,
        createdAt: 1,
      })
      .returning()
      .get();
    grantAccreditation(
      db,
      STAFF,
      { competitionId: competition.id, playerId: caster.id, kind: 'commentator' },
      2,
    );
    expect(started(db, PLAYER).steps).toEqual([]);
  });

  it('plays the competition’s veto for both teams, one turn per click, and never the match’s', () => {
    const db = leagueDatabase();
    started(db);
    const league = leagueOf(db);
    const play = (step: number, choice: string) =>
      playRehearsalStep(db, STAFF, { matchId: MATCH, step, choice }, 11, coin);
    const state = () => {
      const mine = myRehearsal(db, STAFF, MATCH);
      if (!mine.ok || !mine.rehearsal) throw new Error('no rehearsal');
      return rehearsalVetoState(league, mine.rehearsal);
    };

    expect(state()).toMatchObject({ status: 'turn', step: 0, team: 'A', action: 'ban' });
    expect(play(0, 'Atlantis')).toEqual({ ok: false, error: 'invalid_choice' });
    expect(play(0, 'Bank')).toEqual({ ok: true });
    // The same click again is one turn late: refused, never played for the other team.
    expect(play(0, 'Chalet')).toEqual({ ok: false, error: 'stale' });
    expect(state()).toMatchObject({ step: 1, team: 'B', action: 'ban' });

    // Every turn to the end, whoever's it is.
    for (let guard = 0; guard < 30; guard += 1) {
      const now = state();
      if (!now || now.status === 'done') break;
      const choice = now.choices[0];
      if (choice === undefined) throw new Error('no choice');
      expect(play(now.step, choice)).toEqual({ ok: true });
    }
    expect(state()).toMatchObject({ status: 'done' });
    expect(play(99, 'Bank')).toEqual({ ok: false, error: 'finished' });

    const mine = myRehearsal(db, STAFF, MATCH);
    if (!mine.ok || !mine.rehearsal) throw new Error('no rehearsal');
    const board = rehearsalBoard(league, mine.rehearsal);
    expect(board[0]).toMatchObject({ action: 'ban', side: 'a', map: 'Bank' });
    expect(board.at(-1)).toMatchObject({ action: 'decider', game: 1 });
    expect(board.at(-1)?.map).not.toBeNull();

    const row = db
      .select()
      .from(schema.match)
      .all()
      .find((entry) => entry.id === MATCH);
    expect(row?.vetoStartedAt).toBeNull();
    expect(db.select().from(schema.vetoStep).all()).toEqual([]);
  });

  it('keeps its own score and settings, never the league’s broadcast', () => {
    const db = leagueDatabase();
    setBroadcastSettings(
      db,
      STAFF,
      { matchId: MATCH, settings: { casters: [{ name: 'Officiel' }] } },
      5,
    );
    // A first rehearsal starts from the league's settings.
    expect(started(db).settings.casters[0]?.name).toBe('Officiel');

    expect(
      recordRehearsalGame(
        db,
        STAFF,
        { matchId: MATCH, game: 1, winner: 'b', scoreA: 4, scoreB: 7 },
        12,
      ),
    ).toEqual({ ok: true });
    expect(
      recordRehearsalGame(
        db,
        STAFF,
        { matchId: MATCH, game: 2, winner: 'a', scoreA: null, scoreB: null },
        12,
      ),
    ).toEqual({ ok: false, error: 'invalid' });
    expect(
      setRehearsalSettings(
        db,
        STAFF,
        { matchId: MATCH, settings: { casters: [{ name: 'Essai' }], caster_count: 1 } },
        13,
      ),
    ).toEqual({ ok: true });
    expect(setRehearsalSettings(db, STAFF, { matchId: MATCH, settings: { nope: 1 } }, 13)).toEqual({
      ok: false,
      error: 'invalid',
    });

    const countdown = (request: Parameters<typeof setRehearsalCountdown>[2]['countdown']) =>
      setRehearsalCountdown(db, STAFF, { matchId: MATCH, countdown: request }, 14);
    expect(countdown({ minutes: 5 })).toEqual({ ok: true });
    expect(countdown({ time: 'x' })).toEqual({ ok: false, error: 'invalid' });
    setRehearsalSettings(
      db,
      STAFF,
      { matchId: MATCH, settings: { casters: [{ name: 'Essai' }], caster_count: 1 } },
      15,
    );

    const mine = myRehearsal(db, STAFF, MATCH);
    if (!mine.ok || !mine.rehearsal) throw new Error('no rehearsal');
    expect(mine.rehearsal.settings.countdown_at).toBe(14 + 5 * 60_000);
    expect(mine.rehearsal.live).toEqual({
      games: [{ winner: 'b', score_a: 4, score_b: 7 }],
      current: 1,
    });
    expect(mine.rehearsal.settings.casters[0]?.name).toBe('Essai');
    const league = readBroadcast(db, leagueOf(db).competition.id);
    expect(league.matchId).toBeNull();
    expect(league.live.games).toEqual([]);
    expect(league.settings.casters[0]?.name).toBe('Officiel');
    expect(league.settings.countdown_at).toBeNull();

    // Starting again clears the veto and the score, and keeps the rehearsal's own settings.
    const again = started(db);
    expect(again.live.games).toEqual([]);
    expect(again.settings.casters[0]?.name).toBe('Essai');
  });

  it('cannot be changed before it is started', () => {
    const db = leagueDatabase();
    expect(
      playRehearsalStep(db, STAFF, { matchId: MATCH, step: 0, choice: 'Bank' }, 11, coin),
    ).toEqual({ ok: false, error: 'no_rehearsal' });
  });
});
