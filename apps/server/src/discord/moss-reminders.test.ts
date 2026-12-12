import { matchChannelKey } from '@ligo/core';
import { listLeagueMatches, schema } from '@ligo/db';
import { addRosterPlayers } from '@ligo/db/testing';
import { eq } from 'drizzle-orm';
import { describe, expect, it, vi } from 'vitest';
import { leagueDatabase, requireMoss, TEST_GUILD } from '../testing.ts';
import { tick } from './clock.ts';
import { fakeGateway } from './testing.ts';

// The MOSS reminder on the clock (M-66): posted in the match's channel, naming the players whose
// file is missing and notifying them alone; after the last, one line in the staff queue.

const HOUR = 3_600_000;
const REPORTED = 1_000 * HOUR;
const CHANNEL = '400000000000000011';
const QUEUE = '400000000000000012';

function setup() {
  const db = leagueDatabase();
  requireMoss(db);
  for (const row of db.select().from(schema.competition).all()) {
    db.update(schema.competition)
      .set({
        rulesetJson: {
          ...row.rulesetJson,
          moss: { ...row.rulesetJson.moss, players_from: 'lineup' },
        },
      })
      .where(eq(schema.competition.id, row.id))
      .run();
  }
  db.update(schema.leagueGuild).set({ alertsChannelId: QUEUE }).run();
  const row = db.select().from(schema.match).where(eq(schema.match.status, 'scheduled')).get();
  const [found] = row ? listLeagueMatches(db, { matchId: row.id }) : [];
  if (!found) throw new Error('no match');
  addRosterPlayers(db, found.seasonId, found.a.teamId, 'b');
  addRosterPlayers(db, found.seasonId, found.b.teamId, 'c');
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
  db.update(schema.match)
    .set({ status: 'reported', reportedAt: REPORTED })
    .where(eq(schema.match.id, found.id))
    .run();
  const gateway = fakeGateway();
  const logger = { error: vi.fn() };
  const at = (hours: number) =>
    tick({
      db,
      gateway,
      logger,
      locale: 'fr',
      publicUrl: new URL('https://ligoleague.eu'),
      now: () => REPORTED + hours * HOUR,
    });
  return { found, gateway, logger, at };
}

describe('MOSS reminders on the clock (M-66)', () => {
  it('names the players in the match’s channel, then tells staff after the last', async () => {
    const { found, gateway, logger, at } = setup();
    await at(0);
    const reminders = () => gateway.posted.filter((post) => post.channelId === CHANNEL);
    expect(reminders()).toHaveLength(1);
    const { message } = reminders()[0] ?? {};
    expect(message?.content).toContain('Fichiers MOSS manquants');
    expect(message?.content).toContain('(rappel 1/3)');
    expect(message?.content).toContain(`https://ligoleague.eu/matches/${String(found.id)}/replays`);
    // The ten players are named, and only they are notified: no role, nobody else.
    expect(message?.mentionUserIds).toHaveLength(10);
    for (const id of message?.mentionUserIds ?? []) expect(message?.content).toContain(`<@${id}>`);
    expect(message?.mentionRoleIds).toBeUndefined();

    await at(0);
    await at(12);
    await at(24);
    expect(reminders().map((post) => /rappel (\d)\/3/.exec(post.message.content)?.[1])).toEqual([
      '1',
      '2',
      '3',
    ]);
    await at(36);
    const staff = gateway.posted.filter((post) => post.channelId === QUEUE);
    expect(staff).toHaveLength(1);
    expect(staff[0]?.message.content).toContain('après 3 rappel(s)');
    expect(staff[0]?.message.mentionUserIds).toBeUndefined();
    expect(logger.error).not.toHaveBeenCalled();
  });
});
