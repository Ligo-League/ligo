import { describe, expect, it } from 'vitest';
import {
  isDuplicateMoss,
  mossGaps,
  mossSideOf,
  mossSlotGaps,
  mossStaffAlertAt,
  nextMossReminderAt,
  type MossPlayer,
  type MossSlotFile,
} from './moss.ts';

// MOSS before validation (M-47, maintainer 20 and 24 November 2026): the players the replays
// show on each side send one file each, normally 5 per team; only they may send one.

const player = (n: number, extra: Partial<MossPlayer> = {}): MossPlayer => ({
  account: `acc-${String(n)}`,
  name: `Player ${String(n)}`,
  playerId: n,
  hasFile: true,
  ...extra,
});
const five = (from: number, extra: Partial<MossPlayer> = {}) =>
  [0, 1, 2, 3, 4].map((i) => player(from + i, extra));

describe('mossGaps', () => {
  it('finds nothing missing when every player the replays show has a file', () => {
    expect(mossGaps({ sides: { a: five(1), b: five(11) }, teamSize: 5 })).toEqual([]);
  });

  it('names each player without a file, a substitute who came in included', () => {
    const b = [...five(11), player(16, { hasFile: false })];
    const a = five(1);
    a[2] = player(3, { hasFile: false });
    expect(mossGaps({ sides: { a, b }, teamSize: 5 })).toEqual([
      { kind: 'missing', side: 'a', account: 'acc-3', name: 'Player 3', playerId: 3 },
      { kind: 'missing', side: 'b', account: 'acc-16', name: 'Player 16', playerId: 16 },
    ]);
  });

  it('waits for a side whose replays show fewer players than a team', () => {
    expect(mossGaps({ sides: { a: five(1), b: five(11).slice(0, 3) }, teamSize: 5 })).toEqual([
      { kind: 'too_few_players', side: 'b', seen: 3 },
    ]);
    expect(mossGaps({ sides: { a: [], b: five(11) }, teamSize: 5 })).toEqual([
      { kind: 'too_few_players', side: 'a', seen: 0 },
    ]);
  });

  it('leaves a player Ligo does not know to staff: nobody can send their file', () => {
    const a = five(1);
    a[4] = player(5, { playerId: null, hasFile: false });
    expect(mossGaps({ sides: { a, b: five(11) }, teamSize: 5 })).toEqual([
      { kind: 'unknown_player', side: 'a', account: 'acc-5', name: 'Player 5' },
    ]);
  });
});

describe('mossSideOf', () => {
  it('gives the side of a player the replays show, and nothing for anyone else', () => {
    const sides = { a: five(1), b: five(11) };
    expect(mossSideOf(sides, 12)).toBe('b');
    expect(mossSideOf(sides, 3)).toBe('a');
    expect(mossSideOf(sides, 99)).toBeNull();
  });
});

// Slot mode (season setting `moss_files: 'slots'`; maintainer, 2 December 2026, Season 3's cup):
// many players are not on Ligo yet, so each side sends as many MOSS files as a team has players,
// tied to no one, and they must all be different.

const slotFile = (side: 'a' | 'b', slot: number, sha256: string): MossSlotFile => ({
  side,
  slot,
  sha256,
});

describe('mossSlotGaps', () => {
  it('names each empty slot of each side', () => {
    const files = [slotFile('a', 1, 'x1'), slotFile('a', 3, 'x3'), slotFile('b', 2, 'y2')];
    expect(mossSlotGaps(files, 3)).toEqual([
      { kind: 'missing_slot', side: 'a', slot: 2 },
      { kind: 'missing_slot', side: 'b', slot: 1 },
      { kind: 'missing_slot', side: 'b', slot: 3 },
    ]);
  });

  it('finds nothing missing once every slot of both sides has a file', () => {
    const files = [1, 2, 3, 4, 5].flatMap((n) => [
      slotFile('a', n, `a${String(n)}`),
      slotFile('b', n, `b${String(n)}`),
    ]);
    expect(mossSlotGaps(files, 5)).toEqual([]);
  });

  it('ignores a file in a slot beyond the team size', () => {
    expect(mossSlotGaps([slotFile('a', 6, 'x')], 1)).toEqual([
      { kind: 'missing_slot', side: 'a', slot: 1 },
      { kind: 'missing_slot', side: 'b', slot: 1 },
    ]);
  });
});

describe('isDuplicateMoss', () => {
  const files = [slotFile('a', 1, 'same'), slotFile('a', 2, 'other')];

  it('refuses a file already in another slot of the match, on either side', () => {
    expect(isDuplicateMoss(files, slotFile('a', 3, 'same'))).toBe(true);
    expect(isDuplicateMoss(files, slotFile('b', 1, 'same'))).toBe(true);
  });

  it('accepts a new file, and the same file sent again to its own slot', () => {
    expect(isDuplicateMoss(files, slotFile('a', 3, 'new'))).toBe(false);
    expect(isDuplicateMoss(files, slotFile('a', 1, 'same'))).toBe(false);
  });
});

describe('MOSS reminders (M-66)', () => {
  const HOUR = 3_600_000;
  const SETTINGS = {
    remind_after_hours: 0,
    remind_every_hours: 12,
    reminders_max: 3,
    remind_older_results: false,
  };
  const REPORTED = 1_000 * HOUR;
  const fresh = { reportedAt: REPORTED, reminders: 0, remindedAt: null, staffAlertedAt: null };

  it('reminds at the report, then every 12 hours, 3 times at most', () => {
    expect(nextMossReminderAt(fresh, SETTINGS)).toBe(REPORTED);
    expect(nextMossReminderAt({ ...fresh, reminders: 1, remindedAt: REPORTED + 5 }, SETTINGS)).toBe(
      REPORTED + 5 + 12 * HOUR,
    );
    expect(
      nextMossReminderAt({ ...fresh, reminders: 3, remindedAt: REPORTED + 24 * HOUR }, SETTINGS),
    ).toBeNull();
  });

  it('waits the hours the league sets before the first', () => {
    expect(nextMossReminderAt(fresh, { ...SETTINGS, remind_after_hours: 6 })).toBe(
      REPORTED + 6 * HOUR,
    );
  });

  it('sends none when the league turns them off', () => {
    expect(nextMossReminderAt(fresh, { ...SETTINGS, reminders_max: 0 })).toBeNull();
  });

  it('leaves a result reported before report times were kept, unless the league asks', () => {
    const older = { ...fresh, reportedAt: null };
    expect(nextMossReminderAt(older, SETTINGS)).toBeNull();
    expect(nextMossReminderAt(older, { ...SETTINGS, remind_older_results: true })).toBe(0);
  });

  it('tells staff once, one interval after the last reminder', () => {
    const last = REPORTED + 24 * HOUR;
    const done = { ...fresh, reminders: 3, remindedAt: last };
    expect(mossStaffAlertAt(fresh, SETTINGS)).toBeNull();
    expect(mossStaffAlertAt(done, SETTINGS)).toBe(last + 12 * HOUR);
    expect(mossStaffAlertAt({ ...done, staffAlertedAt: last + 13 * HOUR }, SETTINGS)).toBeNull();
  });

  it('tells staff even without reminders, one interval after the report', () => {
    const off = { ...SETTINGS, reminders_max: 0 };
    expect(mossStaffAlertAt(fresh, off)).toBe(REPORTED + 12 * HOUR);
    expect(mossStaffAlertAt({ ...fresh, reportedAt: null }, off)).toBeNull();
  });
});
