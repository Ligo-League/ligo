import { describe, expect, it } from 'vitest';
import { cupRoundTimes, cupRoundAt, canProposeInCup } from './cup.ts';
import { cupRoundSchema, stageConfigSchema } from './settings.ts';
import { zonedDateTime, zonedMidnight } from './time.ts';

// Cup rounds (Coupe de France, maintainer, 1 December 2026): each round has its own days and
// format; the teams have 3 days from the round's start to agree a time, then staff set it; the
// grand final is on a set day and time.

const PARIS = 'Europe/Paris';
const at = (date: string, time: string) => {
  const result = zonedDateTime(date, time, PARIS);
  if (!result.ok) throw new Error(result.error);
  return result.at;
};

const roundOf16 = cupRoundSchema.parse({
  best_of: 3,
  starts_on: '2026-12-07',
  ends_on: '2026-12-10',
});
const final = cupRoundSchema.parse({
  best_of: 5,
  starts_on: '2026-12-20',
  ends_on: '2026-12-20',
  fixed_time: '20:00',
});

describe('cupRoundSchema', () => {
  it('gives 3 days to agree and no set time by default', () => {
    expect(roundOf16).toMatchObject({ agree_days: 3, fixed_time: null });
  });

  it('refuses a round that ends before it starts, or a set time over several days', () => {
    expect(
      cupRoundSchema.safeParse({ best_of: 1, starts_on: '2026-12-07', ends_on: '2026-12-06' })
        .success,
    ).toBe(false);
    expect(
      cupRoundSchema.safeParse({
        best_of: 5,
        starts_on: '2026-12-19',
        ends_on: '2026-12-20',
        fixed_time: '20:00',
      }).success,
    ).toBe(false);
  });

  it('is kept in the stage config, absent for a round robin', () => {
    expect(stageConfigSchema.parse({}).rounds).toBeUndefined();
    expect(stageConfigSchema.parse({ rounds: [roundOf16, final] }).rounds).toHaveLength(2);
  });
});

describe('cupRoundTimes', () => {
  it('covers the round from its first midnight to the end of its last day, in Paris', () => {
    const times = cupRoundTimes(roundOf16, PARIS);
    expect(times.start).toBe(zonedMidnight('2026-12-07', PARIS));
    expect(times.end).toBe(zonedMidnight('2026-12-11', PARIS));
    // Three days to agree: 7, 8 and 9 December.
    expect(times.agreeBy).toBe(zonedMidnight('2026-12-10', PARIS));
    expect(times.fixedAt).toBeNull();
  });

  it('never lets the agreement run past the round', () => {
    const short = cupRoundSchema.parse({
      best_of: 1,
      starts_on: '2026-12-02',
      ends_on: '2026-12-03',
      agree_days: 5,
    });
    expect(cupRoundTimes(short, PARIS).agreeBy).toBe(zonedMidnight('2026-12-04', PARIS));
  });

  it('sets the grand final at its time, with nothing to agree', () => {
    const times = cupRoundTimes(final, PARIS);
    expect(times.fixedAt).toBe(at('2026-12-20', '20:00'));
    expect(times.agreeBy).toBe(times.start);
  });
});

describe('cupRoundAt', () => {
  it('finds a round by its number, from 1', () => {
    expect(cupRoundAt([roundOf16, final], 2)).toBe(final);
    expect(cupRoundAt([roundOf16, final], 3)).toBeNull();
    expect(cupRoundAt([roundOf16, final], 0)).toBeNull();
  });
});

describe('canProposeInCup', () => {
  const times = cupRoundTimes(roundOf16, PARIS);

  it('accepts a time in the round while the teams can still agree', () => {
    expect(canProposeInCup(at('2026-12-10', '21:00'), times, at('2026-12-08', '12:00'))).toEqual({
      ok: true,
    });
  });

  it('refuses once the days to agree are over: staff set the time', () => {
    expect(canProposeInCup(at('2026-12-10', '21:00'), times, at('2026-12-10', '00:00'))).toEqual({
      ok: false,
      error: 'agreement_closed',
    });
  });

  it('refuses a time outside the round, or in the past', () => {
    expect(canProposeInCup(at('2026-12-11', '00:00'), times, at('2026-12-08', '12:00'))).toEqual({
      ok: false,
      error: 'outside_period',
    });
    expect(canProposeInCup(at('2026-12-08', '11:00'), times, at('2026-12-08', '12:00'))).toEqual({
      ok: false,
      error: 'in_past',
    });
  });

  it('refuses any proposal for a round with a set time', () => {
    const fixed = cupRoundTimes(final, PARIS);
    expect(canProposeInCup(at('2026-12-20', '21:00'), fixed, at('2026-12-18', '12:00'))).toEqual({
      ok: false,
      error: 'agreement_closed',
    });
  });
});
