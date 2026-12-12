import type { MossSettings } from './settings.ts';

// MOSS files before validation (design doc section 4; M-47, maintainer 20 and 24 November 2026).
// Who owes one is a league setting (`moss.players_from`): by default the players each team
// announced for the match, its roster's starters until it announces any; or, where replays are
// required, the players the match's recordings show, by game account. Each of them sends one
// MOSS file, and only they may: nobody else of the team can upload a stand-in. A side with fewer
// players than a team cannot be checked yet, and a player of the replays Ligo does not know
// cannot send a file, which leaves the decision to staff.

type Side = 'a' | 'b';

export interface MossPlayer {
  /** The game account the replays show (Ubisoft profile ID for R6); null from a lineup. */
  account: string | null;
  /** The name in the replays, or the Ligo player's. */
  name: string;
  /** The Ligo player of the account; null when Ligo knows no one with it. */
  playerId: number | null;
  hasFile: boolean;
}

export type MossSides = Record<Side, readonly MossPlayer[]>;

export type MossGap =
  /** The side shows fewer players than a team: its files cannot be checked yet. */
  | { kind: 'too_few_players'; side: Side; seen: number }
  | { kind: 'missing'; side: Side; account: string | null; name: string; playerId: number }
  /** Nobody on Ligo has this account, so nobody can send the file: staff decide. */
  | { kind: 'unknown_player'; side: Side; account: string | null; name: string }
  /** Slot mode: this slot of the side has no file yet. */
  | { kind: 'missing_slot'; side: Side; slot: number };

/** What keeps the match's MOSS files from being complete; none when every file is there. */
export function mossGaps(input: { sides: MossSides; teamSize: number }): MossGap[] {
  const gaps: MossGap[] = [];
  for (const side of ['a', 'b'] as const) {
    const players = input.sides[side];
    if (players.length < input.teamSize) {
      gaps.push({ kind: 'too_few_players', side, seen: players.length });
      continue;
    }
    for (const { account, name, playerId, hasFile } of players) {
      if (hasFile) continue;
      gaps.push(
        playerId === null
          ? { kind: 'unknown_player', side, account, name }
          : { kind: 'missing', side, account, name, playerId },
      );
    }
  }
  return gaps;
}

/** The side a player's MOSS file is for, when the replays show them; null for anyone else. */
export function mossSideOf(sides: MossSides, playerId: number): Side | null {
  if (sides.a.some((p) => p.playerId === playerId)) return 'a';
  if (sides.b.some((p) => p.playerId === playerId)) return 'b';
  return null;
}

// Slot mode (season setting `moss_files: 'slots'`; maintainer, 2 December 2026, Season 3's cup):
// many players are not on Ligo yet, so each side owes as many MOSS files as a team has players,
// tied to no one, in numbered slots. The only check is that they are all different files.

/** A MOSS file kept in a slot: its side, its slot (from 1), and its SHA-256. */
export interface MossSlotFile {
  side: Side;
  slot: number;
  sha256: string;
}

/** The empty slots of each side, `slots` per side; none once every slot has a file. */
export function mossSlotGaps(files: readonly MossSlotFile[], slots: number): MossGap[] {
  const gaps: MossGap[] = [];
  for (const side of ['a', 'b'] as const) {
    for (let slot = 1; slot <= slots; slot += 1) {
      if (!files.some((file) => file.side === side && file.slot === slot)) {
        gaps.push({ kind: 'missing_slot', side, slot });
      }
    }
  }
  return gaps;
}

/**
 * Whether the file is already in another slot of the match, on either side: the same file twice
 * proves nothing. Sending a slot's own file again only replaces it.
 */
export function isDuplicateMoss(files: readonly MossSlotFile[], upload: MossSlotFile): boolean {
  return files.some(
    (file) =>
      file.sha256 === upload.sha256 && !(file.side === upload.side && file.slot === upload.slot),
  );
}

const HOUR_MS = 3_600_000;

/** What the bot already did about a match's missing MOSS files (M-66). */
export interface MossReminderState {
  /** When the result was reported; null for one reported before report times were kept. */
  reportedAt: number | null;
  reminders: number;
  remindedAt: number | null;
  staffAlertedAt: number | null;
}

type ReminderSettings = Pick<
  MossSettings,
  'remind_after_hours' | 'remind_every_hours' | 'reminders_max' | 'remind_older_results'
>;

/**
 * When the next reminder of missing MOSS files is due, or null when no other is sent: the first
 * `remind_after_hours` after the report, the next ones every `remind_every_hours`, at most
 * `reminders_max`. A result with no report time is reminded at once only if the league asks.
 */
export function nextMossReminderAt(
  state: MossReminderState,
  settings: ReminderSettings,
): number | null {
  if (state.reminders >= settings.reminders_max) return null;
  if (state.reminders > 0 && state.remindedAt !== null) {
    return state.remindedAt + settings.remind_every_hours * HOUR_MS;
  }
  if (state.reportedAt === null) return settings.remind_older_results ? 0 : null;
  return state.reportedAt + settings.remind_after_hours * HOUR_MS;
}

/**
 * When staff hear that files are still missing (always, maintainer 12 December 2026), or null:
 * once, one interval after the last reminder, or after the report when the league sends none.
 */
export function mossStaffAlertAt(
  state: MossReminderState,
  settings: ReminderSettings,
): number | null {
  if (state.staffAlertedAt !== null) return null;
  if (state.reminders < settings.reminders_max) return null;
  const from = state.remindedAt ?? state.reportedAt;
  return from === null ? null : from + settings.remind_every_hours * HOUR_MS;
}
