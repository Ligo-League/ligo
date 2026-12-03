import { handoverCommand, rosterAddCommand, rosterRemoveCommand } from './handover.ts';
import { helpCommand } from './help.ts';
import { leagueCommand } from './league.ts';
import { matchCommand } from './match.ts';
import { pingCommand } from './ping.ts';
import { registerCommand } from './register.ts';
import { standingsCommand } from './standings.ts';
import type { Command } from './types.ts';

/** Every slash command the bot registers and answers. */
export const commands: readonly Command[] = [
  pingCommand,
  standingsCommand,
  matchCommand,
  leagueCommand,
  registerCommand,
  helpCommand,
  // Temporary, Season 3's handover only: removed for Season 4.
  handoverCommand,
  rosterAddCommand,
  rosterRemoveCommand,
];
