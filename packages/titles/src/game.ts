// Types only from @ligo/core: the replay uploader bundles this package for the browser.
import type { GameScoreSettings, VetoFormat } from '@ligo/core';
import type { AccountCheck, AccountInput, AccountKind } from './account.ts';
import { checkUbisoftAccount } from './r6/account.ts';
import { R6_MAPS } from './r6/maps.ts';
import { R6_RANKS } from './r6/ranks.ts';
import { R6_GAME_SCORE } from './r6/ruleset.ts';
import { R6_PLAYERS_PER_SIDE } from './r6/stats.ts';
import type { Title } from './titles.ts';
import { checkRiotId } from './valorant/account.ts';
import { VALORANT_RANKS } from './valorant/ranks.ts';
import { VALORANT_GAME_SCORE, VALORANT_VETO_FORMATS } from './valorant/ruleset.ts';

// What each game has (design doc section 12, "Adding a title"). Pages, forms and a new
// competition's defaults read this instead of R6's constants, so a second game needs no page of
// its own. A game Ligo hosts no league for has none.

export interface GameInfo {
  title: Title;
  /** Players of each side in a game. */
  playersPerSide: number;
  account: AccountKind;
  checkAccount: (input: AccountInput) => AccountCheck;
  /** The ranks a player declares, lowest first. */
  ranks: readonly string[];
  /** How a map is won, the default of a new competition. */
  gameScore: GameScoreSettings;
  /** Replays exist and Ligo has their parser. */
  hasReplays: boolean;
  /** The picker of a map also picks its overtime side (R6); in Valorant, overtime alternates. */
  overtimeSideChoice: boolean;
  /**
   * The ban and pick sequences by best-of, the default of a new competition; null for core's own
   * default (`DEFAULT_VETO`, the BLAST R6 sequences).
   */
  veto: Readonly<Record<string, VetoFormat>> | null;
  /** The maps whose picture the server ships, which the Ligo admin can add in one step. */
  knownMaps: readonly string[];
}

const R6: GameInfo = {
  title: 'r6',
  playersPerSide: R6_PLAYERS_PER_SIDE,
  account: 'ubisoft_profile',
  checkAccount: checkUbisoftAccount,
  ranks: R6_RANKS,
  gameScore: R6_GAME_SCORE,
  hasReplays: true,
  overtimeSideChoice: true,
  veto: null,
  knownMaps: R6_MAPS,
};

const VALORANT: GameInfo = {
  title: 'valorant',
  playersPerSide: 5,
  account: 'riot_id',
  checkAccount: checkRiotId,
  ranks: VALORANT_RANKS,
  gameScore: VALORANT_GAME_SCORE,
  hasReplays: false,
  overtimeSideChoice: false,
  veto: VALORANT_VETO_FORMATS,
  knownMaps: [],
};

/** The games Ligo hosts leagues for, in the order pages list them. */
export const GAMES: readonly GameInfo[] = [R6, VALORANT];

/** What a game has, or null for a game Ligo hosts no league for yet. */
export function gameInfo(title: Title): GameInfo | null {
  return GAMES.find((game) => game.title === title) ?? null;
}
