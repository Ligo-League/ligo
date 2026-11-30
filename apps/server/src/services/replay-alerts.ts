import { listLeagueMatches, listPendingReplayAlerts, type Db, type LeagueMatch } from '@ligo/db';
import { queueOf } from './job-alerts.ts';

// What the replays tell league staff (5-11): the worker writes each alert once, the server's
// clock posts them in the league's staff queue, one message per match, with the link to the
// match's replay review page.

export type PendingReplayAlert = ReturnType<typeof listPendingReplayAlerts>[number];

export interface ReplayAlertGroup {
  match: LeagueMatch | null;
  matchId: number;
  /** The league's staff queue, or null when it has none. */
  queueChannelId: string | null;
  alerts: PendingReplayAlert[];
}

export function pendingReplayAlerts(db: Pick<Db, 'select'>): ReplayAlertGroup[] {
  const groups = new Map<number, ReplayAlertGroup>();
  for (const alert of listPendingReplayAlerts(db)) {
    let group = groups.get(alert.matchId);
    if (!group) {
      group = {
        match: listLeagueMatches(db, { matchId: alert.matchId })[0] ?? null,
        matchId: alert.matchId,
        queueChannelId: queueOf(db, alert.matchId),
        alerts: [],
      };
      groups.set(alert.matchId, group);
    }
    group.alerts.push(alert);
  }
  return [...groups.values()];
}
