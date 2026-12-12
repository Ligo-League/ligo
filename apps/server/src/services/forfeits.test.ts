import { schema } from '@ligo/db';
import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import {
  disputedReport,
  leagueDatabase,
  OPEN_REPORT_POSTS,
  TEST_GUILD,
  TEST_STAFF_ROLE,
} from '../testing.ts';
import { setAutoExclusion } from './exclusions.ts';
import { matchForfeitCounts, recordForfeit } from './forfeits.ts';
import type { Actor } from './permissions.ts';
import { voidMatch } from './reports.ts';
import { getStandings } from './standings.ts';

const { auditLog, game, leagueGuild, match, sanction, season } = schema;

const QUEUE = '800000000000000001';
const STAFF: Actor = {
  guildId: TEST_GUILD,
  user: { id: '222222222222222222', displayName: 'Léa Staff' },
  memberRoleIds: [TEST_STAFF_ROLE],
};
const MEMBER: Actor = { ...STAFF, memberRoleIds: [] };
const warningReason = (count: number) => `warning after ${count} forfeits`;
const exclusionReason = (count: number) => `excluded after ${count} forfeits`;
// In leagueDatabase(): match 1 is Alpha 7-4 Bravo (validated); match 2 is Charlie v Alpha, which
// Charlie (side A) forfeited; match 3 is Bravo v Charlie, to play.
const forfeit = (
  db: ReturnType<typeof leagueDatabase>,
  matchId: number,
  side: 'a' | 'b' | 'both',
  actor: Actor = STAFF,
  now = 9000,
) => recordForfeit(db, actor, { matchId, side, warningReason, exclusionReason }, now);
const table = (db: ReturnType<typeof leagueDatabase>) => {
  const standings = getStandings(db, { guildId: TEST_GUILD, division: 'L1' });
  if (!standings.ok) throw new Error(standings.error);
  return Object.fromEntries(
    (standings.tables[0]?.rows ?? []).map((row) => [row.team.tag, [row.played, row.points]]),
  );
};

describe('recordForfeit', () => {
  it('records the forfeit and gives the opponent the win at once', () => {
    const db = leagueDatabase();
    expect(table(db)).toEqual({ ALP: [2, 6], CHA: [1, 0], BRV: [1, 0] });

    const reply = forfeit(db, 3, 'a');

    expect(reply).toMatchObject({
      ok: true,
      side: 'a',
      teams: [{ side: 'a', count: 1, consequence: 'none' }],
    });
    expect(db.select().from(match).all()[2]).toMatchObject({
      status: 'forfeit',
      validatedAt: 9000,
    });
    expect(db.select().from(game).all().at(-1)).toMatchObject({
      matchId: 3,
      scoreA: 0,
      scoreB: 0,
      forfeitSide: 'a',
      status: 'final',
    });
    expect(table(db)).toEqual({ ALP: [2, 6], CHA: [2, 3], BRV: [2, 0] });
  });

  it('adds a warning sanction when the team reaches the warning threshold', () => {
    const db = leagueDatabase();
    // Charlie already forfeited match 2: this is its second forfeit.
    const reply = forfeit(db, 3, 'b');

    expect(reply).toMatchObject({ ok: true, teams: [{ count: 2, consequence: 'warning' }] });
    const staffPlayer = db.select().from(schema.player).get();
    expect(db.select().from(sanction).all()).toMatchObject([
      {
        seasonId: 1,
        targetKind: 'slot',
        targetId: 3,
        kind: 'warning',
        pointsDelta: null,
        matchId: 3,
        startsAt: 9000,
        reason: 'warning after 2 forfeits',
        decidedBy: staffPlayer?.id,
      },
    ]);
  });

  const exclusionAtTwo = (db: ReturnType<typeof leagueDatabase>) => {
    db.update(leagueGuild).set({ alertsChannelId: QUEUE }).run();
    db.update(season)
      .set({
        settingsJson: {
          points: {
            outcomes: { win: 3, loss: 0 },
            forfeit: { winner: 3, loser: 0, counts_as_played: true },
          },
          tiebreak: { criteria: ['points', 'diff'], unresolved_tie: 'shared' },
          forfeit_score: { winner: [0, 0], loser: [0, 0] },
          exclusion_forfeit_score: null,
          map_pool: [],
          forfeits: { warning_at: null, exclusion_at: 2 },
          moss_files: 'players',
          late_entry: {
            max_per_week: 2,
            opponent_extra_per_week: 1,
            max_added_weeks: 1,
            latest_start_week: null,
          },
          barrages: 'played',
        },
      })
      .run();
  };
  const charlieSlot = (db: ReturnType<typeof leagueDatabase>) =>
    db.select().from(schema.slot).where(eq(schema.slot.teamId, 3)).get();

  it('excludes the team at the exclusion threshold, in the same transaction (O-05)', () => {
    const db = leagueDatabase();
    exclusionAtTwo(db);
    // Charlie's second forfeit. It played 0 of its 2 matches: every one becomes a forfeit win.
    expect(forfeit(db, 3, 'b')).toMatchObject({
      ok: true,
      queueChannelId: QUEUE,
      teams: [
        {
          count: 2,
          consequence: 'exclusion',
          excluded: { teamId: 3, summary: { played: 0, total: 2, resultsStand: false } },
          autoExclusionOffReason: null,
        },
      ],
    });
    expect(charlieSlot(db)).toMatchObject({ status: 'excluded', excludedAt: 9000 });
    expect(db.select().from(sanction).all()).toMatchObject([
      { kind: 'exclusion', reason: 'excluded after 2 forfeits', matchId: 3, endsAt: null },
    ]);
  });

  it('leaves a team alone when staff switched its automatic exclusion off, and says why', () => {
    const db = leagueDatabase();
    exclusionAtTwo(db);
    setAutoExclusion(db, STAFF, { teamId: 3, enabled: false, reason: 'Accord du staff' }, 100);
    expect(forfeit(db, 3, 'b')).toMatchObject({
      teams: [
        { consequence: 'exclusion', excluded: null, autoExclusionOffReason: 'Accord du staff' },
      ],
    });
    expect(charlieSlot(db)?.status).toBe('active');
    expect(db.select().from(sanction).all()).toEqual([]);
  });

  it('records a forfeit that does not count: no warning, no exclusion, still a loss', () => {
    const db = leagueDatabase();
    exclusionAtTwo(db);
    // Both teams of match 3 did not play it before the season ended: Charlie's would be its
    // second forfeit, enough to exclude it.
    const reply = recordForfeit(
      db,
      STAFF,
      {
        matchId: 3,
        side: 'both',
        warningReason,
        exclusionReason,
        uncountedReason: '  Match non joué en fin de saison  ',
      },
      9000,
    );
    expect(reply).toMatchObject({
      ok: true,
      teams: [
        { side: 'a', count: 0, consequence: 'none', excluded: null },
        { side: 'b', count: 1, consequence: 'none', excluded: null },
      ],
    });
    expect(charlieSlot(db)?.status).toBe('active');
    expect(db.select().from(sanction).all()).toEqual([]);
    expect(db.select().from(game).all().at(-1)).toMatchObject({
      forfeitSide: 'both',
      forfeitCounts: false,
    });
    // Still a forfeit loss for both in the table.
    expect(table(db)).toEqual({ ALP: [2, 6], CHA: [2, 0], BRV: [2, 0] });
    expect(db.select().from(auditLog).all().at(-1)?.afterJson).toMatchObject({
      uncounted: true,
      reason: 'Match non joué en fin de saison',
    });
    // A later ordinary forfeit counts as Charlie's second, not its third.
    expect(matchForfeitCounts(db, 3)).toMatchObject({ a: 0, b: 1 });
  });

  it('turns a validated result into a forfeit, and counts again after an annulment', () => {
    const db = leagueDatabase();
    // Alpha beat Bravo 7-4 in match 1; staff rule that Alpha forfeits it.
    expect(forfeit(db, 1, 'a')).toMatchObject({ ok: true, teams: [{ count: 1 }] });
    expect(db.select().from(game).all()[0]).toMatchObject({
      scoreA: 0,
      scoreB: 0,
      forfeitSide: 'a',
    });
    expect(table(db)).toEqual({ BRV: [1, 3], ALP: [2, 3], CHA: [1, 0] });

    // Annulling Charlie's earlier forfeit takes it out of the count.
    voidMatch(db, STAFF, { matchId: 2, reason: 'erreur' }, 9100);
    expect(forfeit(db, 3, 'b')).toMatchObject({
      ok: true,
      teams: [{ count: 1, consequence: 'none' }],
    });
  });

  // O-28: neither team showed up. Each loses by forfeit, and each forfeit counts for its team.
  it('records a forfeit by both teams: a loss and a forfeit for each, a win for nobody', () => {
    const db = leagueDatabase();
    const reply = forfeit(db, 3, 'both');
    expect(reply).toMatchObject({
      ok: true,
      side: 'both',
      teams: [
        { side: 'a', count: 1, consequence: 'none' },
        // Charlie's second forfeit: the warning, as for any other forfeit.
        { side: 'b', count: 2, consequence: 'warning' },
      ],
    });
    expect(db.select().from(game).all().at(-1)).toMatchObject({ matchId: 3, forfeitSide: 'both' });
    expect(table(db)).toEqual({ ALP: [2, 6], CHA: [2, 0], BRV: [2, 0] });
    expect(db.select().from(sanction).all()).toMatchObject([{ kind: 'warning', targetId: 3 }]);
    expect(db.select().from(auditLog).all().at(-1)?.afterJson).toEqual({
      status: 'forfeit',
      side: 'both',
      teams: [
        { teamId: 2, forfeits: 1, consequence: 'none' },
        { teamId: 3, forfeits: 2, consequence: 'warning' },
      ],
    });
  });

  it('audits the forfeit with the count and what it called for', () => {
    const db = leagueDatabase();
    forfeit(db, 3, 'b');
    expect(db.select().from(auditLog).all().at(-1)).toMatchObject({
      actorKind: 'user',
      action: 'match.forfeit',
      entity: 'match',
      entityId: '3',
      beforeJson: { status: 'scheduled' },
      afterJson: {
        status: 'forfeit',
        side: 'b',
        teams: [{ teamId: 3, forfeits: 2, consequence: 'warning' }],
      },
      at: 9000,
    });
  });

  it.each([
    ['a member who is not staff', MEMBER, 3, 'not_staff'],
    ['a server that is not linked', { ...STAFF, guildId: null }, 3, 'not_linked'],
    ['an unknown match', STAFF, 99, 'match_not_found'],
    ['a match that is already a forfeit', STAFF, 2, 'wrong_status'],
  ] as const)('refuses %s and changes nothing', (_name, actor, matchId, error) => {
    const db = leagueDatabase();
    const before = db.$client.serialize().toString('base64');
    expect(forfeit(db, matchId, 'a', actor)).toEqual({ ok: false, error });
    expect(db.$client.serialize().toString('base64')).toBe(before);
  });

  it('refuses an annulled match and a series', () => {
    const db = leagueDatabase();
    voidMatch(db, STAFF, { matchId: 3, reason: 'x' }, 9000);
    expect(forfeit(db, 3, 'a')).toEqual({ ok: false, error: 'wrong_status' });
    db.update(match).set({ bestOf: 3 }).where(eq(match.id, 1)).run();
    expect(forfeit(db, 1, 'a')).toEqual({ ok: false, error: 'unsupported_series' });
  });

  it('rolls everything back when the audit entry cannot be written', () => {
    const db = leagueDatabase();
    db.$client.exec(
      "CREATE TRIGGER audit_fails BEFORE INSERT ON audit_log BEGIN SELECT RAISE(ABORT, 'audit down'); END",
    );
    expect(() => forfeit(db, 3, 'b')).toThrow(/audit down/);
    expect(db.select().from(match).all()[2]?.status).toBe('scheduled');
    expect(db.select().from(sanction).all()).toEqual([]);
  });
});

describe('recordForfeit over a report still open', () => {
  it('names the report’s posts and the disputes it settles, for Discord to close them', () => {
    const db = leagueDatabase();
    disputedReport(db);
    expect(forfeit(db, 3, 'b')).toMatchObject({
      ok: true,
      posts: [OPEN_REPORT_POSTS.queue],
      post: OPEN_REPORT_POSTS.report,
      disputes: [{ reason: 'wrong_score', posts: [OPEN_REPORT_POSTS.dispute] }],
    });
    expect(db.select().from(schema.dispute).get()?.resolution).toBe('forfeit');
  });
});

describe('matchForfeitCounts', () => {
  it("counts each team's forfeits in the match's stage, and the season's thresholds", () => {
    const db = leagueDatabase();
    // Charlie (side B of match 3) forfeited match 2; Bravo has none.
    expect(matchForfeitCounts(db, 3)).toEqual({
      a: 0,
      b: 1,
      thresholds: { warning_at: 2, exclusion_at: 3 },
    });
    forfeit(db, 3, 'both');
    expect(matchForfeitCounts(db, 3)).toMatchObject({ a: 1, b: 2 });
  });

  it('is null for a match that does not exist', () => {
    expect(matchForfeitCounts(leagueDatabase(), 999)).toBeNull();
  });
});
