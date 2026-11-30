import { schema } from '@ligo/db';
import { eq } from 'drizzle-orm';
import { describe, expect, it, vi } from 'vitest';
import type { AssetStore } from '../assets/store.ts';
import { leagueDatabase } from '../testing.ts';
import { tick } from './clock.ts';
import { announceWithCard } from './match-card.ts';
import { fakeGateway } from './testing.ts';

// A result picture posted before its stats existed (phase 5-12): the clock draws it again once
// stats arrive, and edits each post with the new picture, once per change. Match 1 is Alpha v
// Bravo, validated 7–4 in the test league.

const RESULTS = '800000000000000002';
const NO_LOGOS: AssetStore = {
  read: () => Promise.resolve(null),
  write: () => Promise.reject(new Error('read only')),
};

function setup() {
  const db = leagueDatabase();
  const gateway = fakeGateway();
  const logger = { error: vi.fn() };
  const context = { db, gateway, assets: NO_LOGOS, locale: 'fr' as const, now: () => 5 };
  const run = () =>
    tick({
      db,
      gateway,
      logger,
      locale: 'fr',
      assets: NO_LOGOS,
      publicUrl: new URL('https://ligoleague.eu'),
      now: () => 600,
    });
  const addStats = (kills: number) => {
    const gameId = db.select().from(schema.game).where(eq(schema.game.matchId, 1)).get()?.id ?? 0;
    const player =
      db.select().from(schema.player).where(eq(schema.player.slug, 'ana-k')).get() ??
      db
        .insert(schema.player)
        .values({ orgId: 1, slug: 'ana-k', displayName: 'Ana', statsConsentAt: 1, createdAt: 0 })
        .returning()
        .get();
    const lineup =
      db.select().from(schema.lineup).where(eq(schema.lineup.matchId, 1)).get() ??
      db.insert(schema.lineup).values({ matchId: 1, side: 'a', teamId: 1 }).returning().get();
    db.insert(schema.lineupMember)
      .values({ lineupId: lineup.id, playerId: player.id, role: 'starter' })
      .onConflictDoNothing()
      .run();
    db.delete(schema.stat).run();
    for (const [metric, value] of [
      ['kills', kills],
      ['deaths', 3],
      ['assists', 1],
    ] as const) {
      db.insert(schema.stat)
        .values({ gameId, playerId: player.id, metric, value, source: 'manual', verified: true })
        .run();
    }
  };
  return { db, gateway, logger, context, run, addStats };
}

describe('result cards redrawn when stats arrive', () => {
  it('edits the post with a new picture once stats change, and only then', async () => {
    const { db, gateway, context, run, addStats } = setup();
    await announceWithCard(context, RESULTS, { content: 'Résultat !' }, 1, 'result');
    expect(gateway.posted).toHaveLength(1);
    expect(db.select().from(schema.cardPost).get()).toMatchObject({
      matchId: 1,
      channelId: RESULTS,
      content: 'Résultat !',
      drawn: 'null',
    });
    const first = gateway.posted[0]?.message.files?.[0]?.data;
    await run();
    expect(gateway.posted[0]?.edits).toBe(0);

    addStats(9);
    await run();
    expect(gateway.posted[0]?.edits).toBe(1);
    expect(gateway.posted[0]?.message.content).toBe('Résultat !');
    expect(gateway.posted[0]?.message.files?.[0]?.data).not.toEqual(first);
    await run();
    expect(gateway.posted[0]?.edits).toBe(1);

    addStats(10);
    await run();
    expect(gateway.posted[0]?.edits).toBe(2);
  });

  it('keeps only the latest result’s posts, and none of a closed season', async () => {
    const { db, gateway, context, run, addStats } = setup();
    await announceWithCard(context, RESULTS, { content: 'Premier' }, 1, 'result');
    await announceWithCard(context, RESULTS, { content: 'Corrigé' }, 1, 'result');
    expect(
      db
        .select()
        .from(schema.cardPost)
        .all()
        .map((post) => post.content),
    ).toEqual(['Corrigé']);
    db.update(schema.season).set({ status: 'closed' }).run();
    addStats(9);
    await run();
    expect(gateway.posted.map((post) => post.edits)).toEqual([0, 0]);
  });

  it('records nothing for an announced time', async () => {
    const { db, context } = setup();
    await announceWithCard(context, RESULTS, { content: 'Programmé' }, 3, 'time');
    expect(db.select().from(schema.cardPost).all()).toEqual([]);
  });
});
