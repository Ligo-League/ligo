import { asc, eq, isNull } from 'drizzle-orm';
import type { Db, Tx } from '../client.ts';
import type { ReplayAlertDetails } from '../json.ts';
import * as schema from '../schema/index.ts';
import type { REPLAY_ALERT_KINDS } from '../schema/enums.ts';

// Replay alerts (5-11): the worker writes them, the server's clock posts them. An alert already
// written for its match and key is kept as it was, so a stitch run again posts nothing new.

const { replayAlert } = schema;

export type ReplayAlertKind = (typeof REPLAY_ALERT_KINDS)[number];

export interface NewReplayAlert {
  matchId: number;
  key: string;
  kind: ReplayAlertKind;
  details: ReplayAlertDetails;
}

export function addReplayAlert(db: Db | Tx, alert: NewReplayAlert, now: number): void {
  db.insert(replayAlert)
    .values({
      matchId: alert.matchId,
      key: alert.key,
      kind: alert.kind,
      detailsJson: alert.details,
      createdAt: now,
    })
    .onConflictDoNothing()
    .run();
}

/** Alerts not posted yet, oldest first. */
export function listPendingReplayAlerts(db: Pick<Db, 'select'>) {
  return db
    .select()
    .from(replayAlert)
    .where(isNull(replayAlert.alertedAt))
    .orderBy(asc(replayAlert.id))
    .all();
}

export function markReplayAlerted(db: Db, id: number, now: number): void {
  db.update(replayAlert).set({ alertedAt: now }).where(eq(replayAlert.id, id)).run();
}
