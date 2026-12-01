import { listLeagueMatches, schema } from '@ligo/db';
import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { leagueDatabase, TEST_GUILD, TEST_STAFF_ROLE } from '../testing.ts';
import { cupSeedsOf } from './cup-rules.ts';
import { createCup, cupAdmin, readCupSeed, type CreateCupRequest } from './cup.ts';
import { recordForfeit } from './forfeits.ts';
import type { Actor } from './permissions.ts';
import { ensurePlayer } from './players.ts';
import { rejectResult } from './reports.ts';
import { recordResult } from './results.ts';

// The Coupe de France on Ligo (maintainer, 1 and 2 December 2026): a single-elimination stage
// across the divisions, seeded by staff, where each winner fills the next match.

const { auditLog, match, matchSlot, slot, stage, stageEntry, team } = schema;

const STAFF: Actor = {
  guildId: TEST_GUILD,
  user: { id: '222222222222222222', displayName: 'Léa Staff' },
  memberRoleIds: [TEST_STAFF_ROLE],
};
const OWNER_ID = '994597181476569170';
const KEY = { orgSlug: 'mlb-group', compSlug: 'lfr', seasonId: 1, staffIds: [] };

/** The organisation's owner, who may run its cups, and a member who may not. */
function people(db: ReturnType<typeof leagueDatabase>) {
  const user = (discordUserId: string) => ({
    discordUserId,
    playerId: ensurePlayer(db, { orgId: 1, discordUserId, displayName: 'X' }, 1).id,
  });
  return { owner: user(OWNER_ID), stranger: user('333333333333333333') };
}

const ROUNDS = [
  { best_of: 1, starts_on: '2026-12-02', ends_on: '2026-12-06' },
  { best_of: 1, starts_on: '2026-12-07', ends_on: '2026-12-10' },
  { best_of: 5, starts_on: '2026-12-20', ends_on: '2026-12-20', fixed_time: '20:00' },
];

/** The five test teams by tag: ALP, BRV, CHA in Ligue 1; XRA, YAN in Ligue 2. */
function slotOf(db: ReturnType<typeof leagueDatabase>, tag: string): number {
  const row = db
    .select({ id: slot.id })
    .from(slot)
    .innerJoin(team, eq(slot.teamId, team.id))
    .where(eq(team.tag, tag))
    .get();
  if (!row) throw new Error(`no slot for ${tag}`);
  return row.id;
}
const teamOf = (db: ReturnType<typeof leagueDatabase>, tag: string) =>
  db.select().from(team).where(eq(team.tag, tag)).get()?.id ?? 0;

/** Seeds ALP 1, BRV 2, CHA 3, XRA 4, and YAN 5 invited by its team alone. */
function request(db: ReturnType<typeof leagueDatabase>): CreateCupRequest {
  return {
    seeds: [
      { slotId: slotOf(db, 'ALP') },
      { slotId: slotOf(db, 'BRV') },
      { slotId: slotOf(db, 'CHA') },
      { slotId: slotOf(db, 'XRA') },
      { teamId: teamOf(db, 'YAN') },
    ],
    rounds: ROUNDS,
  };
}

function created(db = leagueDatabase()) {
  const reply = createCup(db, people(db).owner, KEY, request(db), 5000);
  if (!reply.ok) throw new Error(reply.error);
  return { db, stageId: reply.stageId };
}

/** The cup's matches by bracket node, with their teams once both are known. */
function bracket(db: ReturnType<typeof leagueDatabase>, stageId: number): Record<string, string> {
  const rows = db.select().from(match).where(eq(match.stageId, stageId)).all();
  return Object.fromEntries(
    rows.map((row): [string, string] => {
      const [found] = listLeagueMatches(db, { matchId: row.id });
      return [row.bracketNode ?? '', found ? `${found.a.tag}-${found.b.tag}` : 'waiting'];
    }),
  );
}
const idOf = (db: ReturnType<typeof leagueDatabase>, stageId: number, node: string) =>
  db
    .select()
    .from(match)
    .where(eq(match.stageId, stageId))
    .all()
    .find((row) => row.bracketNode === node)?.id ?? 0;

describe('createCup', () => {
  it('creates the bracket: the last two seeds open, the others wait for their opponent', () => {
    const { db, stageId } = created();
    expect(db.select().from(stage).where(eq(stage.id, stageId)).get()).toMatchObject({
      kind: 'single_elim',
      divisionId: null,
      status: 'published',
    });
    expect(bracket(db, stageId)).toEqual({
      'r1-1': 'XRA-YAN',
      'r2-1': 'waiting',
      'r2-2': 'BRV-CHA',
      'r3-1': 'waiting',
    });
  });

  it('takes each round format and days, and sets the final at its time', () => {
    const { db, stageId } = created();
    const rows = db.select().from(match).where(eq(match.stageId, stageId)).all();
    const byNode = (node: string) => rows.find((row) => row.bracketNode === node);
    expect(byNode('r1-1')).toMatchObject({ bestOf: 1, scheduledAt: null });
    expect(byNode('r2-2')).toMatchObject({ bestOf: 1 });
    // 20 December 2026, 20:00 in Paris (UTC+1).
    expect(byNode('r3-1')).toMatchObject({ bestOf: 5, scheduledAt: Date.UTC(2026, 11, 20, 19) });
    expect(byNode('r1-1')?.windowStart).toBe(Date.UTC(2026, 11, 1, 23));
    expect(byNode('r1-1')?.windowEnd).toBe(Date.UTC(2026, 11, 6, 23));
  });

  it('enters an invited team by its team, without a place in the divisions', () => {
    const { db, stageId } = created();
    expect(
      db.select().from(stageEntry).where(eq(stageEntry.stageId, stageId)).all().at(-1),
    ).toMatchObject({ slotId: null, teamId: teamOf(db, 'YAN'), seed: 5 });
  });

  it('draws the seeds at random when asked, and says so in the audit', () => {
    const db = leagueDatabase();
    // 0 every time: the last team given comes first (see drawSeeds in core).
    const reply = createCup(
      db,
      people(db).owner,
      KEY,
      { ...request(db), draw: true },
      5000,
      () => 0,
    );
    if (!reply.ok) throw new Error(reply.error);
    // Given ALP, BRV, CHA, XRA, YAN; drawn BRV, CHA, XRA, YAN, ALP.
    expect(bracket(db, reply.stageId)).toEqual({
      'r1-1': 'YAN-ALP',
      'r2-1': 'waiting',
      'r2-2': 'CHA-XRA',
      'r3-1': 'waiting',
    });
    expect(db.select().from(auditLog).all().at(-1)?.afterJson).toMatchObject({ draw: true });
    // Sides and host still follow the ranking: YAN (drawn 4th) is 5th, ALP (drawn 5th) 1st.
    expect(
      db.select().from(stage).where(eq(stage.id, reply.stageId)).get()?.configJson.ranks,
    ).toEqual([2, 3, 4, 5, 1]);
    expect(cupSeedsOf(db, { id: idOf(db, reply.stageId, 'r1-1') })).toEqual({ a: 5, b: 1 });
  });

  it('is audited', () => {
    const { db, stageId } = created();
    expect(db.select().from(auditLog).all().at(-1)).toMatchObject({
      action: 'cup.create',
      entity: 'stage',
      entityId: String(stageId),
    });
  });

  it("is for the organisation's owner and the competition's staff only", () => {
    const db = leagueDatabase();
    expect(createCup(db, people(db).stranger, KEY, request(db), 5000)).toEqual({
      ok: false,
      error: 'not_allowed',
    });
  });

  it('refuses a second cup in the season', () => {
    const { db } = created();
    expect(createCup(db, people(db).owner, KEY, request(db), 6000)).toEqual({
      ok: false,
      error: 'cup_exists',
    });
  });

  it('refuses a team seeded twice, a slot of another season, and too few teams', () => {
    const db = leagueDatabase();
    const twice = request(db);
    twice.seeds[4] = { teamId: teamOf(db, 'ALP') };
    expect(createCup(db, people(db).owner, KEY, twice, 5000)).toEqual({
      ok: false,
      error: 'duplicate_team',
    });
    expect(
      createCup(
        db,
        people(db).owner,
        KEY,
        { seeds: [{ slotId: 99 }, { slotId: 98 }], rounds: ROUNDS.slice(0, 1) },
        5000,
      ),
    ).toEqual({ ok: false, error: 'unknown_team' });
    expect(
      createCup(
        db,
        people(db).owner,
        KEY,
        { ...request(db), seeds: request(db).seeds.slice(0, 1) },
        5000,
      ),
    ).toEqual({ ok: false, error: 'too_few_teams' });
  });

  it('wants one round setting per bracket round, each valid', () => {
    const db = leagueDatabase();
    expect(
      createCup(db, people(db).owner, KEY, { ...request(db), rounds: ROUNDS.slice(1) }, 5000),
    ).toEqual({
      ok: false,
      error: 'wrong_round_count',
    });
    expect(
      createCup(
        db,
        people(db).owner,
        KEY,
        { ...request(db), rounds: [{ best_of: 2 }, ROUNDS[1], ROUNDS[2]] },
        5000,
      ),
    ).toEqual({ ok: false, error: 'invalid_rounds' });
  });
});

describe('winners going through', () => {
  it('fills the next match with the winner of a result staff enter', () => {
    const { db, stageId } = created();
    const reply = recordResult(
      db,
      STAFF,
      { matchId: idOf(db, stageId, 'r1-1'), scoreA: 5, scoreB: 7 },
      6000,
    );
    expect(reply.ok).toBe(true);
    expect(bracket(db, stageId)).toMatchObject({ 'r2-1': 'ALP-YAN' });
    expect(
      db.select().from(auditLog).where(eq(auditLog.action, 'cup.advance')).all(),
    ).toMatchObject([{ actorKind: 'system', entityId: String(idOf(db, stageId, 'r2-1')) }]);
  });

  it('disqualifies a team that forfeits, without counting it in the league', () => {
    const { db, stageId } = created();
    const reply = recordForfeit(
      db,
      STAFF,
      {
        matchId: idOf(db, stageId, 'r1-1'),
        side: 'a',
        warningReason: () => 'warning',
        exclusionReason: () => 'excluded',
      },
      6000,
    );
    expect(reply).toMatchObject({ ok: true, teams: [{ count: 0, consequence: 'none' }] });
    expect(bracket(db, stageId)).toMatchObject({ 'r2-1': 'ALP-YAN' });
  });

  it('lets the next opponent through when neither team showed up', () => {
    const { db, stageId } = created();
    recordForfeit(
      db,
      STAFF,
      {
        matchId: idOf(db, stageId, 'r1-1'),
        side: 'both',
        warningReason: () => 'warning',
        exclusionReason: () => 'excluded',
      },
      6000,
    );
    // BRV beats CHA: ALP, through without playing, meets BRV in the final.
    recordResult(db, STAFF, { matchId: idOf(db, stageId, 'r2-2'), scoreA: 7, scoreB: 2 }, 7000);
    expect(bracket(db, stageId)).toMatchObject({ 'r2-1': 'waiting', 'r3-1': 'ALP-BRV' });
  });

  it('takes a winner back out of the next match when its result is rejected', () => {
    const { db, stageId } = created();
    const first = idOf(db, stageId, 'r1-1');
    recordResult(db, STAFF, { matchId: first, scoreA: 7, scoreB: 3 }, 6000);
    expect(bracket(db, stageId)).toMatchObject({ 'r2-1': 'ALP-XRA' });
    db.update(match).set({ status: 'confirmed' }).where(eq(match.id, first)).run();
    expect(rejectResult(db, STAFF, { matchId: first }, 7000)).toMatchObject({ ok: true });
    expect(bracket(db, stageId)).toMatchObject({ 'r2-1': 'waiting' });
    expect(
      db
        .select()
        .from(matchSlot)
        .where(eq(matchSlot.matchId, idOf(db, stageId, 'r2-1')))
        .all(),
    ).toMatchObject([
      { side: 'a', sourceKind: 'entry' },
      { side: 'b', sourceKind: 'winner_of', sourceRef: first },
    ]);
  });
});

describe('cupAdmin', () => {
  it('suggests each division by its official table, top division first', () => {
    const db = leagueDatabase();
    const view = cupAdmin(db, people(db).owner, KEY);
    if (!view.ok) throw new Error(view.error);
    // Ligue 1: ALP 6 points, CHA ahead of BRV on difference (forfeits score 0-0 here); Ligue 2.
    expect(view.suggested).toEqual(
      ['ALP', 'CHA', 'BRV', 'XRA', 'YAN'].map((tag) => `slot:${String(slotOf(db, tag))}`),
    );
    expect(view.candidates[0]).toMatchObject({
      name: 'Alpha Esport',
      place: { division: 'Ligue 1', rank: 1, excluded: false },
    });
    expect(view.cupStageId).toBeNull();
  });

  it('leaves excluded teams out of the suggestion, and names the cup once created', () => {
    const db = leagueDatabase();
    db.update(slot)
      .set({ status: 'excluded' })
      .where(eq(slot.id, slotOf(db, 'YAN')))
      .run();
    const before = cupAdmin(db, people(db).owner, KEY);
    if (!before.ok) throw new Error(before.error);
    expect(before.suggested).toHaveLength(4);
    const { stageId } = created(db);
    expect(cupAdmin(db, people(db).owner, KEY)).toMatchObject({ cupStageId: stageId });
  });

  it("is for the organisation's owner and the competition's staff only", () => {
    const db = leagueDatabase();
    expect(cupAdmin(db, people(db).stranger, KEY)).toEqual({ ok: false, error: 'not_allowed' });
  });
});

describe('readCupSeed', () => {
  it('reads a slot or an invited team, and nothing else', () => {
    expect(readCupSeed('slot:12')).toEqual({ slotId: 12 });
    expect(readCupSeed('team:40')).toEqual({ teamId: 40 });
    expect(readCupSeed('')).toBeNull();
    expect(readCupSeed('slot:1;drop')).toBeNull();
  });
});
