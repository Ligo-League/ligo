import { addReplayAlert, schema } from '@ligo/db';
import { describe, expect, it, vi } from 'vitest';
import { leagueDatabase } from '../testing.ts';
import { tick } from './clock.ts';
import { fakeGateway } from './testing.ts';

// What the replays found (5-11), as the worker wrote it: posted once in the league's staff
// queue, one message per match, with the link to the match's replay review page.

const QUEUE = '400000000000000001';

function setup() {
  const db = leagueDatabase();
  db.update(schema.leagueGuild).set({ alertsChannelId: QUEUE }).run();
  const gateway = fakeGateway();
  const logger = { error: vi.fn() };
  const run = () =>
    tick({
      db,
      gateway,
      logger,
      locale: 'fr',
      publicUrl: new URL('https://ligoleague.eu'),
      now: () => 600,
    });
  return { db, gateway, logger, run };
}

describe('replay alerts on the clock', () => {
  it('posts a match’s alerts together, once, naming players and teams', async () => {
    const { db, gateway, run } = setup();
    addReplayAlert(
      db,
      {
        matchId: 1,
        key: 'unlisted_player:L1:x',
        kind: 'unlisted_player',
        details: { game: 1, lobbyId: 'L1', name: 'Ringer', side: 'a' },
      },
      5,
    );
    addReplayAlert(
      db,
      {
        matchId: 1,
        key: 'needs_review:1',
        kind: 'needs_review',
        details: { game: 1, issue: 'reported_score,recordings_agree' },
      },
      5,
    );
    // Written again by a second stitch: kept once.
    addReplayAlert(
      db,
      { matchId: 1, key: 'needs_review:1', kind: 'needs_review', details: { game: 1 } },
      6,
    );
    await run();
    expect(gateway.posted).toHaveLength(1);
    const content = gateway.posted[0]?.message.content ?? '';
    expect(gateway.posted[0]?.channelId).toBe(QUEUE);
    expect(content).toContain('https://ligoleague.eu/matches/1/staff/replays');
    expect(content).toContain('Ringer a joué pour Alpha');
    expect(content).toContain('le score diffère du score déclaré');
    expect(content).toContain('vainqueur différent');
    await run();
    expect(gateway.posted).toHaveLength(1);
    expect(
      db
        .select()
        .from(schema.replayAlert)
        .all()
        .every((row) => row.alertedAt === 600),
    ).toBe(true);
  });

  it('tries again when Discord refused, and logs alerts it has nowhere to post', async () => {
    const { db, gateway, logger, run } = setup();
    addReplayAlert(
      db,
      { matchId: 1, key: 'mismatch:4', kind: 'mismatch', details: { fileName: 'R01.rec' } },
      5,
    );
    gateway.failing = true;
    await run();
    expect(db.select().from(schema.replayAlert).get()?.alertedAt).toBeNull();
    gateway.failing = false;
    db.update(schema.leagueGuild).set({ alertsChannelId: null }).run();
    await run();
    expect(gateway.posted).toEqual([]);
    expect(logger.error).toHaveBeenCalledWith(
      expect.objectContaining({ matchId: 1 }),
      'Replay alerts and the league has no staff queue',
    );
    expect(db.select().from(schema.replayAlert).get()?.alertedAt).toBe(600);
  });
});
