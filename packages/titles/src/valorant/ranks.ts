// Valorant's competitive tiers, lowest first, as a player declares theirs on their profile, like
// R6's (maintainer, 14 November 2026: Ligo looks nothing up). Divisions inside a tier (Gold 1,
// Gold 2…) are left out: the tier is what a league reads.
export const VALORANT_RANKS = [
  'unranked',
  'iron',
  'bronze',
  'silver',
  'gold',
  'platinum',
  'diamond',
  'ascendant',
  'immortal',
  'radiant',
] as const;
export type ValorantRank = (typeof VALORANT_RANKS)[number];
