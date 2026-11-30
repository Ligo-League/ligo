import { listLeagueMatches, schema } from '@ligo/db';
import { describe, expect, it } from 'vitest';
import { leagueDatabase, playedMatch, requireReplays } from '../testing.ts';
import { replayGaps, validationBlockers } from './validation-gates.ts';

// What a result waits for (design doc section 4): where the league requires replays (M-49),
// each team's own recording of every game played, in a lobby the stitch put in that game.

function setup() {
  const db = leagueDatabase();
  playedMatch(db, 1, false);
  const found = () => {
    const [line] = listLeagueMatches(db, { matchId: 1 });
    if (!line) throw new Error('no match');
    return line;
  };
  const recordedBy = (side: 'a' | 'b' | null) => {
    db.update(schema.replayFile).set({ recordedSide: side }).run();
  };
  return { db, found, recordedBy };
}

describe('replayGaps', () => {
  it('asks nothing of a league that does not require replays', () => {
    const { db, found } = setup();
    expect(replayGaps(db, found())).toBeNull();
    expect(validationBlockers(db, found())).toEqual([]);
  });

  it('names each team whose own recording of a game is missing', () => {
    const { db, found, recordedBy } = setup();
    requireReplays(db, true);
    recordedBy('a');
    expect(replayGaps(db, found())).toEqual([{ game: 1, side: 'b' }]);
    expect(validationBlockers(db, found())).toEqual([
      { kind: 'replays', gaps: [{ game: 1, side: 'b' }] },
    ]);
    recordedBy(null);
    expect(replayGaps(db, found())).toEqual([
      { game: 1, side: 'a' },
      { game: 1, side: 'b' },
    ]);
  });

  it('counts only lobbies the stitch put in a game, and owes nothing for a forfeited game', () => {
    const { db, found, recordedBy } = setup();
    requireReplays(db, true);
    recordedBy('a');
    db.update(schema.replaySegment)
      .set({ status: 'unassigned', issue: 'unknown_map', gameId: null, teamMapJson: null })
      .run();
    expect(replayGaps(db, found())).toEqual([
      { game: 1, side: 'a' },
      { game: 1, side: 'b' },
    ]);
    db.update(schema.game).set({ forfeitSide: 'b' }).run();
    expect(replayGaps(db, found())).toEqual([]);
  });
});
