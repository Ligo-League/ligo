// Linking a match's game accounts to its players (design doc section 8; M-64). R6 players are
// identified by their Ubisoft profileID, which most never declare: staff, or the teams, link each
// account the replays show, once. These only prepare that choice. A name is a suggestion, never an identity.

/**
 * The accounts that played together, as two groups, from each file's two sides in order. Sides
 * swap from one lobby to the next, so a file joins the groups its known accounts are in.
 */
export function accountGroups(
  files: readonly (readonly [readonly string[], readonly string[]])[],
): Map<string, 0 | 1> {
  const groups = new Map<string, 0 | 1>();
  for (const sides of files) {
    let same = 0;
    let swapped = 0;
    for (const index of [0, 1] as const) {
      for (const account of sides[index]) {
        const group = groups.get(account);
        if (group === index) same += 1;
        else if (group !== undefined) swapped += 1;
      }
    }
    for (const index of [0, 1] as const) {
      const group = swapped > same ? (index === 0 ? 1 : 0) : index;
      for (const account of sides[index]) {
        if (!groups.has(account)) groups.set(account, group);
      }
    }
  }
  return groups;
}

type Side = 'a' | 'b';

/**
 * The match's team each group of `accountGroups` is, by the players already linked: most of one
 * team's. One group known is enough, the other being its opponent; null for both otherwise.
 */
export function groupTeams(
  accounts: readonly { group: 0 | 1; side: Side | null }[],
): [Side | null, Side | null] {
  const teamOf = (group: 0 | 1): Side | null => {
    const count = { a: 0, b: 0 };
    for (const row of accounts) if (row.group === group && row.side) count[row.side] += 1;
    return count.a === count.b ? null : count.a > count.b ? 'a' : 'b';
  };
  const other = (side: Side | null) => (side === null ? null : side === 'a' ? 'b' : 'a');
  const known = [teamOf(0), teamOf(1)] as const;
  const teams: [Side | null, Side | null] = [
    known[0] ?? other(known[1]),
    known[1] ?? other(known[0]),
  ];
  return teams[0] === teams[1] ? [null, null] : teams;
}

const exact = (name: string) => name.trim().toLowerCase();
/** The name without a team tag at its end: `wnz.Fate` → `wnz`; empty when too little is left. */
const untagged = (name: string) => {
  const base = exact(name)
    .replace(/[._-]+$/, '')
    .replace(/[._-][a-z0-9]{1,10}$/, '');
  return base.length < 3 ? '' : base;
};

/**
 * The player each account most likely is, by name: the exact name first, then without a team
 * tag. Only when one player and one account fit each other.
 */
export function suggestLinks(
  accounts: readonly { account: string; name: string }[],
  players: readonly { playerId: number; names: readonly string[] }[],
): Map<string, number> {
  const found = new Map<string, number>();
  for (const key of [exact, untagged]) {
    const taken = new Set(found.values());
    const candidates = accounts
      .filter((entry) => !found.has(entry.account))
      .map((entry) => {
        const name = key(entry.name);
        return {
          account: entry.account,
          players: players.filter(
            (player) =>
              name !== '' &&
              !taken.has(player.playerId) &&
              player.names.some((other) => key(other) === name),
          ),
        };
      });
    for (const { account, players: fits } of candidates) {
      const [player] = fits;
      if (!player || fits.length > 1) continue;
      const rivals = candidates.filter((c) => c.players.includes(player));
      if (rivals.length === 1) found.set(account, player.playerId);
    }
  }
  return found;
}
