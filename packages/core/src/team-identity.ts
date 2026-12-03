import { checkRosterDetails, type FieldErrors, type RosterDetailsError } from './registration.ts';

// A team changing its own name, tag or colours on its settings page (maintainer,
// 3 December 2026): no approval, in a competition too, but a league may space renames out
// (`team_identity.rename_cooldown_days`). The rules on each field are registration's.

const DAY_MS = 24 * 60 * 60 * 1000;

export interface TeamIdentity {
  name: string;
  tag: string;
  /** `#RRGGBB`, the first one the main colour; null for the club's. */
  colors: readonly string[] | null;
}

export type IdentityError = RosterDetailsError | 'rename_cooldown';

export type IdentityReply =
  | {
      ok: true;
      value: TeamIdentity;
      /** The name or the tag changes: the slug, the Discord role and the cooldown follow. */
      renames: boolean;
      changed: boolean;
    }
  | {
      ok: false;
      errors: FieldErrors<IdentityError>;
      /** With `rename_cooldown`: the first moment a rename is accepted again. */
      renameFrom?: number;
    };

const sameColors = (a: readonly string[] | null, b: readonly string[] | null) =>
  a === null || b === null
    ? a === b
    : a.length === b.length && a.every((color, index) => color === b[index]);

/**
 * The new details, tidied, or why they are refused. `renamedAt` is the team's last change of
 * name or tag, null when it never had one.
 */
export function checkIdentityChange(
  current: TeamIdentity,
  input: TeamIdentity,
  rules: { cooldownDays: number; renamedAt: number | null; now: number },
): IdentityReply {
  const checked = checkRosterDetails({
    rosterName: input.name,
    tag: input.tag,
    // No colours of its own is allowed here, unlike at registration: the club's stand in.
    colors: input.colors ?? [],
  });
  if (!checked.ok) {
    const errors = checked.errors
      .filter((error) => !(input.colors === null && error.field === 'colors'))
      .map((error) => (error.field === 'rosterName' ? { ...error, field: 'name' } : error));
    if (errors.length > 0) return { ok: false, errors };
  }
  const value: TeamIdentity = {
    name: input.name.trim(),
    tag: input.tag.trim().toUpperCase(),
    colors: input.colors === null ? null : input.colors.map((color) => color.trim().toUpperCase()),
  };
  const renames = value.name !== current.name || value.tag !== current.tag;
  if (renames && rules.cooldownDays > 0 && rules.renamedAt !== null) {
    const renameFrom = rules.renamedAt + rules.cooldownDays * DAY_MS;
    if (rules.now < renameFrom) {
      return { ok: false, errors: [{ field: 'name', error: 'rename_cooldown' }], renameFrom };
    }
  }
  return {
    ok: true,
    value,
    renames,
    changed: renames || !sameColors(value.colors, current.colors),
  };
}
