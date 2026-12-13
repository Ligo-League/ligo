import {
  discordSettingsSchema,
  matchChannelKey,
  OPEN_PERMISSIONS,
  type GuildSnapshot,
} from '@ligo/core';
import { schema } from '@ligo/db';
import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { FAKE_BOT_ID, fakeGateway } from '../discord/testing.ts';
import { leagueDatabase, TEST_GUILD, TEST_STAFF_ROLE } from '../testing.ts';
import { desiredMatchChannels } from './match-channels.ts';
import type { Actor } from './permissions.ts';
import { leagueTarget, syncLeague } from './reconciler.ts';
import { createCup } from './cup.ts';
import { ensurePlayer } from './players.ts';
import { voidMatch } from './reports.ts';
import { recordResult } from './results.ts';
import { openLeagueWeek } from './week-open.ts';

// Match channels from the database (phase 4; design doc section 6): in leagueDatabase(), match 3
// (Bravo v Charlie, Ligue 1 week 3, from Monday 2 November 2026) is still to play; matches 1, 2
// and 4 counted long ago and get no channel.

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
/** Monday 2 November 2026, 00:00 in Paris. */
const WEEK_3 = Date.UTC(2026, 10, 1, 23);
const STAFF: Actor = {
  guildId: TEST_GUILD,
  user: { id: '222222222222222222', displayName: 'Léa Staff' },
  memberRoleIds: [TEST_STAFF_ROLE],
};
// Team channels (M-69) have their own tests: here a sync makes the match channels alone.
const settings = discordSettingsSchema.parse({ manage: true, team_channels: false });

function setUp() {
  const db = leagueDatabase();
  const plan = (
    now: number,
    teamRoleKeys = ['team:2', 'team:3'],
    extraRoleIds: readonly string[] = [],
  ) =>
    desiredMatchChannels(db, {
      competitionId: 1,
      guildId: TEST_GUILD,
      staffRoleId: TEST_STAFF_ROLE,
      settings,
      teamRoleKeys: new Set(teamRoleKeys),
      botUserId: FAKE_BOT_ID,
      extraRoleIds,
      now,
    });
  return { db, plan };
}

describe('desiredMatchChannels', () => {
  it('opens match 3’s channel two days before its week, in its week’s category', () => {
    const { plan } = setUp();
    expect(plan(WEEK_3 - 2 * DAY - 1)).toEqual({ categories: [], channels: [] });
    const open = plan(WEEK_3 - 2 * DAY);
    expect(open.categories.map((category) => category.name)).toEqual(['L1 · Semaine 3']);
    expect(open.channels).toMatchObject([
      { key: matchChannelKey(3), name: 'w3-brv-cha', parent: { kind: 'week_category' } },
    ]);
    expect(open.channels[0]?.overwrites.map((overwrite) => overwrite.target)).toEqual([
      { role: { id: TEST_GUILD } },
      { role: { key: 'team:2' } },
      { role: { key: 'team:3' } },
      { role: { id: TEST_STAFF_ROLE } },
      { member: FAKE_BOT_ID },
    ]);
  });

  it('gives no overwrite to a team without a role, and lets the division’s staff in', () => {
    const { db, plan } = setUp();
    db.update(schema.division)
      .set({ staffRoleId: '800000000000000020' })
      .where(eq(schema.division.name, 'Ligue 1'))
      .run();
    const targets = plan(WEEK_3, ['team:2']).channels[0]?.overwrites.map(
      (overwrite) => overwrite.target,
    );
    expect(targets).toContainEqual({ role: { id: '800000000000000020' } });
    expect(targets).not.toContainEqual({ role: { key: 'team:3' } });
  });

  // M-60: the roles the league adds to every match channel, such as its commentators.
  it('lets in the roles added to every match channel, except one that is a team’s role', () => {
    const { db, plan } = setUp();
    const CASTERS = '800000000000000030';
    const LINKED = '800000000000000031';
    db.insert(schema.discordObject)
      .values({
        guildId: TEST_GUILD,
        kind: 'team_role',
        key: 'team:4',
        discordId: LINKED,
        createdByLigo: false,
        createdAt: 1,
      })
      .run();
    const targets = plan(WEEK_3, undefined, [CASTERS, LINKED]).channels[0]?.overwrites.map(
      (overwrite) => overwrite.target,
    );
    expect(targets).toContainEqual({ role: { id: CASTERS } });
    expect(targets).not.toContainEqual({ role: { id: LINKED } });
  });

  it('takes the roles from the league’s server, for the reconciler', () => {
    const { db } = setUp();
    const CASTERS = '800000000000000030';
    db.update(schema.leagueGuild)
      .set({ matchChannelRoleIdsJson: [CASTERS] })
      .run();
    const target = leagueTarget(db, 1, WEEK_3, FAKE_BOT_ID, true);
    expect(target.ok && target.desired.channels[0]?.overwrites).toContainEqual({
      target: { role: { id: CASTERS } },
      allow: OPEN_PERMISSIONS,
      deny: [],
    });
  });

  it('opens a week staff opened early, at once', () => {
    const { db, plan } = setUp();
    const early = WEEK_3 - 20 * DAY;
    expect(plan(early).channels).toEqual([]);
    expect(openLeagueWeek(db, STAFF, 3, early)).toMatchObject({ ok: true, alreadyOpen: false });
    expect(plan(early).channels).toHaveLength(1);
  });

  it('archives the channel 48 hours after the match is annulled', () => {
    const { db, plan } = setUp();
    db.insert(schema.discordObject)
      .values({
        guildId: TEST_GUILD,
        kind: 'match_channel',
        key: matchChannelKey(3),
        discordId: '800000000000000700',
        createdByLigo: true,
        createdAt: 1,
      })
      .run();
    const annulled = WEEK_3 + 3 * DAY;
    expect(voidMatch(db, STAFF, { matchId: 3, reason: 'Erreur' }, annulled)).toMatchObject({
      ok: true,
    });
    expect(plan(annulled + 47 * HOUR).channels[0]?.parent.kind).toBe('week_category');
    expect(plan(annulled + 48 * HOUR).channels[0]?.parent.kind).toBe('archive_category');
  });
});

// A cup of the five test teams (maintainer, 2 December 2026): XRA v YAN in the preliminary
// round, BRV v CHA in the semi-finals, ALP waiting for the preliminary's winner.
describe('desiredMatchChannels for the cup', () => {
  const OWNER_ID = '994597181476569170';
  const LONG_BEFORE = WEEK_3 - 30 * DAY;

  function withCup() {
    const { db, plan } = setUp();
    const owner = {
      discordUserId: OWNER_ID,
      playerId: ensurePlayer(db, { orgId: 1, discordUserId: OWNER_ID, displayName: 'X' }, 1).id,
    };
    const seeds = ['ALP', 'BRV', 'CHA', 'XRA', 'YAN'].map((tag) => {
      const row = db
        .select({ id: schema.slot.id })
        .from(schema.slot)
        .innerJoin(schema.team, eq(schema.slot.teamId, schema.team.id))
        .where(eq(schema.team.tag, tag))
        .get();
      if (!row) throw new Error(`no slot for ${tag}`);
      return { slotId: row.id };
    });
    const reply = createCup(
      db,
      owner,
      { orgSlug: 'mlb-group', compSlug: 'lfr', seasonId: 1, staffIds: [] },
      {
        seeds,
        rounds: [
          { best_of: 1, starts_on: '2026-12-02', ends_on: '2026-12-06' },
          { best_of: 3, starts_on: '2026-12-07', ends_on: '2026-12-10' },
          { best_of: 5, starts_on: '2026-12-20', ends_on: '2026-12-20', fixed_time: '20:00' },
        ],
      },
      5000,
    );
    if (!reply.ok) throw new Error(reply.error);
    const idOf = (node: string) =>
      db
        .select({ id: schema.match.id })
        .from(schema.match)
        .where(eq(schema.match.bracketNode, node))
        .get()?.id ?? 0;
    return { db, plan, idOf, stageId: reply.stageId };
  }

  it('opens a channel for every match whose two teams are known, long before its round', () => {
    const { plan, idOf, stageId } = withCup();
    const open = plan(LONG_BEFORE);
    expect(open.categories).toEqual([
      {
        kind: 'week_category',
        key: `cup:${String(stageId)}:round:1:1`,
        name: 'Coupe · Préliminaire',
      },
      {
        kind: 'week_category',
        key: `cup:${String(stageId)}:round:2:1`,
        name: 'Coupe · Demies',
      },
    ]);
    expect(open.channels).toMatchObject([
      { key: matchChannelKey(idOf('r1-1')), name: 'préliminaire-xra-yan' },
      { key: matchChannelKey(idOf('r2-2')), name: 'demies-brv-cha' },
    ]);
    // Only the league's staff: a cup has no division.
    expect(open.channels[0]?.overwrites.map((overwrite) => overwrite.target)).toEqual([
      { role: { id: TEST_GUILD } },
      { role: { id: TEST_STAFF_ROLE } },
      { member: FAKE_BOT_ID },
    ]);
  });

  it('opens the next match’s channel once a winner fills it', () => {
    const { db, plan, idOf } = withCup();
    const decided = LONG_BEFORE - DAY;
    recordResult(db, STAFF, { matchId: idOf('r1-1'), scoreA: 7, scoreB: 3 }, decided);
    expect(plan(LONG_BEFORE).channels.map((channel) => channel.name)).toEqual([
      'préliminaire-xra-yan',
      'demies-alp-xra',
      'demies-brv-cha',
    ]);
  });

  it('names the rounds in the organisation’s language', () => {
    const { db, plan } = withCup();
    db.update(schema.org).set({ locale: 'en' }).run();
    expect(plan(LONG_BEFORE).channels.map((channel) => channel.name)).toEqual([
      'preliminary-xra-yan',
      'semis-brv-cha',
    ]);
  });
});

describe('syncLeague with match channels', () => {
  it('creates the category and the channel, letting the bot in', async () => {
    const { db } = setUp();
    const row = db.select().from(schema.competition).get();
    if (!row) throw new Error('set up');
    db.update(schema.competition)
      .set({ rulesetJson: { ...row.rulesetJson, discord: settings } })
      .run();
    const gateway = fakeGateway();
    const server: GuildSnapshot = {
      everyoneId: TEST_GUILD,
      roles: [{ id: TEST_GUILD, name: '@everyone', color: null, mentionable: false }],
      categories: [],
      channels: [],
      members: [],
    };
    gateway.snapshots.set(TEST_GUILD, server);
    const reply = await syncLeague(db, gateway, 1, {
      dryRun: false,
      now: WEEK_3,
      actorPlayerId: null,
    });
    expect(reply).toMatchObject({ ok: true, failures: [] });
    expect(server.categories.map((category) => category.name)).toEqual(['L1 · Semaine 3']);
    expect(server.channels.map((channel) => channel.name)).toEqual(['w3-brv-cha']);
    expect(server.channels[0]?.overwrites.map((overwrite) => overwrite.id)).toContain(FAKE_BOT_ID);
  });
});
