import { mossStaffAlertAt, nextMossReminderAt, type MossGap } from '@ligo/core';
import { listLeagueMatches, schema, type Db, type LeagueMatch } from '@ligo/db';
import { eq, inArray } from 'drizzle-orm';
import { queueOf } from './job-alerts.ts';
import { matchCaptains } from './match-captain.ts';
import { matchChannelOf } from './match-channels.ts';
import { mossCheck, mossSettings } from './moss.ts';
import { listTeamStaff } from './team-staff.ts';

// The bot's reminders of missing MOSS files (M-66, maintainer, 12 December 2026). A reported
// result whose files are missing is reminded in the match's own channel, never by private
// message: right after the report, then every few hours, a few times at most (league settings).
// After the last one, league staff hear of it once in their queue, always. Each tick reads the
// database again and marks what it returns in the same transaction, so nothing is posted twice.

type Side = 'a' | 'b';

/** Results that wait for something, so may wait for their MOSS files. */
const WAITING = ['reported', 'confirmed', 'disputed'] as const;

/** Who is named for one side whose files cannot be sent player by player. */
export interface MossSideNote {
  side: Side;
  team: string;
  /** `replays`: its replays are missing, which say who owes a file; `slots`: files missing. */
  reason: 'replays' | 'slots';
  /** Slot mode: how many files are missing. */
  missing: number;
  /** The Discord IDs of its captain and officials. */
  people: string[];
}

export interface MossReminderPost {
  match: LeagueMatch;
  /** The match's channel; null when it has none, and the reminder is only counted. */
  channelId: string | null;
  /** This reminder's number, from 1, and how many the league sends. */
  number: number;
  max: number;
  /** The Discord IDs of the players whose file is missing. */
  players: string[];
  sides: MossSideNote[];
  /** Players of the replays nobody on Ligo has: staff decide for them. */
  unknown: number;
}

export interface MossStaffAlertPost {
  match: LeagueMatch;
  queueChannelId: string;
  /** How many reminders were sent before. */
  reminders: number;
}

const discordIdsOf = (db: Pick<Db, 'select'>, playerIds: readonly number[]): string[] => {
  if (playerIds.length === 0) return [];
  return db
    .select({ id: schema.player.discordUserId })
    .from(schema.player)
    .where(inArray(schema.player.id, [...playerIds]))
    .all()
    .flatMap((row) => (row.id ? [row.id] : []));
};

/** A side's captain for the match and its owner and managers: those who send for the team. */
function sidePeople(db: Pick<Db, 'select'>, found: LeagueMatch, side: Side): string[] {
  const captains = matchCaptains(db, found)[side];
  const captain = captains.standIn ?? captains.usual;
  const officials = listTeamStaff(db, found[side].teamId)
    .filter((member) => member.role !== 'coach')
    .map((member) => member.playerId);
  const ids = discordIdsOf(db, [...(captain ? [captain.playerId] : []), ...officials]);
  return [...new Set(ids)];
}

function reminderOf(
  db: Pick<Db, 'select'>,
  found: LeagueMatch,
  gaps: readonly MossGap[],
  settings: { reminders_max: number; remind_missing_replays: boolean },
  number: number,
): MossReminderPost {
  const missing = gaps.flatMap((gap) => (gap.kind === 'missing' ? [gap.playerId] : []));
  const sides: MossSideNote[] = [];
  if (settings.remind_missing_replays) {
    for (const side of ['a', 'b'] as const) {
      const here = gaps.filter((gap) => gap.side === side);
      const reason = here.some((gap) => gap.kind === 'too_few_players')
        ? 'replays'
        : here.some((gap) => gap.kind === 'missing_slot')
          ? 'slots'
          : null;
      if (reason === null) continue;
      sides.push({
        side,
        team: found[side].name,
        reason,
        missing: here.filter((gap) => gap.kind === 'missing_slot').length,
        people: sidePeople(db, found, side),
      });
    }
  }
  return {
    match: found,
    channelId: matchChannelOf(db, found.id),
    number,
    max: settings.reminders_max,
    players: [...new Set(discordIdsOf(db, missing))],
    sides,
    unknown: gaps.filter((gap) => gap.kind === 'unknown_player').length,
  };
}

/**
 * The reminders and staff lines due now, each marked as sent: a second tick finds them done. A
 * match without a channel has its reminder counted all the same, so that its staff line comes on
 * time; a league without a staff queue gets its line once it chooses one.
 */
export function runMossReminderTick(
  db: Db,
  now: number,
): { reminders: MossReminderPost[]; staffAlerts: MossStaffAlertPost[] } {
  const { match } = schema;
  return db.transaction((tx) => {
    const reminders: MossReminderPost[] = [];
    const staffAlerts: MossStaffAlertPost[] = [];
    const rows = tx
      .select()
      .from(match)
      .where(inArray(match.status, [...WAITING]))
      .all();
    for (const row of rows) {
      const [found] = listLeagueMatches(tx, { matchId: row.id });
      if (!found) continue;
      const settings = mossSettings(tx, found);
      if (!settings?.required) continue;
      const check = mossCheck(tx, found);
      if (check.gaps.length === 0) continue;
      const state = {
        reportedAt: row.reportedAt,
        reminders: row.mossReminders,
        remindedAt: row.mossRemindedAt,
        staffAlertedAt: row.mossStaffAlertedAt,
      };
      const reminderAt = nextMossReminderAt(state, settings);
      if (reminderAt !== null && reminderAt <= now) {
        const number = row.mossReminders + 1;
        reminders.push(reminderOf(tx, found, check.gaps, settings, number));
        tx.update(match)
          .set({ mossReminders: number, mossRemindedAt: now })
          .where(eq(match.id, row.id))
          .run();
        continue;
      }
      const alertAt = mossStaffAlertAt(state, settings);
      if (alertAt === null || alertAt > now) continue;
      const queueChannelId = queueOf(tx, row.id);
      if (queueChannelId === null) continue;
      staffAlerts.push({ match: found, queueChannelId, reminders: row.mossReminders });
      tx.update(match).set({ mossStaffAlertedAt: now }).where(eq(match.id, row.id)).run();
    }
    return { reminders, staffAlerts };
  });
}
