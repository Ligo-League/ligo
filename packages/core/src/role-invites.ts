// TEMPORARY, Season 3 only (M-52, maintainer, 1 December 2026). Season 3's teams were loaded by
// Ligo, and their players are known only from the hand-made team roles of LFR's server. When
// staff link such a role to a roster, its holders are invited to the roster's lineup of the
// season: each accepts or declines, so nobody joins a team without saying so (M-33). Until they
// answer they keep the role, since the reconciler would take it from anyone not in the lineup.
// To be removed for Season 4, with `/handover` and `/roster-add`.

/** A member of the server, as the bot sees it. */
export interface RoleHolder {
  id: string;
  displayName: string;
  bot: boolean;
  roleIds: readonly string[];
}

/** Why a holder of the role is not invited. */
export type RoleInviteSkip =
  'bot' | 'league_staff' | 'in_lineup' | 'other_lineup' | 'official' | 'invited' | 'declined';

export interface RoleInviteTargets {
  invite: { discordUserId: string; displayName: string }[];
  skipped: { discordUserId: string; displayName: string; reason: RoleInviteSkip }[];
}

/**
 * Who to invite among the holders of a team's role: everyone but bots, league staff (who may not
 * play in a competition they staff), the roster's lineup already, players of another roster's
 * lineup of the same season (one roster per competition, O-29), the roster's officials, who hold
 * the role without playing (maintainer, 3 December 2026), and anyone who already declined this
 * roster's invitation in the season or still has one open, so inviting the holders again asks
 * nobody twice. Sorted by name.
 */
export function roleInviteTargets(input: {
  roleId: string;
  members: readonly RoleHolder[];
  /** The league's staff role and its divisions'. */
  staffRoleIds: readonly string[];
  /** Discord IDs of the roster's lineup of the season. */
  inLineup: ReadonlySet<string>;
  /** Discord IDs of other rosters' lineups of the same season. */
  inOtherLineup: ReadonlySet<string>;
  /** Discord IDs of the roster's officials, who keep the role without joining the lineup. */
  officials: ReadonlySet<string>;
  /** Discord IDs of those who declined this roster's invitation in the season. */
  declined?: ReadonlySet<string>;
  /** Discord IDs of those whose invitation to this roster in the season is still open. */
  invited?: ReadonlySet<string>;
}): RoleInviteTargets {
  const staff = new Set(input.staffRoleIds);
  const targets: RoleInviteTargets = { invite: [], skipped: [] };
  const byName = (a: { displayName: string }, b: { displayName: string }) =>
    a.displayName.localeCompare(b.displayName);
  for (const member of [...input.members].sort(byName)) {
    if (!member.roleIds.includes(input.roleId)) continue;
    const who = { discordUserId: member.id, displayName: member.displayName };
    const reason: RoleInviteSkip | null = member.bot
      ? 'bot'
      : member.roleIds.some((id) => staff.has(id))
        ? 'league_staff'
        : input.inLineup.has(member.id)
          ? 'in_lineup'
          : input.inOtherLineup.has(member.id)
            ? 'other_lineup'
            : input.officials.has(member.id)
              ? 'official'
              : input.invited?.has(member.id)
                ? 'invited'
                : input.declined?.has(member.id)
                  ? 'declined'
                  : null;
    if (reason === null) targets.invite.push(who);
    else targets.skipped.push({ ...who, reason });
  }
  return targets;
}

export type RoleInviteStatus = 'pending' | 'accepted' | 'declined' | 'cancelled';

/** An invitation's state now: a pending one past its date has expired. */
export function roleInviteState(
  invite: { status: RoleInviteStatus; expiresAt: number },
  now: number,
): RoleInviteStatus | 'expired' {
  return invite.status === 'pending' && now >= invite.expiresAt ? 'expired' : invite.status;
}
