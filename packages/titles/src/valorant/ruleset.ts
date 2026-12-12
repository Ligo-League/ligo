import type { GameScoreSettings, VetoFormat } from '@ligo/core';

/**
 * How a map of Valorant is won in competitive play: first to 13; at 12-12, overtime is played in
 * periods of 2 rounds until a team leads by 2, so a map ends 13-0 to 13-11, 14-12, 15-13 and so on.
 * This is the default a new Valorant competition starts from; a league may set its own.
 */
export const VALORANT_GAME_SCORE: GameScoreSettings = { win_at: 13, overtime_rounds: 2 };

/**
 * The map selection of the official Valorant circuit, for a pool of 7 maps (VCT Pacific - SEA
 * Opens 2027 Competition Ruleset, 10.10.5 to 10.10.7; LFV follows it, maintainer, 12 December
 * 2026). The better-placed team is team A (10.10.2). A picked map's side goes to the other team;
 * overtime swaps sides every round, so no one picks an overtime side.
 */
export const VALORANT_VETO_FORMATS: Record<'bo1' | 'bo3' | 'bo5', VetoFormat> = {
  // Six bans, the last map is played, team A picks its side.
  bo1: {
    sequence: ['A_ban', 'B_ban', 'A_ban', 'B_ban', 'A_ban', 'B_ban'],
    decider_side: 'team_a',
    overtime_side: false,
  },
  // Two bans, two picks, two bans; team A picks the decider's side.
  bo3: {
    sequence: ['A_ban', 'B_ban', 'A_pick', 'B_pick', 'A_ban', 'B_ban'],
    decider_side: 'team_a',
    overtime_side: false,
  },
  // Two bans, four picks; team B picks the decider's side.
  bo5: {
    sequence: ['A_ban', 'B_ban', 'A_pick', 'B_pick', 'A_pick', 'B_pick'],
    decider_side: 'team_b',
    overtime_side: false,
  },
};
