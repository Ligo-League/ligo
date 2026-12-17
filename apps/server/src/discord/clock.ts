import { markJobAlerted, markReplayAlerted, type Db } from '@ligo/db';
import { t, type Locale } from '../i18n/index.ts';
import { randomInt } from 'node:crypto';
import { pendingJobAlerts } from '../services/job-alerts.ts';
import { pendingReplayAlerts } from '../services/replay-alerts.ts';
import { replayAlertMessage } from './replay-alert-text.ts';
import { recordQueuePost } from '../services/queue-posts.ts';
import { runRequestTick } from '../services/requests.ts';
import { runSchedulingTick } from '../services/scheduling.ts';
import { runVetoTick } from '../services/veto.ts';
import { vetoMessage } from './veto-message.ts';
import type { DiscordGateway } from './gateway.ts';
import { discordTime, matchFixture, mention, storedLine } from './match-text.ts';
import { announceWithCard, cardDrawn, drawCard } from './match-card.ts';
import { openCardPosts, setCardDrawn } from '../services/card-posts.ts';
import { matchCardFacts } from '../services/match-card.ts';
import type { EvidenceStore } from '../assets/evidence-store.ts';
import type { AssetStore } from '../assets/store.ts';
import type { ObjectStore } from '@ligo/storage';
import { deleteDueMoss } from '../services/moss-retention.ts';
import { runMossReminderTick } from '../services/moss-reminders.ts';
import { mossReminderMessage, mossStaffAlertMessage } from './moss-reminder-text.ts';
import { deleteDueRawReplays } from '../services/replay-retention.ts';
import { validateCompleted, type CompletedValidation } from '../services/complete-validation.ts';
import { postLink, requestQueueMessage } from './request-text.ts';
import { patchNotesTick, type PatchNotesDeps } from './patch-note-posts.ts';
import type { ErrorLogger } from './router.ts';

// The bot's clock: what happens because time passed, not because someone clicked. Each tick reads
// the database again, so a missed tick only delays the work, and a second one finds it done.

export interface ClockDeps {
  db: Db;
  gateway: DiscordGateway;
  logger: ErrorLogger;
  locale: Locale;
  /** The website's address, for the links in the bot's posts. */
  publicUrl: URL;
  now(): number;
  /** Where MOSS files are kept, to delete them when their time is up; none, nothing deleted. */
  objects?: ObjectStore;
  /** Logos for the result card of a result validated by the clock; none by default. */
  assets?: AssetStore;
  /** The maps' uploaded pictures for the same card; without it, those the server ships. */
  evidence?: EvidenceStore;
  /** A whole number from 0 to `below` − 1, for a veto step that ran out; crypto by default. */
  random?: (below: number) => number;
  /** Ligo's patch notes to post; none by default. */
  patchNotes?: PatchNotesDeps['patchNotes'];
}

/** One tick: deadlines first, then veto steps out of time, then reminders. Never throws. */
export async function tick(deps: ClockDeps): Promise<void> {
  await scheduleTick(deps);
  await vetoTick(deps);
  await requestTick(deps);
  await jobAlertTick(deps);
  await replayAlertTick(deps);
  await mossReminderTick(deps);
  await completionTick(deps);
  await cardRedrawTick(deps);
  await mossRetentionTick(deps);
  await patchNotesTick(deps);
}

/**
 * MOSS files whose time is up (season closed, or the league's retention), and raw replays past
 * their seasons: deleted.
 */
async function mossRetentionTick(deps: ClockDeps): Promise<void> {
  if (!deps.objects) return;
  try {
    await deleteDueMoss(deps.db, deps.objects, deps.now(), (details) => {
      deps.logger.error(details, 'A MOSS file could not be deleted; tried again next tick');
    });
  } catch (error) {
    deps.logger.error({ err: error }, 'MOSS retention tick failed');
  }
  // Raw replays kept their seasons (design doc section 8): their readings and stats stay.
  try {
    await deleteDueRawReplays(deps.db, deps.objects, deps.now(), (details) => {
      deps.logger.error(details, 'A raw replay could not be deleted; tried again next tick');
    });
  } catch (error) {
    deps.logger.error({ err: error }, 'Raw replay retention tick failed');
  }
}

/**
 * Result pictures whose stats changed since they were posted (replays stitched, a stat sheet
 * saved or confirmed): drawn again, and each post edited with the new picture. A post Discord
 * refuses (deleted, out of reach) is not tried again until the stats change once more.
 */
async function cardRedrawTick(deps: ClockDeps): Promise<void> {
  let posts: ReturnType<typeof openCardPosts>;
  try {
    posts = openCardPosts(deps.db);
  } catch (error) {
    deps.logger.error({ err: error }, 'Card redraw tick failed');
    return;
  }
  const context = { ...deps, assets: deps.assets ?? NO_LOGOS };
  const drawnNow = new Map<number, string | null>();
  for (const post of posts) {
    let drawn = drawnNow.get(post.matchId);
    if (drawn === undefined) {
      const facts = matchCardFacts(deps.db, post.matchId);
      drawn = facts ? cardDrawn(facts) : null;
      drawnNow.set(post.matchId, drawn);
    }
    if (drawn === null || drawn === post.drawn) continue;
    const card = await drawCard(context, post.matchId, 'result');
    if (!card) continue;
    try {
      await deps.gateway.editMessage(post.channelId, post.messageId, {
        content: post.content,
        files: [card.file],
      });
    } catch (error) {
      deps.logger.error({ err: error, matchId: post.matchId }, 'Could not redraw a result card');
    }
    setCardDrawn(deps.db, post.id, card.drawn);
  }
}

/** Logos are a bonus on the result card: without the store, the card has none. */
const NO_LOGOS: AssetStore = {
  read: () => Promise.resolve(null),
  write: () => Promise.reject(new Error('No asset store on this clock')),
};

/**
 * Confirmed results that waited for MOSS files and have them all now: validated, the staff
 * queue's posts say so, and the result is announced as a confirmation's would be.
 */
async function completionTick(deps: ClockDeps): Promise<void> {
  const { locale } = deps;
  let done: CompletedValidation[];
  try {
    done = validateCompleted(deps.db, deps.now());
  } catch (error) {
    deps.logger.error({ err: error }, 'Completion tick failed');
    return;
  }
  const context = { ...deps, assets: deps.assets ?? NO_LOGOS };
  for (const completed of done) {
    const line = storedLine(locale, completed.match);
    for (const post of completed.posts) {
      try {
        await deps.gateway.editMessage(post.channelId, post.messageId, {
          content: t(locale, 'queue.validatedWhenComplete', { line }),
        });
      } catch {
        // A post deleted or out of reach only looks out of date: the result is stored.
      }
    }
    await announceWithCard(
      context,
      completed.resultsChannelId,
      { content: t(locale, 'result.announce', { line }) },
      completed.match.id,
      'result',
    );
  }
}

/**
 * Tells league staff, once, about each job the worker gave up on. A post Discord refused is
 * tried again on the next tick; a league without a staff queue gets a log line instead.
 */
async function jobAlertTick(deps: ClockDeps): Promise<void> {
  let alerts: ReturnType<typeof pendingJobAlerts>;
  try {
    alerts = pendingJobAlerts(deps.db);
  } catch (error) {
    deps.logger.error({ err: error }, 'Job alert tick failed');
    return;
  }
  for (const alert of alerts) {
    if (alert.queueChannelId === null || alert.matchId === null) {
      deps.logger.error(
        { jobId: alert.jobId, kind: alert.kind, matchId: alert.matchId },
        'A job failed and the league has no staff queue',
      );
      markJobAlerted(deps.db, alert.jobId, deps.now());
      continue;
    }
    try {
      await deps.gateway.postMessage(alert.queueChannelId, {
        content: t(deps.locale, 'job.failed', {
          task: t(deps.locale, `job.kind.${alert.kind}`),
          link: new URL(`/matches/${String(alert.matchId)}`, deps.publicUrl).href,
          error: (alert.error ?? '').slice(0, 300),
        }),
      });
      markJobAlerted(deps.db, alert.jobId, deps.now());
    } catch (error) {
      deps.logger.error({ err: error, jobId: alert.jobId }, 'Could not post a job alert');
    }
  }
}

/**
 * Tells league staff what the replays found (5-11), once per alert, one message per match. As
 * for failed jobs, a refused post is tried again on the next tick.
 */
async function replayAlertTick(deps: ClockDeps): Promise<void> {
  let groups: ReturnType<typeof pendingReplayAlerts>;
  try {
    groups = pendingReplayAlerts(deps.db);
  } catch (error) {
    deps.logger.error({ err: error }, 'Replay alert tick failed');
    return;
  }
  for (const group of groups) {
    const done = () => {
      for (const alert of group.alerts) markReplayAlerted(deps.db, alert.id, deps.now());
    };
    if (group.queueChannelId === null || group.match === null) {
      deps.logger.error(
        { matchId: group.matchId, alerts: group.alerts.map((alert) => alert.kind) },
        'Replay alerts and the league has no staff queue',
      );
      done();
      continue;
    }
    try {
      await deps.gateway.postMessage(group.queueChannelId, {
        content: replayAlertMessage(deps.locale, group.match, group.alerts, deps.publicUrl),
      });
      done();
    } catch (error) {
      deps.logger.error({ err: error, matchId: group.matchId }, 'Could not post replay alerts');
    }
  }
}

/**
 * Reminds the players whose MOSS files are missing, in the match's channel, and tells league
 * staff once after the last reminder (M-66). Each is marked as sent before it is posted: a post
 * Discord refuses is logged, not tried again, and the website still shows what is missing.
 */
async function mossReminderTick(deps: ClockDeps): Promise<void> {
  let due: ReturnType<typeof runMossReminderTick>;
  try {
    due = runMossReminderTick(deps.db, deps.now());
  } catch (error) {
    deps.logger.error({ err: error }, 'MOSS reminder tick failed');
    return;
  }
  for (const post of due.reminders) {
    if (post.channelId === null) continue;
    try {
      await deps.gateway.postMessage(
        post.channelId,
        mossReminderMessage(deps.locale, post, deps.publicUrl),
      );
    } catch (error) {
      deps.logger.error({ err: error, matchId: post.match.id }, 'Could not post a MOSS reminder');
    }
  }
  for (const post of due.staffAlerts) {
    try {
      await deps.gateway.postMessage(
        post.queueChannelId,
        mossStaffAlertMessage(deps.locale, post, deps.publicUrl),
      );
    } catch (error) {
      deps.logger.error({ err: error, matchId: post.match.id }, 'Could not post a MOSS staff line');
    }
  }
}

/**
 * Reminds league staff of team requests about to pass their deadline, pinging the staff role.
 * A request whose post never reached the queue is posted again with its buttons.
 */
async function requestTick(deps: ClockDeps): Promise<void> {
  const { locale } = deps;
  let reminders: ReturnType<typeof runRequestTick>;
  try {
    reminders = runRequestTick(deps.db, deps.now());
  } catch (error) {
    deps.logger.error({ err: error }, 'Request tick failed');
    return;
  }
  for (const reminder of reminders) {
    const { request, queueChannelId, staffRoleId } = reminder;
    try {
      let { post } = reminder;
      if (!post) {
        const posted = await deps.gateway.postMessage(
          queueChannelId,
          requestQueueMessage(locale, request),
        );
        post = { channelId: queueChannelId, messageId: posted.messageId };
        recordQueuePost(deps.db, { entity: 'request', entityId: request.id }, post, deps.now());
      }
      await deps.gateway.postMessage(queueChannelId, {
        content: t(locale, 'request.reminder', {
          role: `<@&${staffRoleId}>`,
          id: request.id,
          team: request.team.name,
          deadline: discordTime(request.deadline ?? request.requestedAt, 'R'),
          link: postLink(reminder.guildId, post),
        }),
        mentionRoleIds: [staffRoleId],
      });
    } catch (error) {
      // The reminder is marked as sent; the request still shows in `/team requests`.
      deps.logger.error({ err: error, requestId: request.id }, 'Could not post a reminder');
    }
  }
}

/** Plays the veto steps whose time ran out and updates their messages. */
async function vetoTick(deps: ClockDeps): Promise<void> {
  let views: ReturnType<typeof runVetoTick>;
  try {
    views = runVetoTick(deps.db, deps.now(), deps.random ?? ((below) => randomInt(below)));
  } catch (error) {
    deps.logger.error({ err: error }, 'Veto tick failed');
    return;
  }
  for (const view of views) {
    if (view.channelId === null || view.messageId === null) continue;
    try {
      await deps.gateway.editMessage(
        view.channelId,
        view.messageId,
        vetoMessage(deps.locale, view, deps.publicUrl),
      );
    } catch (error) {
      // The step is stored; the next step or tick shows it.
      deps.logger.error({ err: error, matchId: view.match.id }, 'Could not update a veto');
    }
  }
}

/** Starts the extensions that are due and announces them. */
async function scheduleTick(deps: ClockDeps): Promise<void> {
  const { locale } = deps;
  let notices: ReturnType<typeof runSchedulingTick>;
  try {
    notices = runSchedulingTick(deps.db, deps.now());
  } catch (error) {
    deps.logger.error({ err: error }, 'Scheduling tick failed');
    return;
  }
  for (const notice of notices) {
    const content = t(locale, 'schedule.autoSlot', {
      fixture: matchFixture(locale, notice.match),
      when: discordTime(notice.at),
      // The extension ends at midnight: its last day is the one before.
      deadline: discordTime(notice.extensionEnd - 60_000, 'D'),
      mentions: notice.mentionUserIds.map(mention).join(' '),
    });
    for (const channelId of notice.channelIds) {
      try {
        await deps.gateway.postMessage(channelId, {
          content,
          mentionUserIds: notice.mentionUserIds,
        });
      } catch (error) {
        // The time is set and audited; only the notice is lost.
        deps.logger.error({ err: error, matchId: notice.match.id }, 'Could not post a notice');
      }
    }
  }
}

/** Runs `tick` every `intervalMs`, one at a time; returns a function that stops it. */
export function startClock(deps: ClockDeps, intervalMs: number): () => void {
  let running = false;
  const timer = setInterval(() => {
    if (running) return;
    running = true;
    void tick(deps).finally(() => {
      running = false;
    });
  }, intervalMs);
  return () => {
    clearInterval(timer);
  };
}
