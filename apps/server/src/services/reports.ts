import {
  nextMatchStatus,
  OTHER_DISPUTE_REASON,
  type DisputeReason,
  type GameScoreSettings,
  type MatchAction,
  type MatchActor,
} from '@ligo/core';
import {
  findGuildLeague,
  latestScoreEvidence,
  listLeagueMatches,
  schema,
  type Db,
  type GuildLeague,
  type LeagueMatch,
  type Tx,
} from '@ligo/db';
import { eq } from 'drizzle-orm';
import type { CommandFile, OutgoingMessage } from '../discord/commands/types.ts';
import type { EvidenceStore } from '../assets/evidence-store.ts';
import type { DiscordGateway } from '../discord/gateway.ts';
import { syncCup } from './cup.ts';
import {
  readMapNames,
  readScoreEntry,
  setGamesStatus,
  writeSeriesGames,
  type MapScore,
} from './series.ts';
import { evidenceKeyOf, imageTypeOf, keepEvidence } from './evidence.ts';
import { matchQuery } from './match-search.ts';
import { readWaiver, validationBlockers, type ValidationBlocker } from './validation-gates.ts';
import {
  actsFor,
  matchActorOf,
  matchRolesOf,
  requireStaff,
  sideOf,
  type Actor,
} from './permissions.ts';
import { resultsChannelFor } from './league-channels.ts';
import { matchPostChannel } from './match-channels.ts';
import { settleDisputes, type DisputeResolution } from './disputes.ts';
import { hasExcludedTeam } from './exclusions.ts';
import { ensurePlayer } from './players.ts';
import {
  openReportPosts,
  publicPostOf,
  type DisputeDetails,
  type OpenReportPosts,
} from './open-report.ts';
import { queuePostsOf, recordQueuePost, type PostRef } from './queue-posts.ts';
import { isAcceptableScreenshot, SCREENSHOT_MAX_BYTES, type Screenshot } from './results.ts';
import { teamMentions } from './team-staff.ts';
import { restitch } from './replay-uploads.ts';

const { auditLog, dispute: disputeTable, evidence, match } = schema;

type Side = 'a' | 'b';
const other = (side: Side): Side => (side === 'a' ? 'b' : 'a');

// `sideOf`: someone acting for both teams counts for side A; the other side is then theirs too,
// so they can still confirm. A club official acts for neither of two rosters of their club.

/** The side whose official reported the match's current result; null with no report. */
export function reportingSide(db: Pick<Db, 'select'>, found: LeagueMatch): Side | null {
  return found.reportedBy === null
    ? null
    : sideOf(matchRolesOf(db, found.reportedBy, found.seasonId), found);
}

/** The match of that ID if it belongs to the league of the server, else nothing. */
export function leagueMatch(
  db: Pick<Db, 'select'>,
  league: GuildLeague,
  matchId: number,
): LeagueMatch | undefined {
  const [found] = listLeagueMatches(db, { matchId });
  // A match of another league is treated as missing: nothing about it leaks.
  return found?.competitionId === league.competition.id ? found : undefined;
}

const scoreOf = (stored: LeagueMatch['game']) =>
  stored ? { scoreA: stored.scoreA, scoreB: stored.scoreB } : {};

// ---------------------------------------------------------------------------------------------
// A team reports

/** A screenshot uploaded on the website: the file's own bytes. */
export interface UploadedScreenshot {
  data: Uint8Array;
}

export interface ReportRequest {
  matchId: number;
  /** Rounds won by side A and side B of the match. */
  scoreA: number;
  scoreB: number;
  /**
   * A series' maps in order, each map's rounds (BO3, BO5): entered on the website, map by map.
   * The score above is then ignored and becomes the maps won.
   */
  maps?: readonly MapScore[] | null;
  /**
   * A best of 1's screenshot: attached in Discord (its address there), or uploaded on the website
   * (its bytes). Ignored in a series, which takes `screenshots`.
   */
  screenshot: Screenshot | UploadedScreenshot | null;
  /**
   * A series' screenshots, one per map played, in map order, uploaded on the website. Those of
   * maps not played are ignored.
   */
  screenshots?: readonly (UploadedScreenshot | null)[] | null;
  /**
   * A series' map names, in map order, for the maps played the veto did not name: required, from
   * the season's pool (`readMapNames`).
   */
  mapNames?: readonly (string | null)[] | null;
}

type AnyScreenshot = Screenshot | UploadedScreenshot;

const isUpload = (screenshot: AnyScreenshot): screenshot is UploadedScreenshot =>
  'data' in screenshot;

/**
 * The same checks wherever the screenshot comes from: an image of at most the size Discord
 * allows. An upload is judged by its own bytes, never by the name or type the browser gave.
 */
function acceptable(screenshot: AnyScreenshot): boolean {
  if (!isUpload(screenshot)) return isAcceptableScreenshot(screenshot);
  const { data } = screenshot;
  return data.length > 0 && data.length <= SCREENSHOT_MAX_BYTES && imageTypeOf(data) !== null;
}

export type ReportError =
  | 'not_linked'
  | 'no_team'
  | 'match_not_found'
  | 'not_your_match'
  | 'not_reportable'
  | 'team_excluded'
  | 'unsupported_series'
  | 'invalid_score'
  /** A series' maps that do not make a finished result. */
  | 'invalid_series'
  | 'screenshot_required'
  | 'invalid_screenshot'
  /** A series' map played without a name, where the veto named none. */
  | 'map_required'
  /** A map name outside the season's pool. */
  | 'unknown_map'
  | 'queue_not_set';

type ReportRefusal =
  | { ok: false; error: ReportError }
  | { ok: false; error: 'impossible_score'; rule: GameScoreSettings };

type ReportCheck =
  | ReportRefusal
  | {
      ok: true;
      league: GuildLeague;
      match: LeagueMatch;
      side: Side;
      /** Rounds in a best of 1, maps won in a series. */
      score: MapScore;
      /** A series' maps, in order; null in a best of 1. */
      maps: MapScore[] | null;
      /** The names given to the maps the veto did not name, in map order (`readMapNames`). */
      mapNames: (string | null)[];
      /** One per map played, in map order; a best of 1's one. */
      screenshots: AnyScreenshot[];
      queueChannelId: string;
    };

/**
 * Everything that can refuse a report, checked without writing: the command runs it before
 * announcing a public reply, and `reportResult` runs it again inside its transaction.
 */
export function checkReport(
  db: Pick<Db, 'select'>,
  actor: Actor,
  request: ReportRequest,
): ReportCheck {
  const league = actor.guildId === null ? undefined : findGuildLeague(db, actor.guildId);
  if (!league) return { ok: false, error: 'not_linked' };
  // Checked before the match: someone who manages no team needs to hear that, whatever they picked.
  if (matchActorOf(db, actor, league.season?.id ?? null).teams.length === 0) {
    return { ok: false, error: 'no_team' };
  }
  const found = leagueMatch(db, league, request.matchId);
  if (!found) return { ok: false, error: 'match_not_found' };

  const side = sideOf(matchActorOf(db, actor, found.seasonId).teams, found);
  if (side === null) return { ok: false, error: 'not_your_match' };
  const { rulesetJson } = league.competition;
  const step = nextMatchStatus({
    status: found.status,
    action: 'report',
    actor: 'reporting_team',
    validation: rulesetJson.result_validation,
  });
  if (!step.ok) return { ok: false, error: 'not_reportable' };
  // An excluded team plays no more: the 50% rule decides its matches.
  if (hasExcludedTeam(db, found)) return { ok: false, error: 'team_excluded' };
  const entry = readScoreEntry(found, rulesetJson.game_score ?? null, request);
  if (!entry.ok) return entry;

  const named = entry.maps
    ? readMapNames(db, found, entry.maps, request.mapNames, true)
    : { ok: true as const, names: [] };
  if (!named.ok) return named;

  // A team's result rests on its screenshots, one per map played: staff validate by looking.
  const screenshots = entry.maps
    ? entry.maps.map((_, index) => request.screenshots?.[index] ?? null)
    : [request.screenshot];
  if (!screenshots.every((one) => one !== null)) {
    return { ok: false, error: 'screenshot_required' };
  }
  if (!screenshots.every(acceptable)) return { ok: false, error: 'invalid_screenshot' };
  const queueChannelId = league.guild.alertsChannelId;
  if (!queueChannelId) return { ok: false, error: 'queue_not_set' };

  return {
    ok: true,
    league,
    match: found,
    side,
    score: entry.score,
    maps: entry.maps,
    mapNames: named.names,
    screenshots,
    queueChannelId,
  };
}

export interface ReportDetails {
  match: LeagueMatch;
  scoreA: number;
  scoreB: number;
  /** The side that reported. */
  side: Side;
  /** Marks this report: the nonce of its buttons. */
  evidenceId: number;
  /** The other side's officials and captain, to mention (Discord IDs). */
  opponentIds: string[];
  /** One per map played, in map order; a best of 1's one. */
  screenshots: CommandFile[];
  /** Where a report made on the website is posted for the other team (M-32), when set. */
  scheduleChannelId: string | null;
}

export type ReportReply =
  | ReportRefusal
  /** The screenshot could not be downloaded, or (uploaded) kept by the server. */
  | { ok: false; error: 'screenshot_unreadable' | 'screenshot_unstored' }
  /**
   * `queued` is false when the report is stored but could not be posted to the staff queue;
   * `kept` is false when the server could not keep its own copy of a screenshot.
   */
  | ({ ok: true; queued: boolean; kept: boolean } & ReportDetails);

const EXTENSIONS = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp' } as const;

/**
 * A team's officials or captain report the result of its match. A screenshot attached in Discord
 * is downloaded, kept by the server for the website, and posted again in the staff queue: the
 * link Discord gave for the upload expires. One uploaded on the website is kept first, since it
 * is the only copy. `queueMessage` formats the queue post; the service knows no user-facing text.
 */
export async function reportResult(
  db: Db,
  gateway: DiscordGateway,
  store: EvidenceStore,
  actor: Actor,
  request: ReportRequest,
  queueMessage: (report: ReportDetails) => OutgoingMessage,
  now: number,
): Promise<ReportReply> {
  const first = checkReport(db, actor, request);
  if (!first.ok) return first;

  // Each file is read first: a Discord attachment downloaded, an upload as sent.
  const files: { data: Uint8Array; objectKey: string | null }[] = [];
  const screenshots: CommandFile[] = [];
  for (const [index, source] of first.screenshots.entries()) {
    let data: Uint8Array;
    if (isUpload(source)) {
      data = source.data;
    } else {
      try {
        data = await gateway.downloadAttachment(source.url, SCREENSHOT_MAX_BYTES);
      } catch {
        return { ok: false, error: 'screenshot_unreadable' };
      }
    }
    // The type Discord declares is the uploader's word; the file's own bytes decide.
    const type = imageTypeOf(data);
    if (!type) return { ok: false, error: 'invalid_screenshot' };
    const map = first.maps ? `-map${String(index + 1)}` : '';
    screenshots.push({ name: `score-${String(request.matchId)}${map}.${EXTENSIONS[type]}`, data });
    files.push({
      data,
      objectKey: isUpload(source) ? evidenceKeyOf(request.matchId, data, type) : null,
    });
  }
  // An upload is kept first, since it is the only copy: without it nothing is stored.
  for (const file of files) {
    if (file.objectKey === null) continue;
    try {
      await store.put(file.objectKey, file.data);
    } catch {
      return { ok: false, error: 'screenshot_unstored' };
    }
  }

  const stored = db.transaction((tx): ReportRefusal | ({ ok: true } & ReportDetails) => {
    // The download took time: the match may have been reported or changed meanwhile.
    const check = checkReport(tx, actor, request);
    if (!check.ok) return check;
    const { league, match: found, side } = check;
    const { a: scoreA, b: scoreB } = check.score;

    const reporter = ensurePlayer(
      tx,
      { orgId: league.org.id, discordUserId: actor.user.id, displayName: actor.user.displayName },
      now,
    );
    // A series is written map by map; a best of 1 is its one game.
    const gameIds = writeSeriesGames(
      tx,
      found.id,
      check.maps ?? [{ a: scoreA, b: scoreB }],
      'pending',
      check.mapNames,
    );
    tx.update(match)
      .set({ status: 'reported', reportedBy: reporter.id, reportedAt: now, confirmedBy: null })
      .where(eq(match.id, found.id))
      .run();
    // Map 1's screenshot first: its row names the report (`latestScoreEvidence`).
    const evidenceIds = check.screenshots.map((source, index) => {
      const file = files[index];
      return tx
        .insert(evidence)
        .values({
          matchId: found.id,
          gameId: gameIds[index] ?? null,
          kind: 'score_screenshot',
          objectKey: file?.objectKey ?? null,
          // Replaced below by the address of the staff queue post, which does not expire.
          url: isUpload(source) ? null : source.url,
          uploadedBy: reporter.id,
          visibility: 'teams',
          at: now,
        })
        .returning({ id: evidence.id })
        .get().id;
    });
    const [evidenceId] = evidenceIds;
    // `checkReport` asks for a screenshot per map played, and a result has a map at least.
    if (evidenceId === undefined) throw new Error('A report has no screenshot');
    tx.insert(auditLog)
      .values({
        actorPlayerId: reporter.id,
        actorKind: 'user',
        action: 'match.report',
        entity: 'match',
        entityId: String(found.id),
        beforeJson: { status: found.status },
        afterJson: {
          status: 'reported',
          side,
          scoreA,
          scoreB,
          ...(check.maps ? { maps: check.maps } : {}),
          ...(check.mapNames.some((name) => name !== null) ? { mapNames: check.mapNames } : {}),
          evidenceId,
        },
        at: now,
      })
      .run();
    restitch(tx, found.id, now);

    const opponentIds = teamMentions(tx, found[other(side)].teamId, found.seasonId, found.id);
    return {
      ok: true,
      match: found,
      scoreA,
      scoreB,
      side,
      evidenceId,
      opponentIds,
      screenshots,
      scheduleChannelId: matchPostChannel(tx, league.guild, found.id),
    };
  });
  if (!stored.ok) return stored;
  // Only a best of 1 comes from Discord: its one file, kept once the report is stored.
  const [only] = files;
  const kept =
    files.length !== 1 || !only || only.objectKey !== null
      ? true
      : await keepEvidence(
          db,
          store,
          { evidenceId: stored.evidenceId, matchId: stored.match.id },
          only.data,
        );

  let queued = true;
  try {
    const post = await gateway.postMessage(first.queueChannelId, {
      ...queueMessage(stored),
      files: screenshots,
    });
    db.update(evidence).set({ url: post.url }).where(eq(evidence.id, stored.evidenceId)).run();
    recordQueuePost(
      db,
      { entity: 'match', entityId: stored.match.id },
      { channelId: first.queueChannelId, messageId: post.messageId },
      now,
    );
  } catch {
    // The report is stored and staff can still find it with their command; only the queue
    // post is missing.
    queued = false;
  }
  return { ...stored, queued, kept };
}

/** Keeps where the report's public post is, with the other team's buttons, so an answer edits it. */
export function recordReportPost(db: Db, evidenceId: number, post: PostRef): void {
  db.update(evidence)
    .set({ postChannelId: post.channelId, postMessageId: post.messageId })
    .where(eq(evidence.id, evidenceId))
    .run();
}

export type ReportableSearch =
  | { ok: true; matches: LeagueMatch[] }
  /** Why nothing can be offered at all, so the member is told instead of seeing an empty list. */
  | { ok: false; error: 'not_linked' | 'no_season' | 'no_team' };

/** The matches a member can report: those of their teams still to play, narrowed by `query`. */
export function searchReportableMatches(
  db: Pick<Db, 'select'>,
  actor: Actor,
  query: string,
  limit: number,
): ReportableSearch {
  const league = actor.guildId === null ? undefined : findGuildLeague(db, actor.guildId);
  if (!league) return { ok: false, error: 'not_linked' };
  if (!league.season) return { ok: false, error: 'no_season' };
  const { teams } = matchActorOf(db, actor, league.season.id);
  if (teams.length === 0) return { ok: false, error: 'no_team' };
  const matches = listLeagueMatches(db, { seasonId: league.season.id })
    .filter((found) => found.status === 'scheduled' && found.bestOf === 1)
    .filter((found) => sideOf(teams, found) !== null)
    .filter((found) => !hasExcludedTeam(db, found))
    .filter(matchQuery(query))
    .slice(0, limit);
  return { ok: true, matches };
}

// ---------------------------------------------------------------------------------------------
// The opponent confirms or disputes

export type AnswerError =
  | 'not_linked'
  | 'match_not_found'
  | 'stale'
  | 'not_your_match'
  | 'not_opponent'
  | 'wrong_status'
  | 'reason_unknown'
  | 'details_required'
  | 'details_too_long';

/** The longest explanation a team can give with a dispute. */
export const DISPUTE_DETAILS_MAX_LENGTH = 1000;

type AnswerTarget = { matchId: number; evidenceId: number };
export type AnswerRequest = AnswerTarget &
  (
    | { action: 'confirm' }
    /** `reason` is a key of the competition's dispute reasons, or "other". */
    | { action: 'dispute'; reason: string; details: string | null }
  );

export type AnswerReply =
  | {
      ok: true;
      match: LeagueMatch;
      status: 'confirmed' | 'disputed' | 'validated';
      /** What a confirmation that would have validated waits for (MOSS files). */
      waiting: ValidationBlocker['kind'][];
      /** The dispute stored, with its row's ID for its post in the staff queue. */
      dispute: (DisputeDetails & { id: number }) | null;
      /**
       * When the confirmation validated the result: the report's posts in the staff queue, which
       * no longer wait for anyone. Empty otherwise.
       */
      posts: PostRef[];
      /** The report's public post, with the buttons answered, when it is known. */
      post: PostRef | null;
      queueChannelId: string | null;
      resultsChannelId: string | null;
    }
  | { ok: false; error: AnswerError };

type AnswerCheck =
  | {
      ok: true;
      found: LeagueMatch;
      playerId: number;
      status: 'confirmed' | 'disputed' | 'validated';
      /** What a confirmation that would validate waits for: it stays `confirmed` meanwhile. */
      waiting: ValidationBlocker['kind'][];
    }
  | { ok: false; error: AnswerError };

/** Whether this member may answer this report so, read again from the database each time. */
function checkAnswer(
  db: Pick<Db, 'select'>,
  league: GuildLeague,
  actor: Actor,
  request: AnswerTarget & { action: 'confirm' | 'dispute' },
): AnswerCheck {
  const found = leagueMatch(db, league, request.matchId);
  if (!found) return { ok: false, error: 'match_not_found' };
  if (latestScoreEvidence(db, found.id)?.id !== request.evidenceId) {
    return { ok: false, error: 'stale' };
  }

  const acting = matchActorOf(db, actor, found.seasonId);
  if (acting.playerId === null || sideOf(acting.teams, found) === null) {
    return { ok: false, error: 'not_your_match' };
  }
  const reporter = reportingSide(db, found) ?? 'a';
  const kind: MatchActor = actsFor(acting.teams, found, other(reporter))
    ? 'opposing_team'
    : 'reporting_team';
  const step = nextMatchStatus({
    status: found.status,
    action: request.action,
    actor: kind,
    validation: league.competition.rulesetJson.result_validation,
  });
  if (!step.ok) {
    return { ok: false, error: step.error === 'not_allowed' ? 'not_opponent' : 'wrong_status' };
  }
  // `confirm` and `dispute` lead to exactly these three statuses.
  const next = step.status as 'confirmed' | 'disputed' | 'validated';
  // Where the confirmation validates, a missing MOSS file keeps the match confirmed: the clock
  // validates it when the last one arrives (M-47).
  const waiting = next === 'validated' ? validationBlockers(db, found).map((b) => b.kind) : [];
  const status = waiting.length > 0 ? 'confirmed' : next;
  return { ok: true, found, playerId: acting.playerId, status, waiting };
}

/** A reason the league offers, or "other" with details; details are trimmed, empty is none. */
function checkDisputeInput(
  reasons: readonly DisputeReason[],
  reason: string,
  rawDetails: string | null,
): { ok: true; dispute: DisputeDetails } | { ok: false; error: AnswerError } {
  const details = rawDetails?.trim() || null;
  if (details !== null && details.length > DISPUTE_DETAILS_MAX_LENGTH) {
    return { ok: false, error: 'details_too_long' };
  }
  if (reason === OTHER_DISPUTE_REASON) {
    // "Other" says nothing by itself: staff need the team's own words.
    if (details === null) return { ok: false, error: 'details_required' };
    return { ok: true, dispute: { reason, label: null, details } };
  }
  const known = reasons.find((candidate) => candidate.key === reason);
  if (!known) return { ok: false, error: 'reason_unknown' };
  return { ok: true, dispute: { reason, label: known.label, details } };
}

/**
 * Before the dispute form opens: may this member dispute this report? Answers with the reasons
 * the league offers, without writing anything; `answerReport` checks everything again.
 */
export function checkDispute(
  db: Pick<Db, 'select'>,
  actor: Actor,
  request: AnswerTarget,
): { ok: true; reasons: readonly DisputeReason[] } | { ok: false; error: AnswerError } {
  const league = actor.guildId === null ? undefined : findGuildLeague(db, actor.guildId);
  if (!league) return { ok: false, error: 'not_linked' };
  const check = checkAnswer(db, league, actor, { ...request, action: 'dispute' });
  if (!check.ok) return check;
  return { ok: true, reasons: league.competition.rulesetJson.dispute_reasons };
}

/**
 * The other team confirms the reported result, or disputes it with a reason. `evidenceId` names
 * the report the button belongs to: a button left under an older report is stale.
 */
export function answerReport(
  db: Db,
  actor: Actor,
  request: AnswerRequest,
  now: number,
): AnswerReply {
  const league = actor.guildId === null ? undefined : findGuildLeague(db, actor.guildId);
  if (!league) return { ok: false, error: 'not_linked' };

  return db.transaction((tx): AnswerReply => {
    const check = checkAnswer(tx, league, actor, request);
    if (!check.ok) return check;
    const { found, playerId, status, waiting } = check;
    let dispute: DisputeDetails | null = null;
    if (request.action === 'dispute') {
      const input = checkDisputeInput(
        league.competition.rulesetJson.dispute_reasons,
        request.reason,
        request.details,
      );
      if (!input.ok) return input;
      dispute = input.dispute;
    }

    tx.update(match)
      .set({
        status,
        ...(request.action === 'confirm' ? { confirmedBy: playerId } : {}),
        // Where the opponent validates, the confirmation makes the result count.
        ...(status === 'validated' ? { validatedAt: now } : {}),
      })
      .where(eq(match.id, found.id))
      .run();
    if (status === 'validated') setGamesStatus(tx, found.id, 'final');
    if (status === 'validated') syncCup(tx, found.stageId, now);
    const disputeId = dispute
      ? tx
          .insert(disputeTable)
          .values({
            matchId: found.id,
            evidenceId: request.evidenceId,
            reason: dispute.reason,
            details: dispute.details,
            raisedBy: playerId,
            at: now,
          })
          .returning({ id: disputeTable.id })
          .get().id
      : null;
    tx.insert(auditLog)
      .values({
        actorPlayerId: playerId,
        actorKind: 'user',
        action: `match.${request.action}`,
        entity: 'match',
        entityId: String(found.id),
        beforeJson: { status: found.status },
        // The details stay in the dispute row, shown to staff only, not in the general log.
        afterJson: {
          status,
          evidenceId: request.evidenceId,
          ...(dispute ? { disputeId, reason: dispute.reason } : {}),
          ...(waiting.length > 0 ? { waiting } : {}),
        },
        at: now,
      })
      .run();

    const report = latestScoreEvidence(tx, found.id);
    return {
      ok: true,
      match: found,
      status,
      waiting,
      dispute: dispute && disputeId !== null ? { ...dispute, id: disputeId } : null,
      post: publicPostOf(report),
      posts:
        status === 'validated'
          ? queuePostsOf(tx, { entity: 'match', entityId: found.id }, report?.at ?? 0)
          : [],
      queueChannelId: league.guild.alertsChannelId,
      resultsChannelId: resultsChannelFor(league, found),
    };
  });
}

// ---------------------------------------------------------------------------------------------
// Staff validate, reject or annul

export type { DisputeDetails, SettledDispute } from './open-report.ts';

export type StaffStepError =
  | 'not_linked'
  | 'not_staff'
  | 'match_not_found'
  | 'stale'
  | 'wrong_status'
  | 'reason_required'
  /** MOSS files are missing: staff validate only with a written reason (M-47). */
  | 'files_missing';

export type StaffStepReply =
  | ({
      ok: true;
      match: LeagueMatch;
      status: 'validated' | 'scheduled' | 'void';
      resultsChannelId: string | null;
    } & OpenReportPosts)
  | { ok: false; error: StaffStepError };

const REASON_MAX_LENGTH = 500;

const SETTLED_BY = {
  validate: 'validated',
  reject: 'rejected',
  void: 'voided',
} as const satisfies Record<string, DisputeResolution>;

function staffStep(
  db: Db,
  actor: Actor,
  request: { matchId: number; evidenceId?: number; reason?: string; waiver?: string | null },
  action: Extract<MatchAction, 'validate' | 'reject' | 'void'>,
  apply: (tx: Tx, found: LeagueMatch, staffPlayerId: number) => void,
  now: number,
): StaffStepReply {
  const staff = requireStaff(db, actor, { matchId: request.matchId });
  if (!staff.ok) return staff;
  const { league } = staff;

  return db.transaction((tx): StaffStepReply => {
    const found = leagueMatch(tx, league, request.matchId);
    if (!found) return { ok: false, error: 'match_not_found' };
    // From a button, the click must be on the current report, not on an older one.
    if (
      request.evidenceId !== undefined &&
      latestScoreEvidence(tx, found.id)?.id !== request.evidenceId
    ) {
      return { ok: false, error: 'stale' };
    }
    const step = nextMatchStatus({
      status: found.status,
      action,
      actor: 'staff',
      validation: league.competition.rulesetJson.result_validation,
    });
    if (!step.ok) return { ok: false, error: 'wrong_status' };
    // `validate`, `reject` and `void` lead to exactly these three statuses.
    const status = step.status as 'validated' | 'scheduled' | 'void';
    // What the result still waits for: staff get past it only with a reason, kept in the log.
    const waived = status === 'validated' ? validationBlockers(tx, found).map((b) => b.kind) : [];
    const waiver = readWaiver(request.waiver);
    if (waived.length > 0 && waiver === null) return { ok: false, error: 'files_missing' };

    const staffPlayer = ensurePlayer(
      tx,
      { orgId: league.org.id, discordUserId: actor.user.id, displayName: actor.user.displayName },
      now,
    );
    const handled = openReportPosts(tx, league, found.id);
    apply(tx, found, staffPlayer.id);
    // Validated, rejected or annulled: a cup's next match follows.
    syncCup(tx, found.stageId, now);
    settleDisputes(tx, found.id, SETTLED_BY[action], staffPlayer.id, now);
    tx.insert(auditLog)
      .values({
        actorPlayerId: staffPlayer.id,
        actorKind: 'user',
        action: `match.${action}`,
        entity: 'match',
        entityId: String(found.id),
        beforeJson: { status: found.status, ...scoreOf(found.game) },
        afterJson: {
          status,
          ...(request.reason ? { reason: request.reason } : {}),
          ...(waived.length > 0 ? { waived, waiver } : {}),
        },
        at: now,
      })
      .run();
    return {
      ok: true,
      match: found,
      status,
      resultsChannelId: resultsChannelFor(league, found),
      ...handled,
    };
  });
}

/** Every game of the match: one in a best of 1, one per map played in a series. */
const setGameStatus = (tx: Tx, found: LeagueMatch, status: 'final' | 'void') => {
  setGamesStatus(tx, found.id, status);
};

/**
 * Staff accept a reported result: from now on it counts in the standings. While MOSS files are
 * missing, only with `waiver`, staff's written reason (M-47).
 */
export function validateResult(
  db: Db,
  actor: Actor,
  request: { matchId: number; evidenceId?: number; waiver?: string | null },
  now: number,
): StaffStepReply {
  return staffStep(
    db,
    actor,
    request,
    'validate',
    (tx, found, staffPlayerId) => {
      setGameStatus(tx, found, 'final');
      tx.update(match)
        .set({ status: 'validated', validatedBy: staffPlayerId, validatedAt: now })
        .where(eq(match.id, found.id))
        .run();
    },
    now,
  );
}

/** Staff refuse a reported result: the match is to be reported again. The audit log keeps it. */
export function rejectResult(
  db: Db,
  actor: Actor,
  request: { matchId: number; evidenceId?: number },
  now: number,
): StaffStepReply {
  return staffStep(
    db,
    actor,
    request,
    'reject',
    (tx, found) => {
      setGameStatus(tx, found, 'void');
      tx.update(match)
        .set({ status: 'scheduled', reportedBy: null, confirmedBy: null })
        .where(eq(match.id, found.id))
        .run();
    },
    now,
  );
}

/** Staff annul a match, with a reason. Nothing is deleted: the match keeps its rows. */
export function voidMatch(
  db: Db,
  actor: Actor,
  request: { matchId: number; reason: string },
  now: number,
): StaffStepReply {
  const reason = request.reason.trim().slice(0, REASON_MAX_LENGTH);
  if (reason === '') {
    const staff = requireStaff(db, actor, { matchId: request.matchId });
    return staff.ok ? { ok: false, error: 'reason_required' } : staff;
  }
  return staffStep(
    db,
    actor,
    { matchId: request.matchId, reason },
    'void',
    (tx, found) => {
      setGameStatus(tx, found, 'void');
      // `validated_at` is when the result stopped waiting, annulled included: the match's
      // channel is archived from it (design doc section 6).
      tx.update(match)
        .set({ status: 'void', validatedAt: now })
        .where(eq(match.id, found.id))
        .run();
    },
    now,
  );
}
