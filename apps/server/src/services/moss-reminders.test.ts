import { matchChannelKey } from '@ligo/core';
import { listLeagueMatches, schema, type Db } from '@ligo/db';
import { addRosterPlayers } from '@ligo/db/testing';
import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { leagueDatabase, requireMoss, TEST_GUILD } from '../testing.ts';
import { runMossReminderTick } from './moss-reminders.ts';

// The bot's reminders of missing MOSS files (M-66, maintainer, 12 December 2026): in the match's
// channel right after the report, then every 12 hours, 3 at most; then one line for staff.

const HOUR = 3_600_000;
const REPORTED = 1_000 * HOUR;
const CHANNEL = '900000000000000001';
const QUEUE = '900000000000000002';

type Moss = Record<string, unknown>;

function league(moss: Moss = {}) {
  const db = leagueDatabase();
  requireMoss(db);
  for (const row of db.select().from(schema.competition).all()) {
    db.update(schema.competition)
      .set({
        rulesetJson: {
          ...row.rulesetJson,
          moss: { ...row.rulesetJson.moss, players_from: 'lineup', ...moss },
        },
      })
      .where(eq(schema.competition.id, row.id))
      .run();
  }
  db.update(schema.leagueGuild).set({ alertsChannelId: QUEUE }).run();
  const row = db.select().from(schema.match).where(eq(schema.match.status, 'scheduled')).get();
  const [found] = row ? listLeagueMatches(db, { matchId: row.id }) : [];
  if (!found) throw new Error('no match');
  for (const [side, prefix] of [
    ['a', 'b'],
    ['b', 'c'],
  ] as const) {
    addRosterPlayers(db, found.seasonId, found[side].teamId, prefix);
  }
  // Every player on Ligo has a Discord account: their ID is their name's digits.
  for (const player of db.select().from(schema.player).all()) {
    db.update(schema.player)
      .set({ discordUserId: `70000000000000${String(player.id).padStart(4, '0')}` })
      .where(eq(schema.player.id, player.id))
      .run();
  }
  db.insert(schema.discordObject)
    .values({
      guildId: TEST_GUILD,
      kind: 'match_channel',
      key: matchChannelKey(found.id),
      discordId: CHANNEL,
      createdByLigo: true,
      createdAt: 1,
    })
    .run();
  const report = (reportedAt: number | null = REPORTED) =>
    db
      .update(schema.match)
      .set({ status: 'reported', reportedAt })
      .where(eq(schema.match.id, found.id))
      .run();
  return { db, found, report };
}

const tick = (db: Db, hoursAfterReport: number) =>
  runMossReminderTick(db, REPORTED + hoursAfterReport * HOUR);

describe('runMossReminderTick', () => {
  it('reminds right after the report, then every 12 hours, 3 times, then tells staff once', () => {
    const { db, found, report } = league();
    expect(tick(db, 0).reminders).toEqual([]);
    report();
    const [first] = tick(db, 0).reminders;
    expect(first).toMatchObject({ channelId: CHANNEL, number: 1, max: 3, sides: [], unknown: 0 });
    // The ten starters of both sides, by their Discord accounts.
    expect(first?.players).toHaveLength(10);
    expect(tick(db, 0)).toEqual({ reminders: [], staffAlerts: [] });
    expect(tick(db, 11).reminders).toEqual([]);
    expect(tick(db, 12).reminders.map((post) => post.number)).toEqual([2]);
    expect(tick(db, 24).reminders.map((post) => post.number)).toEqual([3]);
    expect(tick(db, 35)).toEqual({ reminders: [], staffAlerts: [] });
    expect(tick(db, 36).staffAlerts).toMatchObject([
      { match: { id: found.id }, queueChannelId: QUEUE, reminders: 3 },
    ]);
    expect(tick(db, 100)).toEqual({ reminders: [], staffAlerts: [] });
  });

  it('follows the league’s timing, and tells staff even when it sends no reminder', () => {
    const late = league({ remind_after_hours: 6, remind_every_hours: 24, reminders_max: 2 });
    late.report();
    expect(tick(late.db, 5).reminders).toEqual([]);
    expect(tick(late.db, 6).reminders).toHaveLength(1);
    expect(tick(late.db, 29).reminders).toEqual([]);
    expect(tick(late.db, 30).reminders).toHaveLength(1);
    const off = league({ reminders_max: 0 });
    off.report();
    expect(tick(off.db, 0)).toEqual({ reminders: [], staffAlerts: [] });
    expect(tick(off.db, 12).staffAlerts).toHaveLength(1);
  });

  it('stops once the files are not required, or the result is validated', () => {
    const { db, found, report } = league();
    report();
    requireMoss(db, false);
    expect(tick(db, 0).reminders).toEqual([]);
    requireMoss(db);
    db.update(schema.match).set({ status: 'validated' }).where(eq(schema.match.id, found.id)).run();
    expect(tick(db, 0).reminders).toEqual([]);
  });

  it('leaves results reported before report times were kept, unless the league asks', () => {
    const quiet = league();
    quiet.report(null);
    expect(tick(quiet.db, 0).reminders).toEqual([]);
    const asked = league({ remind_older_results: true });
    asked.report(null);
    expect(tick(asked.db, 0).reminders).toHaveLength(1);
  });

  it('counts the reminder of a match without a channel, so that staff hear on time', () => {
    const { db, report } = league();
    db.delete(schema.discordObject).run();
    report();
    expect(tick(db, 0).reminders).toMatchObject([{ channelId: null, number: 1 }]);
  });

  it('names a side’s captain and officials when its replays are missing (M-66)', () => {
    const { db, found, report } = league({ players_from: 'replays' });
    const owner = db
      .insert(schema.player)
      .values({ orgId: 1, slug: 'owner', displayName: 'Owner', createdAt: 0 })
      .returning()
      .get();
    db.update(schema.player)
      .set({ discordUserId: '711111111111111111' })
      .where(eq(schema.player.id, owner.id))
      .run();
    const clubId = db
      .select({ clubId: schema.team.clubId })
      .from(schema.team)
      .where(eq(schema.team.id, found.a.teamId))
      .get()?.clubId;
    db.insert(schema.clubStaff)
      .values({ clubId: clubId ?? 0, playerId: owner.id, role: 'owner', since: 0 })
      .run();
    report();
    const [post] = tick(db, 0).reminders;
    expect(post?.players).toEqual([]);
    expect(post?.sides).toMatchObject([
      { side: 'a', team: found.a.name, reason: 'replays' },
      { side: 'b', team: found.b.name, reason: 'replays' },
    ]);
    expect(post?.sides[0]?.people).toContain('711111111111111111');

    const off = league({ players_from: 'replays', remind_missing_replays: false });
    off.report();
    expect(tick(off.db, 0).reminders).toMatchObject([{ sides: [] }]);
  });
});
