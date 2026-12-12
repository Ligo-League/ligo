import type { FieldErrors } from '@ligo/core';
import type { AccountCheck, AccountError, AccountInput } from '../account.ts';

// Ubisoft names: letters, digits, dots, dashes and underscores, without spaces. The bounds are
// loose on purpose: a name Ligo refuses is a player who cannot register.
const UBISOFT_NAME = /^[A-Za-z0-9._-]{3,20}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/**
 * An R6 account: the Ubisoft name, and the profileID when the player has it (Ubisoft Connect
 * shows it). A replay confirms the profileID later (M-23). Name trimmed, profileID in lower case.
 */
export function checkUbisoftAccount(input: AccountInput): AccountCheck {
  const errors: FieldErrors<AccountError> = [];
  const displayName = input.name.trim();
  if (!UBISOFT_NAME.test(displayName)) errors.push({ field: 'name', error: 'invalid_name' });
  const externalId = input.accountId?.trim().toLowerCase() || null;
  if (externalId !== null && !UUID.test(externalId)) {
    errors.push({ field: 'accountId', error: 'invalid_profile_id' });
  }
  return errors.length > 0
    ? { ok: false, errors }
    : { ok: true, value: { displayName, externalId } };
}
