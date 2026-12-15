import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  peopleHistory,
  valueHistory,
  type LineupStint,
  type PeopleHistoryInput,
  type RoleEdit,
  type StaffStint,
  type ValueEdit,
} from './team-history.ts';

// The public history of a team's people (maintainer, 15 December 2026): who joined and left its
// lineup and its staff, who became a starter or a substitute, and each new captain. What a day
// changed, latest day first: someone in and out the same day never shows.

const PARIS = 'Europe/Paris';
/** 1 December 2026 is day 1; noon UTC, 13:00 in Paris. */
const at = (day: number, hour = 12, minute = 0) => Date.UTC(2026, 11, day, hour, minute);

const stint = (
  playerId: number,
  from: number,
  to: number | null = null,
  more: Partial<LineupStint> = {},
): LineupStint => ({ seasonId: 4, playerId, role: 'player', captain: false, from, to, ...more });
const staff = (
  playerId: number,
  role: StaffStint['role'],
  from: number,
  to: number | null = null,
): StaffStint => ({ playerId, role, from, to });
const edit = (
  playerId: number,
  when: number,
  before: RoleEdit['before'],
  after: RoleEdit['after'],
): RoleEdit => ({ playerId, at: when, before, after });

const STARTER = { role: 'player', captain: false } as const;
const SUB = { role: 'sub', captain: false } as const;
const CAPTAIN = { role: 'player', captain: true } as const;

const history = (input: Partial<PeopleHistoryInput>) =>
  peopleHistory({ lineup: [], edits: [], staff: [], ...input }, PARIS);

describe('peopleHistory: the lineup', () => {
  it('a season’s first lineup is one line, starters first and the captain marked', () => {
    expect(
      history({
        lineup: [
          stint(3, at(1), null, { role: 'sub' }),
          stint(1, at(1)),
          stint(2, at(1), null, { captain: true }),
        ],
      }),
    ).toEqual([
      {
        day: '2026-12-01',
        changes: [
          {
            kind: 'lineup',
            seasonId: 4,
            players: [
              { playerId: 2, ...CAPTAIN },
              { playerId: 1, ...STARTER },
              { playerId: 3, ...SUB },
            ],
          },
        ],
      },
    ]);
  });

  it('then each arrival and departure, latest day first', () => {
    const days = history({
      lineup: [stint(1, at(1)), stint(2, at(1), at(9)), stint(3, at(5), null, { role: 'sub' })],
    });
    expect(days.map((entry) => entry.day)).toEqual(['2026-12-09', '2026-12-05', '2026-12-01']);
    expect(days[0]?.changes).toEqual([{ kind: 'leave', seasonId: 4, playerId: 2 }]);
    expect(days[1]?.changes).toEqual([{ kind: 'join', seasonId: 4, playerId: 3, role: 'sub' }]);
  });

  it('one player in and one out at the same instant is a replacement', () => {
    const days = history({ lineup: [stint(1, at(1)), stint(2, at(1), at(5)), stint(3, at(5))] });
    expect(days[0]?.changes).toEqual([
      { kind: 'swap', seasonId: 4, inId: 3, outId: 2, role: 'player' },
    ]);
  });

  it('an arrival and a departure at two times of one day stay two lines', () => {
    const days = history({
      lineup: [stint(1, at(1)), stint(2, at(1), at(5, 9)), stint(3, at(5, 18))],
    });
    expect(days[0]?.changes).toEqual([
      { kind: 'join', seasonId: 4, playerId: 3, role: 'player' },
      { kind: 'leave', seasonId: 4, playerId: 2 },
    ]);
  });

  it('who joins and leaves the same day, or leaves and is back, never shows', () => {
    expect(
      history({
        lineup: [
          stint(3, at(1)),
          stint(2, at(5, 9), at(5, 18)),
          stint(1, at(1), at(6, 9)),
          stint(1, at(6, 18)),
        ],
      }).map((entry) => entry.day),
    ).toEqual(['2026-12-01']);
  });

  it('counts days in the league’s time zone', () => {
    // 23:30 UTC on the 5th is 00:30 on the 6th in Paris.
    const lineup = [stint(1, at(1)), stint(2, at(5, 23, 30))];
    expect(history({ lineup })[0]?.day).toBe('2026-12-06');
    expect(peopleHistory({ lineup, edits: [], staff: [] }, 'UTC')[0]?.day).toBe('2026-12-05');
  });

  it('a new season starts with its own lineup; the earlier one is not left', () => {
    const days = history({
      lineup: [stint(1, at(1), null, { seasonId: 3 }), stint(1, at(10)), stint(2, at(10))],
    });
    expect(days).toHaveLength(2);
    expect(days[0]?.changes).toMatchObject([
      { kind: 'lineup', seasonId: 4, players: [{ playerId: 1 }, { playerId: 2 }] },
    ]);
    expect(days[1]?.changes).toMatchObject([{ kind: 'lineup', seasonId: 3 }]);
  });
});

describe('peopleHistory: starters, substitutes and captains', () => {
  it('shows the role each had at the time, then the change', () => {
    const days = history({
      // The stints hold today's roles: 1 is now a substitute and 2 the captain.
      lineup: [
        stint(1, at(1), null, { role: 'sub' }),
        stint(2, at(1), null, { role: 'player', captain: true }),
      ],
      edits: [edit(1, at(4), CAPTAIN, SUB), edit(2, at(4), SUB, CAPTAIN)],
    });
    expect(days[1]?.changes).toMatchObject([
      {
        kind: 'lineup',
        players: [
          { playerId: 1, ...CAPTAIN },
          { playerId: 2, ...SUB },
        ],
      },
    ]);
    expect(days[0]?.changes).toEqual([
      { kind: 'role', seasonId: 4, playerId: 1, role: 'sub' },
      { kind: 'role', seasonId: 4, playerId: 2, role: 'player' },
      { kind: 'captain', seasonId: 4, playerId: 2 },
    ]);
  });

  it('a role changed and changed back the same day never shows', () => {
    expect(
      history({
        lineup: [stint(1, at(1))],
        edits: [edit(1, at(4, 9), STARTER, SUB), edit(1, at(4, 18), SUB, STARTER)],
      }),
    ).toHaveLength(1);
  });

  it('a change belongs to the season under way, not to an earlier one still open', () => {
    const days = history({
      lineup: [
        stint(1, at(1), null, { seasonId: 3 }),
        stint(1, at(10), null, { role: 'sub', seasonId: 4 }),
      ],
      edits: [edit(1, at(12), STARTER, SUB)],
    });
    expect(days.map((entry) => entry.changes)).toMatchObject([
      [{ kind: 'role', seasonId: 4, role: 'sub' }],
      [{ kind: 'lineup', players: [STARTER] }],
      [{ kind: 'lineup', players: [STARTER] }],
    ]);
  });

  it('a newcomer named captain the day they join is told as both', () => {
    const days = history({
      lineup: [stint(1, at(1)), stint(2, at(5), null, { captain: true })],
      edits: [edit(2, at(5, 18), STARTER, CAPTAIN)],
    });
    expect(days[0]?.changes).toEqual([
      { kind: 'join', seasonId: 4, playerId: 2, role: 'player' },
      { kind: 'captain', seasonId: 4, playerId: 2 },
    ]);
  });
});

describe('peopleHistory: the staff', () => {
  it('shows who joins and leaves the staff, after the players', () => {
    const days = history({
      lineup: [stint(1, at(1)), stint(2, at(5))],
      staff: [staff(8, 'coach', at(1), at(5)), staff(9, 'manager', at(5))],
    });
    expect(days[0]?.changes).toEqual([
      { kind: 'join', seasonId: 4, playerId: 2, role: 'player' },
      { kind: 'staff_join', playerId: 9, role: 'manager' },
      { kind: 'staff_leave', playerId: 8, role: 'coach' },
    ]);
  });

  it('another role on the staff is one line', () => {
    const days = history({
      staff: [staff(8, 'club_manager', at(1), at(5)), staff(8, 'owner', at(5))],
    });
    expect(days[0]?.changes).toEqual([{ kind: 'staff_role', playerId: 8, role: 'owner' }]);
  });
});

describe('peopleHistory: in general', () => {
  it('has no day without a change, and nothing for a team without people', () => {
    expect(history({})).toEqual([]);
  });

  it('replaying the changes gives today’s lineup', () => {
    const stints = fc
      .array(
        fc.record({
          playerId: fc.integer({ min: 1, max: 6 }),
          cuts: fc.uniqueArray(fc.integer({ min: 0, max: 400 }), { minLength: 1, maxLength: 5 }),
        }),
        { maxLength: 6 },
      )
      .map((players) => [...new Map(players.map((one) => [one.playerId, one.cuts])).entries()])
      .map((players) =>
        players.flatMap(([playerId, cuts]) => {
          const times = [...cuts].sort((a, b) => a - b).map((hours) => at(1, hours));
          return times.flatMap((from, index) =>
            index % 2 === 0 ? [stint(playerId, from, times[index + 1] ?? null)] : [],
          );
        }),
      );
    fc.assert(
      fc.property(stints, (lineup) => {
        const now = new Set<number>();
        for (const { changes } of [...history({ lineup })].reverse()) {
          expect(changes.length).toBeGreaterThan(0);
          for (const change of changes) {
            if (change.kind === 'lineup') for (const one of change.players) now.add(one.playerId);
            if (change.kind === 'join') now.add(change.playerId);
            if (change.kind === 'leave') now.delete(change.playerId);
            if (change.kind === 'swap') {
              now.add(change.inId);
              now.delete(change.outId);
            }
          }
        }
        const open = lineup.filter((one) => one.to === null).map((one) => one.playerId);
        expect([...now].sort()).toEqual([...open].sort());
      }),
    );
  });
});

describe('valueHistory', () => {
  const name = (when: number, before: string | null, after: string | null): ValueEdit<'name'> => ({
    key: 'name',
    at: when,
    before,
    after,
  });

  it('tells each change of a value, latest day first', () => {
    expect(
      valueHistory([name(at(1), 'Bravo', 'Brava'), name(at(5), 'Brava', 'Delta')], PARIS),
    ).toEqual([
      { day: '2026-12-05', changes: [{ key: 'name', before: 'Brava', after: 'Delta' }] },
      { day: '2026-12-01', changes: [{ key: 'name', before: 'Bravo', after: 'Brava' }] },
    ]);
  });

  it('tells a day by how it started and ended: a slip put right the same day never shows', () => {
    const slip = [name(at(1, 9), 'Bravo', 'Brvao'), name(at(1, 10), 'Brvao', 'Bravo')];
    expect(valueHistory(slip, PARIS)).toEqual([]);
    expect(valueHistory([...slip, name(at(1, 11), 'Bravo', 'Delta')], PARIS)).toEqual([
      { day: '2026-12-01', changes: [{ key: 'name', before: 'Bravo', after: 'Delta' }] },
    ]);
  });

  it('counts a value given and taken away the same day as no change', () => {
    expect(
      valueHistory([name(at(1, 9), null, 'Bravo'), name(at(1, 10), 'Bravo', null)], PARIS),
    ).toEqual([]);
  });

  it('keeps each value apart, whatever order the edits come in', () => {
    const edits: ValueEdit<'name' | 'logo'>[] = [
      { key: 'name', at: at(1, 11), before: 'Brava', after: 'Delta' },
      { key: 'logo', at: at(1, 10), before: null, after: 'logos/a.png' },
      { key: 'name', at: at(1, 9), before: 'Bravo', after: 'Brava' },
    ];
    expect(valueHistory(edits, PARIS)).toEqual([
      {
        day: '2026-12-01',
        changes: [
          { key: 'name', before: 'Bravo', after: 'Delta' },
          { key: 'logo', before: null, after: 'logos/a.png' },
        ],
      },
    ]);
  });
});
