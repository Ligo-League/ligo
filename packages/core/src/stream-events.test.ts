import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  admitEvents,
  eventPriority,
  guessStreamOffset,
  syncedStreamOffset,
  type EventSlot,
  type EventRules,
  type RoundTiming,
} from './stream-events.ts';

const RULES: EventRules = { gapMs: 30_000, perRound: 1, lateMs: 3_000, lockMs: 5_000 };
const NOW = 1_000_000;

const slot = (id: string, at: number, priority: number, round: string | null = null) => ({
  id,
  at,
  priority,
  round,
  forced: false,
});
const statusOf = (slots: readonly EventSlot[]) =>
  Object.fromEntries(slots.map((s) => [s.id, s.status]));

describe('admitting stream events', () => {
  it('keeps the more important of two events of a round, whatever the order', () => {
    const opening = slot('opening', NOW + 60_000, 25, 'g1r3');
    const ace = slot('ace', NOW + 120_000, 100, 'g1r3');
    expect(statusOf(admitEvents([], [opening, ace], RULES, NOW))).toEqual({
      opening: 'dropped',
      ace: 'planned',
    });
    // The ace arrives later: the opening, not on screen yet, gives it its place.
    const first = admitEvents([], [opening], RULES, NOW);
    expect(statusOf(admitEvents(first, [ace], RULES, NOW))).toEqual({
      opening: 'dropped',
      ace: 'planned',
    });
  });

  it('leaves a gap between two events, the less important one dropped', () => {
    const planned = admitEvents([], [slot('a', NOW + 60_000, 50, 'r1')], RULES, NOW);
    const after = admitEvents(planned, [slot('b', NOW + 80_000, 20, 'r2')], RULES, NOW);
    expect(statusOf(after)).toEqual({ a: 'planned', b: 'dropped' });
    const later = admitEvents(after, [slot('c', NOW + 95_000, 20, 'r3')], RULES, NOW);
    expect(statusOf(later).c).toBe('planned');
  });

  it('never takes back an event the scenes may already have', () => {
    const planned = admitEvents([], [slot('soon', NOW + 4_000, 10)], RULES, NOW);
    const after = admitEvents(planned, [slot('big', NOW + 10_000, 100)], RULES, NOW);
    expect(statusOf(after)).toEqual({ soon: 'planned', big: 'dropped' });
  });

  it('drops an event that would show late, and one it already has', () => {
    const late = slot('late', NOW - 4_000, 100);
    const planned = admitEvents([], [late, slot('ok', NOW - 2_000, 100, 'x')], RULES, NOW);
    expect(statusOf(planned)).toEqual({ late: 'dropped', ok: 'planned' });
    expect(admitEvents(planned, [slot('ok', NOW + 60_000, 5)], RULES, NOW)).toEqual(planned);
  });

  it('shows what a caster asked for, taking the place of what is not on screen yet', () => {
    const planned = admitEvents(
      [],
      [slot('locked', NOW + 2_000, 90), slot('later', NOW + 20_000, 90, 'r')],
      { ...RULES, gapMs: 1_000 },
      NOW,
    );
    const asked = { ...slot('sponsor', NOW, 1), forced: true };
    expect(statusOf(admitEvents(planned, [asked], RULES, NOW))).toEqual({
      locked: 'planned',
      later: 'dropped',
      sponsor: 'planned',
    });
  });

  it('allows more than one event a round when the league says so', () => {
    const two = { ...RULES, perRound: 2 };
    const events = [
      slot('a', NOW + 10_000, 30, 'r'),
      slot('b', NOW + 50_000, 20, 'r'),
      slot('c', NOW + 90_000, 40, 'r'),
    ];
    expect(statusOf(admitEvents([], events, two, NOW))).toEqual({
      a: 'planned',
      b: 'dropped',
      c: 'planned',
    });
  });

  const arbitrarySlot = fc.record({
    id: fc.string({ minLength: 1, maxLength: 3 }),
    at: fc.integer({ min: NOW - 10_000, max: NOW + 300_000 }),
    priority: fc.integer({ min: 0, max: 100 }),
    round: fc.option(fc.constantFrom('r1', 'r2', 'r3'), { nil: null }),
    forced: fc.constant(false),
  });

  it('never plans two events within the gap, nor more than allowed a round, nor late', () => {
    fc.assert(
      fc.property(
        fc.array(fc.array(arbitrarySlot, { maxLength: 8 }), { maxLength: 4 }),
        fc.integer({ min: 1, max: 3 }),
        (batches, perRound) => {
          const rules = { ...RULES, perRound };
          let slots: EventSlot[] = [];
          for (const batch of batches) slots = admitEvents(slots, batch, rules, NOW);
          const planned = slots.filter((s) => s.status === 'planned');
          for (const [i, x] of planned.entries())
            for (const y of planned.slice(i + 1))
              expect(Math.abs(x.at - y.at)).toBeGreaterThanOrEqual(rules.gapMs);
          for (const round of ['r1', 'r2', 'r3'])
            expect(planned.filter((s) => s.round === round).length).toBeLessThanOrEqual(perRound);
          for (const s of planned) expect(s.at).toBeGreaterThanOrEqual(NOW - rules.lateMs);
          expect(new Set(slots.map((s) => s.id)).size).toBe(slots.length);
        },
      ),
    );
  });

  it('keeps every event that was close to showing', () => {
    fc.assert(
      fc.property(fc.array(arbitrarySlot, { maxLength: 8 }), (batch) => {
        const first = admitEvents([], batch, RULES, NOW);
        const next = admitEvents(first, [slot('new', NOW + 1_000, 100)], RULES, NOW);
        for (const s of first)
          if (s.status === 'planned' && s.at <= NOW + RULES.lockMs)
            expect(next.find((n) => n.id === s.id)?.status).toBe('planned');
      }),
    );
  });
});

describe('which event wins a clash', () => {
  it('puts an ace first, then big clutches and the series, then the rest', () => {
    const order = [
      eventPriority('multi_kill', 5),
      eventPriority('series_won', 1),
      eventPriority('clutch', 5),
      eventPriority('clutch', 3),
      eventPriority('map_won', 1),
      eventPriority('multi_kill', 4),
      eventPriority('clutch', 2),
      eventPriority('multi_kill', 3),
      eventPriority('custom', 1),
      eventPriority('clutch', 1),
      eventPriority('opening_kill', 1),
      eventPriority('multi_kill', 2),
      eventPriority('trade', 1),
      eventPriority('round_won', 1),
    ];
    expect([...order].sort((x, y) => y - x)).toEqual(order);
  });
});

describe('the stream’s clock', () => {
  // Three rounds of a real match: the file is written 55 s after its last event on the
  // round's clock (EML, 13 October 2026), here with a 10 s write lag.
  const rounds: RoundTiming[] = [
    { key: 'r1', startMs: 0, endS: 155, arrivedAt: 210_000 },
    { key: 'r2', startMs: 235_000, endS: 133, arrivedAt: 423_000 },
    { key: 'r3', startMs: 446_000, endS: 166, arrivedAt: 667_000 },
  ];

  it('guesses the stream’s offset from when rounds arrived, and the stream’s delay', () => {
    expect(guessStreamOffset([], 180_000, 10_000)).toBeNull();
    // 55 s from start to file, less the 10 s write lag, plus a 3 minute delay.
    expect(guessStreamOffset(rounds, 180_000, 10_000)).toBe(225_000);
    // A round won on time ends long after its last event: the median ignores it.
    const timeout = { key: 'r4', startMs: 700_000, endS: 60, arrivedAt: 1_000_000 };
    expect(guessStreamOffset([...rounds, timeout], 180_000, 10_000)).toBe(225_000);
  });

  it('takes the offset from a round starting on the stream, nearest to the guess', () => {
    // The caster saw round 2's action phase start on the stream.
    expect(syncedStreamOffset(235_000 + 228_000, rounds, 225_000)).toBe(228_000);
    // No round near: nothing to set yet.
    expect(syncedStreamOffset(5_000_000, rounds, 225_000)).toBeNull();
    expect(syncedStreamOffset(463_000, rounds, null)).toBeNull();
  });
});
