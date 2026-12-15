import { schema } from '@ligo/db';
import { eq, inArray } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { leagueDatabase, TEST_GUILD, TEST_STAFF_ROLE } from '../testing.ts';
import type { Actor } from './permissions.ts';
import { setTeamOwner } from './team-staff.ts';
import { ensurePlayer } from './players.ts';
import {
  chooseVetoStep,
  readVeto,
  resetVeto,
  runVetoTick,
  startVeto,
  vetoAudience,
  vetoBoardOf,
  type VetoView,
} from './veto.ts';
import { leagueMatch } from './reports.ts';
import { findGuildLeague, listLeagueMatches } from '@ligo/db';

const { auditLog, competition, game, match, rosterEntry, season, vetoStep } = schema;

const STAFF: Actor = {
  guildId: TEST_GUILD,
  user: { id: '222222222222222222', displayName: 'Léa Staff' },
  memberRoleIds: [TEST_STAFF_ROLE],
};
const member = (n: number): Actor => ({
  guildId: TEST_GUILD,
  user: { id: `70000000000000000${n}`, displayName: `Member ${n}` },
  memberRoleIds: [],
});
// Match 3 is Bravo (side A) v Charlie (side B), Ligue 1 week 3. Before it, Charlie is 2nd
// (a forfeit against Alpha, 0 rounds) and Bravo 3rd (lost 4-7): Bravo picks the starting side
// and starts the veto, Charlie hosts and picks the overtime side.
const BRAVO = member(1);
const CHARLIE = member(2);
const OUTSIDER = member(4);
const PLAYER = member(5);
const NOW = Date.parse('2026-11-03T12:00:00Z');
const STEP_MS = 240_000;
const POOL = [
  'Bank',
  'Chalet',
  'Clubhouse',
  'Nighthaven Labs',
  'Lair',
  'Villa',
  'Kafe Dostoyevsky',
  'Border',
  'Fortress',
];

/** Match 3's time: 30 minutes after NOW, so its timer runs from the start (M-59). */
const MATCH_AT = NOW + 30 * 60_000;

function league() {
  const db = leagueDatabase();
  db.update(match).set({ scheduledAt: MATCH_AT }).where(eq(match.id, 3)).run();
  setTeamOwner(db, STAFF, { teamId: 2, member: BRAVO.user }, 100);
  setTeamOwner(db, STAFF, { teamId: 3, member: CHARLIE.user }, 100);
  const start = (actor: Actor = BRAVO, coin: 'a' | 'b' = 'b') =>
    startVeto(db, actor, { matchId: 3 }, NOW, () => coin);
  const choose = (actor: Actor, step: number, choice: string, now = NOW) =>
    chooseVetoStep(db, actor, { matchId: 3, step, choice }, now, () => 'a');
  const stored = () => db.select().from(match).where(eq(match.id, 3)).get();
  const steps = () => db.select().from(vetoStep).where(eq(vetoStep.matchId, 3)).all();
  const lineup = (teamId: number, actor: Actor, role: 'player' | 'sub' = 'player') => {
    const { id } = ensurePlayer(
      db,
      { orgId: 1, discordUserId: actor.user.id, displayName: actor.user.displayName },
      100,
    );
    db.insert(rosterEntry)
      .values({ seasonId: row().seasonId, teamId, playerId: id, role, validFrom: 100 })
      .run();
  };
  const row = () => {
    const found = db.select().from(season).get();
    if (!found) throw new Error('No season');
    return { seasonId: found.id };
  };
  return { db, start, choose, stored, steps, lineup };
}
const viewOf = (reply: { ok: true; view: VetoView } | { ok: false; error: string }) => {
  if (!reply.ok) throw new Error(reply.error);
  return reply.view;
};

describe('startVeto', () => {
  it('freezes sides and host from live standings, and the format, pool and timer', () => {
    const { start, stored, db } = league();
    const reply = start();
    expect(reply).toMatchObject({ ok: true, ranks: { a: 3, b: 2 } });
    const view = viewOf(reply);
    expect(view).toMatchObject({ teamA: 'a', host: 'b', byCoin: false, deadline: NOW + STEP_MS });
    expect(view.state).toMatchObject({ status: 'turn', step: 0, team: 'A', action: 'ban' });
    expect(stored()).toMatchObject({
      sideChooser: 'a',
      otSideChooser: 'b',
      hostSide: 'b',
      vetoStartedAt: NOW,
      vetoJson: { pool: POOL, step_seconds: 240, opening: 'ranked', team_a: 'a' },
    });
    expect(
      db.select().from(auditLog).where(eq(auditLog.action, 'match.veto_start')).get(),
    ).toMatchObject({ entityId: '3', afterJson: { byCoin: false, ranks: { a: 3, b: 2 } } });
  });

  it('tosses a coin when both teams share a rank: its winner chooses, and nobody is named host', () => {
    const { db, start, choose, stored, steps } = league();
    // Without results, everyone shares first place.
    db.update(match)
      .set({ status: 'void' })
      .where(inArray(match.id, [1, 2]))
      .run();
    const started = viewOf(start(BRAVO, 'b'));
    expect(started).toMatchObject({ teamA: 'b', host: null, byCoin: true });
    expect(started.state).toMatchObject({ team: 'A', action: 'toss_choice' });
    expect(stored()).toMatchObject({ sideChooser: null, otSideChooser: null, hostSide: null });
    expect(stored()?.vetoJson).toMatchObject({ opening: 'coin', team_a: 'b' });

    // Charlie takes side selection; Bravo then decides who bans first, and takes it.
    expect(choose(BRAVO, 0, 'side_selection')).toEqual({ ok: false, error: 'not_your_turn' });
    const chosen = viewOf(choose(CHARLIE, 0, 'side_selection'));
    expect(chosen.state).toMatchObject({ team: 'B', action: 'first_ban', choices: ['B', 'A'] });
    expect(chosen.roles).toEqual({ firstBan: null, sideSelection: 'b' });
    expect(stored()).toMatchObject({ sideChooser: 'b', otSideChooser: 'a', hostSide: null });
    const decided = viewOf(choose(BRAVO, 1, 'B'));
    expect(decided.roles).toEqual({ firstBan: 'a', sideSelection: 'b' });
    expect(decided.state).toMatchObject({ team: 'B', action: 'ban' });
    expect(steps()).toMatchObject([
      { seq: 0, side: 'b', action: 'toss_choice', choice: 'side_selection' },
      { seq: 1, side: 'a', action: 'first_ban', choice: 'a' },
    ]);
    expect(viewOf(choose(BRAVO, 2, 'Bank')).byCoin).toBe(true);
  });

  it('pings both teams', () => {
    const { start } = league();
    const reply = start();
    expect(reply.ok && reply.mentionUserIds.sort()).toEqual([BRAVO.user.id, CHARLIE.user.id]);
  });

  it('refuses someone with no team, and a team outside the match', () => {
    const { db, start } = league();
    expect(start(OUTSIDER)).toEqual({ ok: false, error: 'no_team' });
    setTeamOwner(db, STAFF, { teamId: 1, member: OUTSIDER.user }, 100);
    expect(start(OUTSIDER)).toEqual({ ok: false, error: 'not_your_match' });
  });

  it('lets league staff start it and choose for whichever team’s turn it is, audited', () => {
    const { db, start, choose, steps } = league();
    expect(start(STAFF).ok).toBe(true);
    expect(choose(STAFF, 0, 'Bank').ok).toBe(true);
    expect(choose(STAFF, 1, 'Chalet').ok).toBe(true);
    expect(steps()).toMatchObject([{ side: 'a' }, { side: 'b' }]);
    expect(
      db.select().from(auditLog).where(eq(auditLog.action, 'match.veto_choice')).all(),
    ).toMatchObject([
      { entityId: '3', afterJson: { side: 'a', choice: 'Bank' } },
      { entityId: '3', afterJson: { side: 'b', choice: 'Chalet' } },
    ]);
  });

  it('keeps staff who play in the match or act for a side to their own side', () => {
    const playing = league();
    playing.lineup(3, STAFF);
    playing.start();
    expect(playing.choose(STAFF, 0, 'Bank')).toEqual({ ok: false, error: 'not_your_turn' });

    const official = league();
    setTeamOwner(official.db, STAFF, { teamId: 3, member: STAFF.user }, 100);
    official.start();
    expect(official.choose(STAFF, 0, 'Bank')).toEqual({ ok: false, error: 'not_your_turn' });
  });

  it('lets a lineup’s players, starter or substitute, start it and choose for their team', () => {
    const { start, choose, lineup } = league();
    lineup(2, PLAYER, 'player');
    lineup(3, OUTSIDER, 'sub');
    expect(start(PLAYER).ok).toBe(true);
    expect(choose(OUTSIDER, 0, 'Bank')).toEqual({ ok: false, error: 'not_your_turn' });
    expect(choose(PLAYER, 0, 'Bank').ok).toBe(true);
    expect(choose(OUTSIDER, 1, 'Chalet').ok).toBe(true);
  });

  it('refuses a player who left the lineup, and every player when the league turns it off', () => {
    const gone = league();
    gone.lineup(2, PLAYER);
    gone.db
      .update(rosterEntry)
      .set({ validTo: NOW - 1 })
      .run();
    expect(gone.start(PLAYER)).toEqual({ ok: false, error: 'no_team' });

    const off = league();
    off.lineup(2, PLAYER);
    const row = off.db.select().from(competition).get();
    if (!row) throw new Error('No competition');
    const veto = { ...row.rulesetJson.veto, players_can_act: false };
    off.db
      .update(competition)
      .set({ rulesetJson: { ...row.rulesetJson, veto } })
      .run();
    expect(off.start(PLAYER)).toEqual({ ok: false, error: 'no_team' });
    off.start();
    expect(off.choose(PLAYER, 0, 'Bank')).toEqual({ ok: false, error: 'not_your_match' });
  });

  it('refuses a second start, a match already reported, and a pool that does not fit', () => {
    const first = league();
    first.start();
    expect(first.start(CHARLIE)).toEqual({ ok: false, error: 'already_started' });

    const reported = league();
    reported.db.update(match).set({ status: 'reported' }).where(eq(match.id, 3)).run();
    expect(reported.start()).toEqual({ ok: false, error: 'not_schedulable' });

    const small = league();
    const row = small.db.select().from(season).get();
    if (!row) throw new Error('No season');
    small.db
      .update(season)
      .set({ settingsJson: { ...row.settingsJson, map_pool: POOL.slice(0, 7) } })
      .run();
    expect(small.start()).toEqual({ ok: false, error: 'pool_size' });
  });
});

describe('chooseVetoStep', () => {
  it("stores the turn's choice and moves to the other team", () => {
    const { start, choose, steps } = league();
    start();
    const view = viewOf(choose(BRAVO, 0, 'Bank'));
    expect(view.state).toMatchObject({ step: 1, team: 'B', action: 'ban' });
    expect(view.steps).toMatchObject([{ team: 'A', matchSide: 'a', action: 'ban', map: 'Bank' }]);
    expect(steps()).toMatchObject([
      { seq: 0, side: 'a', action: 'ban', map: 'Bank', at: NOW, timedOut: false },
    ]);
  });

  it.each([
    ['a team out of turn', CHARLIE, 0, 'Bank', 'not_your_turn'],
    ['someone outside the match', OUTSIDER, 0, 'Bank', 'not_your_match'],
    ['a click on an older message', BRAVO, 3, 'Bank', 'stale'],
    ['a map outside the pool', BRAVO, 0, 'Oregon', 'invalid_choice'],
  ])('refuses %s', (_label, actor, step, choice, error) => {
    const { start, choose, steps } = league();
    start();
    expect(choose(actor, step, choice)).toEqual({ ok: false, error });
    expect(steps()).toEqual([]);
  });

  it('refuses a choice before the veto starts', () => {
    expect(league().choose(BRAVO, 0, 'Bank')).toEqual({ ok: false, error: 'not_started' });
  });

  it('creates the game with its map and bans when the veto ends', () => {
    const { db, start, choose } = league();
    start();
    POOL.slice(0, 8).forEach((map, step) => {
      expect(choose(step % 2 === 0 ? BRAVO : CHARLIE, step, map).ok).toBe(true);
    });
    // Step 8 is the decider, stored on its own; then the two side steps.
    viewOf(choose(BRAVO, 9, 'defense'));
    const view = viewOf(choose(CHARLIE, 10, 'attack'));
    expect(view.state).toMatchObject({
      status: 'done',
      games: [{ n: 1, map: 'Fortress', side: { team: 'A', side: 'defense' } }],
    });
    expect(view.deadline).toBeNull();
    expect(db.select().from(game).where(eq(game.matchId, 3)).all()).toMatchObject([
      {
        n: 1,
        map: 'Fortress',
        status: 'pending',
        bansJson: POOL.slice(0, 8).map((map, index) => ({
          side: index % 2 === 0 ? 'a' : 'b',
          map,
        })),
      },
    ]);
    expect(choose(BRAVO, 11, 'attack')).toEqual({ ok: false, error: 'finished' });
  });
});

describe('runVetoTick', () => {
  it('plays a random choice for a team out of time, once per step time', () => {
    const { db, start, steps } = league();
    start();
    expect(runVetoTick(db, NOW + STEP_MS - 1, () => 0)).toEqual([]);
    const [view] = runVetoTick(db, NOW + STEP_MS, () => 4);
    expect(view?.state).toMatchObject({ step: 1, team: 'B' });
    expect(steps()).toMatchObject([
      { seq: 0, side: 'a', map: 'Lair', timedOut: true, byPlayerId: null },
    ]);
    // The next step's time starts now.
    expect(runVetoTick(db, NOW + STEP_MS + 1, () => 0)).toEqual([]);
  });

  it('leaves a finished veto alone', () => {
    const { db, start } = league();
    start();
    let now = NOW;
    for (let step = 0; step < 12; step += 1) {
      now += STEP_MS;
      runVetoTick(db, now, () => 0);
    }
    const found = leagueMatch(db, findGuildLeague(db, TEST_GUILD) ?? fail(), 3) ?? fail();
    expect(readVeto(db, found, now)?.state.status).toBe('done');
    expect(runVetoTick(db, now + 10 * STEP_MS, () => 0)).toEqual([]);
  });
});

// The timer (M-59, two teams asked): a veto started days before its match runs untimed, so the
// teams take their steps when they like; steps are timed from 60 minutes before the match, and
// never while the match has no time.
describe('the veto timer', () => {
  const HOUR = 3_600_000;
  const DAY = 24 * HOUR;
  const at = (db: ReturnType<typeof league>['db'], time: number | null) =>
    db.update(match).set({ scheduledAt: time }).where(eq(match.id, 3)).run();

  it('waits until 60 minutes before the match, then times each step', () => {
    const { db, start, choose, steps } = league();
    at(db, NOW + 3 * DAY);
    const from = NOW + 3 * DAY - HOUR;
    expect(viewOf(start())).toMatchObject({ deadline: null, timer: { kind: 'waiting', from } });
    // Days pass: nothing is played for the teams; a step taken meanwhile is untimed too.
    expect(runVetoTick(db, from - 1, () => 0)).toEqual([]);
    expect(viewOf(choose(BRAVO, 0, 'Bank', NOW + DAY)).timer).toEqual({ kind: 'waiting', from });
    // The clock starts the timer: the message shows it, and the step gets its full time.
    const [started] = runVetoTick(db, from, () => 0);
    expect(started?.timer).toEqual({ kind: 'running', deadline: from + STEP_MS });
    expect(runVetoTick(db, from + STEP_MS - 1, () => 0)).toEqual([]);
    expect(runVetoTick(db, from + STEP_MS, () => 0)).toHaveLength(1);
    expect(steps().map((step) => step.timedOut)).toEqual([false, true]);
  });

  it('runs no timer while the match has no time', () => {
    const { db, start, steps } = league();
    at(db, null);
    expect(viewOf(start()).timer).toEqual({ kind: 'no_time' });
    expect(runVetoTick(db, NOW + 30 * DAY, () => 0)).toEqual([]);
    expect(steps()).toEqual([]);
  });

  it('gives the full time when a time is agreed late, and waits again if it moves later', () => {
    const { db, start, steps } = league();
    at(db, null);
    start();
    // At NOW + 1 day, the teams agree to play 20 minutes later: the timer starts then.
    const late = NOW + DAY;
    at(db, late + 20 * 60_000);
    const [started] = runVetoTick(db, late, () => 0);
    expect(started?.timer).toEqual({ kind: 'running', deadline: late + STEP_MS });
    expect(runVetoTick(db, late + STEP_MS - 1, () => 0)).toEqual([]);
    expect(steps()).toEqual([]);
    // Moved to the next day: no timer again until an hour before.
    at(db, late + DAY);
    const [waiting] = runVetoTick(db, late + 60_000, () => 0);
    expect(waiting?.timer).toEqual({ kind: 'waiting', from: late + DAY - HOUR });
    expect(runVetoTick(db, late + DAY - HOUR - 1, () => 0)).toEqual([]);
    expect(steps()).toEqual([]);
  });

  it('times every step from the start in a league that sets no such time, as before', () => {
    const { db, start, steps } = league();
    const row = db.select().from(schema.competition).get() ?? fail();
    const ruleset = row.rulesetJson;
    db.update(schema.competition)
      .set({ rulesetJson: { ...ruleset, veto: { ...ruleset.veto, timer_minutes_before: null } } })
      .run();
    at(db, null);
    expect(viewOf(start()).deadline).toBe(NOW + STEP_MS);
    expect(runVetoTick(db, NOW + STEP_MS, () => 0)).toHaveLength(1);
    expect(steps()).toHaveLength(1);
  });
});

function fail(): never {
  throw new Error('Missing test data');
}

describe('resetVeto', () => {
  const REASON = 'Started a day early by mistake';
  /** A veto run to its end on the clock: its steps, its game, frozen sides. */
  function finished() {
    const setup = league();
    setup.start();
    let now = NOW;
    for (let step = 0; step < 12; step += 1) {
      now += STEP_MS;
      runVetoTick(setup.db, now, () => 0);
    }
    const reset = (actor: Actor = STAFF, reason = REASON) =>
      resetVeto(setup.db, actor, { matchId: 3, reason }, now + 1000);
    return { ...setup, reset, now };
  }

  it('lets staff clear the whole veto, its game included, and writes the audit', () => {
    const { db, reset, stored, steps, now } = finished();
    const before = stored();
    const reply = reset();
    expect(reply).toMatchObject({ ok: true, message: null });
    expect(steps()).toEqual([]);
    expect(db.select().from(game).where(eq(game.matchId, 3)).all()).toEqual([]);
    expect(stored()).toMatchObject({
      hostSide: null,
      sideChooser: null,
      otSideChooser: null,
      vetoJson: null,
      vetoStartedAt: null,
      vetoChannelId: null,
      vetoMessageId: null,
      status: 'scheduled',
    });
    const audit = db.select().from(auditLog).where(eq(auditLog.action, 'match.veto_reset')).get();
    expect(audit).toMatchObject({
      actorKind: 'user',
      entity: 'match',
      entityId: '3',
      afterJson: { reason: REASON },
      at: now + 1000,
    });
    expect(audit?.beforeJson).toMatchObject({
      sideChooser: before?.sideChooser,
      hostSide: before?.hostSide,
      veto: before?.vetoJson,
      games: [{ n: 1, map: 'Fortress' }],
    });
    // Eight bans, the decider and the two sides: the whole veto, to restore it if needed.
    expect(audit?.beforeJson).toHaveProperty('steps.length', 11);
  });

  it('gives back the Discord message that showed the veto, to mark it reset', () => {
    const { db, reset } = finished();
    db.update(match)
      .set({ vetoChannelId: '900000000000000001', vetoMessageId: '900000000000000002' })
      .where(eq(match.id, 3))
      .run();
    expect(reset()).toMatchObject({
      ok: true,
      message: { channelId: '900000000000000001', messageId: '900000000000000002' },
    });
  });

  it('lets the veto start again, from the standings as they are then', () => {
    const { start, reset } = finished();
    expect(reset().ok).toBe(true);
    const again = start(CHARLIE);
    expect(again.ok).toBe(true);
    expect(again.ok && again.view.steps).toEqual([]);
  });

  it('resets a veto still under way', () => {
    const { start, choose, steps, db } = league();
    start();
    choose(BRAVO, 0, 'Bank');
    expect(resetVeto(db, STAFF, { matchId: 3, reason: REASON }, NOW).ok).toBe(true);
    expect(steps()).toEqual([]);
  });

  it('refuses a team official, and staff without a reason', () => {
    const { reset, steps } = finished();
    expect(reset(BRAVO)).toEqual({ ok: false, error: 'not_staff' });
    expect(reset(STAFF, '   ')).toEqual({ ok: false, error: 'reason_required' });
    expect(steps()).toHaveLength(11);
  });

  it('refuses a veto not started, and a match no longer scheduled', () => {
    const fresh = league();
    expect(resetVeto(fresh.db, STAFF, { matchId: 3, reason: REASON }, NOW)).toEqual({
      ok: false,
      error: 'not_started',
    });
    const { db, reset } = finished();
    db.update(match).set({ status: 'reported' }).where(eq(match.id, 3)).run();
    expect(reset()).toEqual({ ok: false, error: 'not_schedulable' });
  });

  it('refuses once evidence was uploaded for the match', () => {
    const { db, reset, steps } = finished();
    const uploader = ensurePlayer(
      db,
      { orgId: 1, discordUserId: BRAVO.user.id, displayName: BRAVO.user.displayName },
      NOW,
    );
    db.insert(schema.evidence)
      .values({
        matchId: 3,
        kind: 'score_screenshot',
        objectKey: 'evidence/3/x.png',
        uploadedBy: uploader.id,
        at: NOW,
      })
      .run();
    expect(reset()).toEqual({ ok: false, error: 'has_uploads' });
    expect(steps()).toHaveLength(11);
  });
});

describe('vetoAudience', () => {
  it('lets the sides, their season lineup’s players and league staff follow, nobody else', () => {
    const { db } = league();
    const [found] = listLeagueMatches(db, { matchId: 3 });
    if (!found) throw new Error('no match 3');
    const PLAYER = member(6);
    const id = ensurePlayer(
      db,
      { orgId: 1, discordUserId: PLAYER.user.id, displayName: PLAYER.user.displayName },
      100,
    ).id;
    db.insert(schema.rosterEntry)
      .values({ seasonId: found.seasonId, teamId: 3, playerId: id, role: 'sub', validFrom: 100 })
      .run();
    expect(vetoAudience(db, BRAVO, found)).toMatchObject({
      sides: ['a'],
      staff: false,
      follows: true,
    });
    expect(vetoAudience(db, STAFF, found)).toMatchObject({ sides: [], staff: true, follows: true });
    // A substitute of side B takes that side's choices, since the league lets players act.
    expect(vetoAudience(db, PLAYER, found)).toMatchObject({
      sides: ['b'],
      staff: false,
      follows: true,
    });
    expect(vetoAudience(db, OUTSIDER, found)).toMatchObject({
      sides: [],
      staff: false,
      follows: false,
    });
    // A player who left the lineup no longer follows it.
    db.update(schema.rosterEntry)
      .set({ validTo: 200 })
      .where(eq(schema.rosterEntry.playerId, id))
      .run();
    expect(vetoAudience(db, PLAYER, found).follows).toBe(false);
  });
});

describe('vetoBoardOf', () => {
  it('shows the sequence with no team before the veto, then the maps and match sides', () => {
    const { db, start, choose } = league();
    const ruleset = findGuildLeague(db, TEST_GUILD)?.competition.rulesetJson;
    const [found] = listLeagueMatches(db, { matchId: 3 });
    if (!ruleset || !found) throw new Error('no league');
    const before = vetoBoardOf(db, found, ruleset);
    expect(before).toHaveLength(POOL.length);
    expect(before?.every((slot) => slot.side === null && slot.map === null)).toBe(true);
    expect(before?.at(-1)).toMatchObject({ action: 'decider', game: 1 });
    // Ranked: the lower-ranked side (a) is team A and bans first.
    viewOf(start());
    viewOf(choose(BRAVO, 0, POOL[0] ?? ''));
    const after = vetoBoardOf(db, found, ruleset);
    expect(after?.[0]).toMatchObject({ action: 'ban', side: 'a', map: POOL[0] });
    expect(after?.[1]).toMatchObject({ action: 'ban', side: 'b', map: null });
  });
});
