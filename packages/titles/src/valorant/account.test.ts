import { describe, expect, it } from 'vitest';
import { checkRiotId } from './account.ts';

// A Riot ID is a game name of 3 to 16 characters and a tagline of 3 to 5 letters or digits. It is
// the account's identity (design doc section 12): without Riot's API, Ligo has no other ID to
// read, so it is compared in lower case, as Riot does.
describe('checkRiotId', () => {
  it('tidies a Riot ID: parts trimmed, the key in lower case', () => {
    expect(checkRiotId({ name: ' TenZ #0505 ', accountId: null })).toEqual({
      ok: true,
      value: { displayName: 'TenZ#0505', externalId: 'tenz#0505' },
    });
  });

  it('takes spaces inside the game name and any letter', () => {
    expect(checkRiotId({ name: 'Le Éclair#EUW', accountId: null })).toEqual({
      ok: true,
      value: { displayName: 'Le Éclair#EUW', externalId: 'le éclair#euw' },
    });
  });

  it('counts the game name in characters, not bytes', () => {
    expect(checkRiotId({ name: `${'é'.repeat(16)}#EUW`, accountId: null }).ok).toBe(true);
  });

  it('ignores any account ID typed alongside: the Riot ID is the key', () => {
    expect(checkRiotId({ name: 'TenZ#0505', accountId: 'something' })).toEqual({
      ok: true,
      value: { displayName: 'TenZ#0505', externalId: 'tenz#0505' },
    });
  });

  it.each([
    ['no tagline', 'TenZ'],
    ['an empty tagline', 'TenZ#'],
    ['a tagline too short', 'TenZ#05'],
    ['a tagline too long', 'TenZ#050505'],
    ['a tagline with a sign', 'TenZ#05-5'],
    ['a game name too short', 'Te#0505'],
    ['a game name too long', `${'x'.repeat(17)}#0505`],
    ['two hashes', 'Ten#Z#0505'],
  ])('refuses %s', (_label, name) => {
    expect(checkRiotId({ name, accountId: null })).toEqual({
      ok: false,
      errors: [{ field: 'name', error: 'invalid_riot_id' }],
    });
  });
});
