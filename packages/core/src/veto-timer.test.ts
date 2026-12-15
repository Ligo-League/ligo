import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { vetoSchema } from './settings.ts';
import { vetoTimer, type VetoClock } from './veto-timer.ts';

// The veto's timer (M-59, maintainer, 6 December 2026; two teams asked): a veto started days
// before its match runs untimed, so the teams take their steps when they like during the week;
// each step is timed only from `timer_minutes_before` (60) minutes before the match, and never
// while the match has no time.

const MIN = 60_000;
const MATCH = Date.parse('2026-12-10T20:00:00Z');
const clock = (over: Partial<VetoClock> = {}): VetoClock => ({
  lastAt: MATCH - 3 * 24 * 60 * MIN,
  stepSeconds: 240,
  timerMinutesBefore: 60,
  scheduledAt: MATCH,
  armedAt: null,
  ...over,
});

describe('vetoSchema: timer_minutes_before', () => {
  it('is 60 minutes by default, and null times every step from the start', () => {
    expect(vetoSchema.parse({}).timer_minutes_before).toBe(60);
    expect(vetoSchema.parse({ timer_minutes_before: null }).timer_minutes_before).toBeNull();
    expect(vetoSchema.safeParse({ timer_minutes_before: 0 }).success).toBe(false);
    expect(vetoSchema.safeParse({ timer_minutes_before: 1.5 }).success).toBe(false);
  });
});

describe('vetoSchema: players_can_act', () => {
  it('lets a team’s lineup players run its veto, unless the league turns it off', () => {
    expect(vetoSchema.parse({}).players_can_act).toBe(true);
    expect(vetoSchema.parse({ players_can_act: false }).players_can_act).toBe(false);
  });
});

describe('vetoTimer', () => {
  it('times every step from the last one when the league times them all', () => {
    const last = MATCH - 3 * 24 * 60 * MIN;
    expect(vetoTimer(clock({ timerMinutesBefore: null }), last + MIN)).toEqual({
      kind: 'running',
      deadline: last + 4 * MIN,
    });
    // With no match time too: as before the setting.
    expect(vetoTimer(clock({ timerMinutesBefore: null, scheduledAt: null }), last)).toEqual({
      kind: 'running',
      deadline: last + 4 * MIN,
    });
  });

  it('runs no timer while the match has no time', () => {
    expect(vetoTimer(clock({ scheduledAt: null }), MATCH)).toEqual({ kind: 'no_time' });
  });

  it('waits until 60 minutes before the match', () => {
    expect(vetoTimer(clock(), MATCH - 2 * 24 * 60 * MIN)).toEqual({
      kind: 'waiting',
      from: MATCH - 60 * MIN,
    });
    expect(vetoTimer(clock(), MATCH - 60 * MIN - 1)).toMatchObject({ kind: 'waiting' });
  });

  it('gives the step under way its full time from then', () => {
    const from = MATCH - 60 * MIN;
    expect(vetoTimer(clock({ armedAt: from }), from)).toEqual({
      kind: 'running',
      deadline: from + 4 * MIN,
    });
    // Before the clock has seen it: as if it saw it now.
    expect(vetoTimer(clock(), from + 10_000)).toEqual({
      kind: 'running',
      deadline: from + 10_000 + 4 * MIN,
    });
    // A step taken since: the next one's time counts from it.
    expect(vetoTimer(clock({ armedAt: from, lastAt: from + MIN }), from + 2 * MIN)).toEqual({
      kind: 'running',
      deadline: from + 5 * MIN,
    });
  });

  it('gives the full time when the match time is set late, never a step already out of time', () => {
    // The veto ran untimed; at 19:40 a match time of 20:00 is agreed: the clock sees it at 19:40.
    const seen = MATCH - 20 * MIN;
    expect(vetoTimer(clock({ armedAt: seen }), seen + MIN)).toEqual({
      kind: 'running',
      deadline: seen + 4 * MIN,
    });
  });

  it('ignores a sighting from before the timer was due, as when the match was moved later', () => {
    const from = MATCH - 60 * MIN;
    expect(vetoTimer(clock({ armedAt: from - 30 * MIN }), from)).toEqual({
      kind: 'running',
      deadline: from + 4 * MIN,
    });
  });

  it('never ends a step before its full time from the moment it can run', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 0, max: 10 * 24 * 60 }),
        fc.integer({ min: 0, max: 10 * 24 * 60 }),
        fc.option(fc.integer({ min: 0, max: 10 * 24 * 60 })),
        fc.integer({ min: 30, max: 3600 }),
        fc.integer({ min: 1, max: 24 * 60 }),
        (lastMin, nowMin, armedMin, stepSeconds, before) => {
          const base = MATCH - 10 * 24 * 60 * MIN;
          const now = base + nowMin * MIN;
          const timer = vetoTimer(
            {
              lastAt: base + lastMin * MIN,
              stepSeconds,
              timerMinutesBefore: before,
              scheduledAt: MATCH,
              armedAt: armedMin === null ? null : base + armedMin * MIN,
            },
            now,
          );
          const from = MATCH - before * MIN;
          if (now < from) return timer.kind === 'waiting' && timer.from === from;
          return (
            timer.kind === 'running' &&
            timer.deadline >= from + stepSeconds * 1000 &&
            timer.deadline >= base + lastMin * MIN + stepSeconds * 1000
          );
        },
      ),
    );
  });
});
