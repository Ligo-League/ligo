import { describe, expect, it } from 'vitest';
import { checkUbisoftAccount } from './account.ts';

// Moved from packages/core (checkGameProfile): an account's check belongs to its game.
describe('checkUbisoftAccount', () => {
  it('tidies an account: name trimmed, profileID in lower case or none', () => {
    expect(
      checkUbisoftAccount({
        name: ' Nivalem.RCK ',
        accountId: 'A1B2C3D4-0000-4000-8000-00000000000F',
      }),
    ).toEqual({
      ok: true,
      value: { displayName: 'Nivalem.RCK', externalId: 'a1b2c3d4-0000-4000-8000-00000000000f' },
    });
    expect(checkUbisoftAccount({ name: 'Nivalem', accountId: ' ' })).toEqual({
      ok: true,
      value: { displayName: 'Nivalem', externalId: null },
    });
  });

  it.each([
    ['a name too short', { name: 'ab' }, 'name', 'invalid_name'],
    ['a name with a space', { name: 'Ni valem' }, 'name', 'invalid_name'],
    ['a name too long', { name: 'x'.repeat(21) }, 'name', 'invalid_name'],
    ['a profileID that is no UUID', { accountId: '12345' }, 'accountId', 'invalid_profile_id'],
  ] as const)('refuses %s', (_label, overrides, field, error) => {
    const input = { name: 'Nivalem', accountId: null, ...overrides };
    expect(checkUbisoftAccount(input)).toEqual({ ok: false, errors: [{ field, error }] });
  });
});
