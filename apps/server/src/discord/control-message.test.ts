import { matchChannelKey } from '@ligo/core';
import { schema } from '@ligo/db';
import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { controlMessageData } from '../services/control-messages.ts';
import { createCup } from '../services/cup.ts';
import { ensurePlayer } from '../services/players.ts';
import { leagueDatabase, TEST_GUILD } from '../testing.ts';
import { controlMessage, postControlMessages } from './control-message.ts';
import { fakeGateway } from './testing.ts';

// A match channel's control message (design doc section 6): in leagueDatabase(), match 3 is
// Bravo v Charlie, Ligue 1 week 3. Charlie is ahead of Bravo, so Charlie would host and Bravo
// choose the sides.

const SITE = new URL('https://ligoleague.eu');
const CHANNEL = '800000000000000700';
const ROLE_BRAVO = '800000000000000702';

function setUp() {
  const db = leagueDatabase();
  const store = (kind: 'match_channel' | 'team_role', key: string, discordId: string) =>
    db
      .insert(schema.discordObject)
      .values({ guildId: TEST_GUILD, kind, key, discordId, createdByLigo: true, createdAt: 1 })
      .run();
  store('match_channel', matchChannelKey(3), CHANNEL);
  store('team_role', 'team:2', ROLE_BRAVO);
  const gateway = fakeGateway();
  const warnings: string[] = [];
  const deps = {
    db,
    gateway,
    locale: 'fr' as const,
    publicUrl: SITE,
    logger: { warn: (_details: object, message: string) => warnings.push(message) },
  };
  const stored = () => db.select().from(schema.match).where(eq(schema.match.id, 3)).get();
  return { db, gateway, deps, warnings, store, stored };
}

describe('controlMessage', () => {
  it('says the fixture, the week, who would host, what to do, with links to the match’s pages', () => {
    const { db } = setUp();
    const data = controlMessageData(db, TEST_GUILD, 3);
    if (!data) throw new Error('set up');
    const message = controlMessage('fr', data, SITE);
    expect(message.content).toContain(`<@&${ROLE_BRAVO}>`);
    expect(message.content).toContain('**Ligue 1, semaine 3 : Bravo – Charlie**');
    expect(message.content).toContain('Semaine de jeu : du <t:');
    expect(message.content).toContain('hôte Charlie, choix des côtés Bravo');
    expect(message.content).toContain('1. Convenir d’un horaire');
    expect(message.mentionRoleIds).toEqual([ROLE_BRAVO]);
    expect(message.links).toEqual([
      { label: 'Horaire', url: 'https://ligoleague.eu/matches/3#time' },
      { label: 'Veto', url: 'https://ligoleague.eu/matches/3/veto' },
      { label: 'Résultat', url: 'https://ligoleague.eu/matches/3#result' },
      { label: 'Statistiques', url: 'https://ligoleague.eu/matches/3/stats' },
    ]);
  });
});

// A cup of the five test teams (maintainer, 2 December 2026): BRV (seed 2) v CHA (seed 3) in
// the semi-finals, a BO3 from 7 to 10 December with 3 days to agree a time; the final, a BO5 on
// Sunday 20 December at 20:00 in Paris.
describe('controlMessage for a cup match', () => {
  const OWNER_ID = '994597181476569170';

  function cupMatchId(db: ReturnType<typeof leagueDatabase>, node: string) {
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
    const row = db
      .select({ id: schema.match.id })
      .from(schema.match)
      .where(eq(schema.match.bracketNode, node))
      .get();
    if (!row) throw new Error(`no match ${node}`);
    return row.id;
  }

  it('says the round’s days and format, the deadline to agree a time, and the seeds’ sides', () => {
    const { db } = setUp();
    const data = controlMessageData(db, TEST_GUILD, cupMatchId(db, 'r2-2'));
    if (!data) throw new Error('set up');
    const message = controlMessage('fr', data, SITE);
    expect(message.content).toContain('**Coupe (BO3) : Bravo – Charlie**');
    // Monday 7 to Thursday 10 December; agreed by Wednesday 9 December (3 days).
    const day = (date: string) => `<t:${String(Math.floor(Date.parse(date) / 1000))}:D>`;
    expect(message.content).toContain(
      `Tour de coupe : du ${day('2026-12-06T23:00:00Z')} au ${day('2026-12-10T22:59:59.999Z')}`,
    );
    expect(message.content).toContain(`jusqu’au ${day('2026-12-09T22:59:59.999Z')}`);
    expect(message.content).toContain('têtes de série : hôte Bravo, choix des côtés Charlie');
    expect(message.content).not.toContain('semaine');
    expect(message.content).not.toContain('prolongation court');
  });
});

describe('postControlMessages', () => {
  it('posts and pins it once, and again in a channel made anew', async () => {
    const { db, gateway, deps, stored } = setUp();
    expect(await postControlMessages(deps, TEST_GUILD)).toBe(1);
    const [post] = gateway.posted;
    expect(post?.channelId).toBe(CHANNEL);
    expect(gateway.pinned).toEqual([`${CHANNEL}:${post?.messageId ?? ''}`]);
    expect(stored()).toMatchObject({ channelId: CHANNEL, controlMessageId: post?.messageId });
    expect(await postControlMessages(deps, TEST_GUILD)).toBe(0);
    db.update(schema.discordObject)
      .set({ discordId: '800000000000000701' })
      .where(eq(schema.discordObject.kind, 'match_channel'))
      .run();
    expect(await postControlMessages(deps, TEST_GUILD)).toBe(1);
    expect(gateway.posted.at(-1)?.channelId).toBe('800000000000000701');
  });

  it('tries again later when Discord refuses, and keeps a message it could not pin', async () => {
    const { gateway, deps, warnings, stored } = setUp();
    gateway.failing = true;
    expect(await postControlMessages(deps, TEST_GUILD)).toBe(0);
    expect(stored()?.controlMessageId).toBeNull();
    expect(warnings).toEqual(['Could not post a match channel’s control message']);
    gateway.failing = false;
    gateway.pinMessage = () => Promise.reject(new Error('Missing Permissions'));
    expect(await postControlMessages(deps, TEST_GUILD)).toBe(1);
    expect(stored()?.controlMessageId).not.toBeNull();
    expect(warnings.at(-1)).toBe('Could not pin a match channel’s control message');
  });
});
