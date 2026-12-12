import type { AccountCheck, AccountInput } from '../account.ts';

const GAME_NAME_LENGTH = { min: 3, max: 16 };
const TAGLINE = /^[A-Za-z0-9]{3,5}$/;

/**
 * A Valorant account: its Riot ID, `game name#tagline`, typed by the player (design doc section
 * 12). Without Riot's API there is no other ID to read, so the Riot ID is the account's key, in
 * lower case since Riot compares it so. A player who changes it changes it on their profile.
 */
export function checkRiotId(input: AccountInput): AccountCheck {
  const parts = input.name.split('#');
  const gameName = parts[0]?.trim() ?? '';
  const tagline = parts[1]?.trim() ?? '';
  // Counted in characters, as a player sees them: a game name may hold any letter.
  const length = Array.from(new Intl.Segmenter().segment(gameName)).length;
  const valid =
    parts.length === 2 &&
    length >= GAME_NAME_LENGTH.min &&
    length <= GAME_NAME_LENGTH.max &&
    TAGLINE.test(tagline);
  if (!valid) return { ok: false, errors: [{ field: 'name', error: 'invalid_riot_id' }] };
  const displayName = `${gameName}#${tagline}`;
  return { ok: true, value: { displayName, externalId: displayName.toLowerCase() } };
}
