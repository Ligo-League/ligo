import type { FieldErrors } from '@ligo/core';

// A player's account in a game, as they declare it on their profile (maintainer, 14 November
// 2026): Ligo looks nothing up elsewhere. Each game has its own kind of account and its own check.

/** R6: a Ubisoft name and, when known, the profileID. Valorant: a Riot ID. */
export const ACCOUNT_KINDS = ['ubisoft_profile', 'riot_id'] as const;
export type AccountKind = (typeof ACCOUNT_KINDS)[number];

export type AccountError = 'invalid_name' | 'invalid_profile_id' | 'invalid_riot_id';

/** What the player typed: the name shown in game, and a separate ID where the game has one. */
export interface AccountInput {
  name: string;
  accountId: string | null;
}

/** The account as stored: `game_account.display_name` and `external_id` (null while unknown). */
export interface Account {
  displayName: string;
  externalId: string | null;
}

export type AccountCheck =
  { ok: true; value: Account } | { ok: false; errors: FieldErrors<AccountError> };
