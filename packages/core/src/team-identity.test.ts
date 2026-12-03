import { describe, expect, it } from 'vitest';
import { checkIdentityChange, type TeamIdentity } from './team-identity.ts';

const DAY = 24 * 60 * 60 * 1000;
const NOW = Date.UTC(2026, 11, 3, 18);

const greed: TeamIdentity = { name: 'Greed Esport', tag: 'GRD', colors: ['#FF0000', '#000000'] };
const noLimit = { cooldownDays: 0, renamedAt: null, now: NOW };

describe('checkIdentityChange', () => {
  it('tidies the details as registration does', () => {
    const reply = checkIdentityChange(
      greed,
      { name: '  Greed Academy ', tag: 'gra', colors: ['#ff0000', '#00ff00'] },
      noLimit,
    );
    expect(reply).toEqual({
      ok: true,
      value: { name: 'Greed Academy', tag: 'GRA', colors: ['#FF0000', '#00FF00'] },
      renames: true,
      changed: true,
    });
  });

  it('counts a new tag alone as a rename, and new colours alone as none', () => {
    const tag = checkIdentityChange(greed, { ...greed, tag: 'GRE' }, noLimit);
    expect(tag.ok && tag.renames).toBe(true);
    const colors = checkIdentityChange(
      greed,
      { ...greed, colors: ['#123456', '#654321'] },
      noLimit,
    );
    expect(colors.ok && [colors.renames, colors.changed]).toEqual([false, true]);
  });

  it('sees no change when only spaces and case differ from what is stored', () => {
    const reply = checkIdentityChange(
      greed,
      { name: 'Greed Esport ', tag: 'grd', colors: ['#ff0000', '#000000'] },
      noLimit,
    );
    expect(reply.ok && [reply.renames, reply.changed]).toEqual([false, false]);
  });

  it("accepts no colours of its own: the roster then shows its club's", () => {
    const reply = checkIdentityChange(greed, { ...greed, colors: null }, noLimit);
    expect(reply).toEqual({
      ok: true,
      value: { ...greed, colors: null },
      renames: false,
      changed: true,
    });
  });

  it('refuses what registration refuses, field by field', () => {
    const reply = checkIdentityChange(
      greed,
      { name: 'G', tag: 'G-R', colors: ['#FF0000'] },
      noLimit,
    );
    expect(reply).toEqual({
      ok: false,
      errors: [
        { field: 'name', error: 'invalid_roster_name' },
        { field: 'tag', error: 'invalid_tag' },
        { field: 'colors', error: 'invalid_colors' },
      ],
    });
  });

  it('holds a rename back until the cooldown is over, to the millisecond', () => {
    const week = { cooldownDays: 7, renamedAt: NOW - 7 * DAY + 1, now: NOW };
    const early = checkIdentityChange(greed, { ...greed, name: 'Greed Academy' }, week);
    expect(early).toEqual({
      ok: false,
      errors: [{ field: 'name', error: 'rename_cooldown' }],
      renameFrom: NOW + 1,
    });
    const onTime = checkIdentityChange(
      greed,
      { ...greed, name: 'Greed Academy' },
      { ...week, renamedAt: NOW - 7 * DAY },
    );
    expect(onTime.ok).toBe(true);
  });

  it('lets colours change during the cooldown, and any rename without one', () => {
    const week = { cooldownDays: 7, renamedAt: NOW - DAY, now: NOW };
    const colors = checkIdentityChange(greed, { ...greed, colors: null }, week);
    expect(colors.ok).toBe(true);
    const never = { cooldownDays: 7, renamedAt: null, now: NOW };
    expect(checkIdentityChange(greed, { ...greed, tag: 'GRE' }, never).ok).toBe(true);
    const none = { cooldownDays: 0, renamedAt: NOW - 1, now: NOW };
    expect(checkIdentityChange(greed, { ...greed, tag: 'GRE' }, none).ok).toBe(true);
  });
});
