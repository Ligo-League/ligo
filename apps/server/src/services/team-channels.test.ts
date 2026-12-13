import { discordSettingsSchema, teamChannelKey, type GuildSnapshot } from '@ligo/core';
import { schema, type Db } from '@ligo/db';
import { and, eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { fakeTranscriptStore } from '../assets/transcript-store.ts';
import { fakeGateway } from '../discord/testing.ts';
import { cupMatchDatabase, leagueDatabase, TEST_GUILD, TEST_STAFF_ROLE } from '../testing.ts';
import { syncLeague } from './reconciler.ts';
import { desiredTeamChannels, teamChannelsToSave } from './team-channels.ts';
import { releasedChannels, saveTranscripts } from './transcripts.ts';

// Team channels (M-69, maintainer, 12 December 2026): one per team taking part in a season left
// open, cup-only teams included, saved and deleted once its team takes part in none.
// leagueDatabase(): Ligue 1 (L1) has Alpha, Bravo and Charlie; Ligue 2 (L2) Xray and Yankee.

const NOW = 1_800_000_000_000;
const BOT = '800000000000000900';
const settings = discordSettingsSchema.parse({ manage: true });

const teamOf = (db: Db, tag: string) =>
  db.select().from(schema.team).where(eq(schema.team.tag, tag)).get()?.id ?? 0;

const plan = (db: Db, teamRoleKeys = ['team:1', 'team:2', 'team:3', 'team:4', 'team:5']) =>
  desiredTeamChannels(db, {
    competitionId: 1,
    everyoneId: TEST_GUILD,
    staffRoleId: TEST_STAFF_ROLE,
    settings,
    teamRoleKeys: new Set(teamRoleKeys),
    botUserId: BOT,
  });
const placeOf = (db: Db, tag: string) => {
  const found = plan(db).channels.find(
    (channel) => channel.key === teamChannelKey(teamOf(db, tag)),
  );
  return found && { name: found.name, category: found.parent.key };
};

/** A second season, in registration, with Ligue 1 and Ligue 2 like the first. */
function nextSeason(db: Db) {
  const first = db.select().from(schema.season).get();
  if (!first) throw new Error('set up');
  const seasonId = db
    .insert(schema.season)
    .values({
      competitionId: 1,
      name: 'Saison 4',
      startsOn: '2027-01-11',
      endsOn: '2027-03-21',
      status: 'registration',
      settingsJson: first.settingsJson,
    })
    .returning()
    .get().id;
  const divisionIds = db
    .select()
    .from(schema.division)
    .where(eq(schema.division.seasonId, first.id))
    .all()
    .map(
      (row) =>
        db
          .insert(schema.division)
          .values({
            seasonId,
            name: row.name,
            kind: row.kind,
            level: row.level,
            region: row.region,
            categoryPrefix: row.categoryPrefix,
          })
          .returning()
          .get().id,
    );
  const close = () =>
    db.update(schema.season).set({ status: 'closed' }).where(eq(schema.season.id, first.id)).run();
  return { seasonId, ligue1: divisionIds[0] ?? 0, close };
}

describe('desiredTeamChannels', () => {
  it('wants a channel per team of the season, in its division’s category', () => {
    const db = leagueDatabase();
    const { categories, channels } = plan(db);
    expect(categories.map((category) => [category.key, category.name])).toEqual([
      ['division:1:1', 'Équipes · L1'],
      ['division:2:1', 'Équipes · L2'],
    ]);
    expect(channels.map((channel) => [channel.name, channel.parent.key])).toEqual([
      ['alp', 'division:1:1'],
      ['brv', 'division:1:1'],
      ['cha', 'division:1:1'],
      ['xra', 'division:2:1'],
      ['yan', 'division:2:1'],
    ]);
    expect(channels[0]?.overwrites.map((overwrite) => overwrite.target)).toEqual([
      { role: { id: TEST_GUILD } },
      { role: { key: 'team:1' } },
      { role: { id: TEST_STAFF_ROLE } },
      { member: BOT },
    ]);
  });

  it('archives the channel of a team that left, which keeps no role to read it', () => {
    const db = leagueDatabase();
    db.update(schema.slot)
      .set({ status: 'excluded' })
      .where(eq(schema.slot.teamId, teamOf(db, 'BRV')))
      .run();
    expect(placeOf(db, 'BRV')).toEqual({ name: 'brv', category: 'archive:1' });
    const bravo = plan(db, ['team:1']).channels.find((channel) => channel.name === 'brv');
    expect(bravo?.overwrites.map((overwrite) => overwrite.target)).toEqual([
      { role: { id: TEST_GUILD } },
      { role: { id: TEST_STAFF_ROLE } },
      { member: BOT },
    ]);
  });

  it('puts a team invited to the cup without a place in the cup’s category', () => {
    const { db, id } = cupMatchDatabase();
    const yankee = teamOf(db, 'YAN');
    db.update(schema.slot).set({ status: 'withdrawn' }).where(eq(schema.slot.teamId, yankee)).run();
    const stageId = db.select().from(schema.match).where(eq(schema.match.id, id)).get()?.stageId;
    const entry = db
      .select({ id: schema.stageEntry.id })
      .from(schema.stageEntry)
      .innerJoin(schema.slot, eq(schema.stageEntry.slotId, schema.slot.id))
      .where(and(eq(schema.slot.teamId, yankee), eq(schema.stageEntry.stageId, stageId ?? 0)))
      .get();
    db.update(schema.stageEntry)
      .set({ slotId: null, teamId: yankee })
      .where(eq(schema.stageEntry.id, entry?.id ?? 0))
      .run();
    expect(placeOf(db, 'YAN')).toEqual({ name: 'yan', category: 'cup:1' });
  });

  it('keeps the channel of a team with a place in the next season, and lets the others go', () => {
    const db = leagueDatabase();
    const next = nextSeason(db);
    db.insert(schema.reservedPlace)
      .values({
        seasonId: next.seasonId,
        divisionId: next.ligue1,
        teamId: teamOf(db, 'ALP'),
        outcome: 'stays',
        createdAt: 1,
      })
      .run();
    next.close();
    expect(plan(db).channels.map((channel) => [channel.name, channel.parent.key])).toEqual([
      ['alp', 'division:1:1'],
    ]);
  });

  it('wants none when the league turns them off', () => {
    const db = leagueDatabase();
    const off = discordSettingsSchema.parse({ manage: true, team_channels: false });
    expect(
      desiredTeamChannels(db, {
        competitionId: 1,
        everyoneId: TEST_GUILD,
        staffRoleId: TEST_STAFF_ROLE,
        settings: off,
        teamRoleKeys: new Set(),
        botUserId: BOT,
      }).channels,
    ).toEqual([]);
  });
});

describe('team channels on the server', () => {
  function server() {
    const db = leagueDatabase();
    const row = db.select().from(schema.competition).get();
    if (!row) throw new Error('set up');
    db.update(schema.competition)
      .set({ rulesetJson: { ...row.rulesetJson, discord: settings } })
      .run();
    const gateway = fakeGateway();
    const snapshot: GuildSnapshot = {
      everyoneId: TEST_GUILD,
      roles: [
        { id: TEST_GUILD, name: '@everyone', color: null, mentionable: false },
        { id: TEST_STAFF_ROLE, name: 'Staff', color: null, mentionable: false },
      ],
      categories: [],
      channels: [],
      members: [],
    };
    gateway.snapshots.set(TEST_GUILD, snapshot);
    const transcripts = fakeTranscriptStore();
    const deps = { db, gateway, transcripts, now: () => NOW };
    const sync = () => syncLeague(db, gateway, 1, { dryRun: false, now: NOW, actorPlayerId: null });
    const channelOf = (tag: string) =>
      db
        .select()
        .from(schema.discordObject)
        .where(
          and(
            eq(schema.discordObject.kind, 'team_channel'),
            eq(schema.discordObject.key, teamChannelKey(teamOf(db, tag))),
          ),
        )
        .get()?.discordId;
    return { db, gateway, snapshot, transcripts, deps, sync, channelOf };
  }

  it('are made by the sync, each in its division’s category', async () => {
    const { snapshot, sync } = server();
    const reply = await sync();
    expect(reply.ok && reply.failures).toEqual([]);
    const categories = snapshot.categories.map((category) => category.name);
    for (const name of ['Équipes · L1', 'Équipes · L2']) expect(categories).toContain(name);
    const channels = snapshot.channels.map((channel) => channel.name);
    for (const name of ['alp', 'brv', 'cha', 'xra', 'yan']) expect(channels).toContain(name);
    const again = await sync();
    expect(again.ok && again.operations).toEqual([]);
  });

  it('are saved, then deleted, once the season closes, unless the team has a place in the next', async () => {
    const { db, gateway, snapshot, transcripts, deps, sync, channelOf } = server();
    await sync();
    const next = nextSeason(db);
    db.insert(schema.reservedPlace)
      .values({
        seasonId: next.seasonId,
        divisionId: next.ligue1,
        teamId: teamOf(db, 'ALP'),
        outcome: 'stays',
        createdAt: 1,
      })
      .run();
    const bravo = channelOf('BRV') ?? '';
    const alpha = channelOf('ALP') ?? '';
    for (const tag of ['BRV', 'CHA', 'XRA', 'YAN'])
      gateway.histories.set(channelOf(tag) ?? '', { name: tag, messages: [], truncated: false });
    expect(teamChannelsToSave(db, TEST_GUILD)).toEqual([]);

    next.close();
    expect(teamChannelsToSave(db, TEST_GUILD).map((channel) => channel.channelId)).not.toContain(
      alpha,
    );
    expect(await saveTranscripts(deps, TEST_GUILD)).toEqual({ saved: 4, failures: [] });
    expect(
      transcripts.files.has(`transcripts/teams/${String(teamOf(db, 'BRV'))}/${bravo}.json`),
    ).toBe(true);
    expect(releasedChannels(db, TEST_GUILD)).toContainEqual({
      kind: 'team_channel',
      key: teamChannelKey(teamOf(db, 'BRV')),
    });
    expect(await saveTranscripts(deps, TEST_GUILD)).toEqual({ saved: 0, failures: [] });

    const reply = await sync();
    expect(reply.ok && reply.failures).toEqual([]);
    expect(snapshot.channels.map((channel) => channel.id)).toContain(alpha);
    expect(snapshot.channels.map((channel) => channel.id)).not.toContain(bravo);
    expect(channelOf('BRV')).toBeUndefined();
  });

  it('a channel Discord refuses to read stays, and is tried again', async () => {
    const { db, gateway, deps, sync, channelOf } = server();
    await sync();
    nextSeason(db).close();
    gateway.failing = true;
    const reply = await saveTranscripts(deps, TEST_GUILD);
    expect(reply.saved).toBe(0);
    expect(reply.failures.map((failure) => ('teamId' in failure ? failure.teamId : 0))).toContain(
      teamOf(db, 'ALP'),
    );
    gateway.failing = false;
    expect(releasedChannels(db, TEST_GUILD)).toEqual([]);
    expect(channelOf('ALP')).toBeDefined();
  });
});
