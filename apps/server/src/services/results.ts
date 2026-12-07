import type { GameScoreSettings } from '@ligo/core';
import { listLeagueMatches, schema, type Db, type GuildLeague, type LeagueMatch } from '@ligo/db';
import type { EvidenceStore } from '../assets/evidence-store.ts';
import { eq } from 'drizzle-orm';
import { syncCup } from './cup.ts';
import { isDiscordAttachmentUrl } from './attachments.ts';
import { requireStaff, type Actor } from './permissions.ts';
import { resultsChannelFor } from './league-channels.ts';
import { ensurePlayer } from './players.ts';
import { settleDisputes } from './disputes.ts';
import { readWaiver, validationBlockers } from './validation-gates.ts';
import { evidenceKeyOf, imageTypeOf } from './evidence.ts';
import { openReportPosts, type OpenReportPosts } from './open-report.ts';
import { restitch } from './replay-uploads.ts';
import { readMapNames, readScoreEntry, writeSeriesGames, type MapScore } from './series.ts';

const { auditLog, evidence, match } = schema;

export interface Screenshot {
  url: string;
  contentType: string | null;
  size: number;
}

export interface RecordResultRequest {
  matchId: number;
  /** Rounds won by side A and side B of the match. */
  scoreA: number;
  scoreB: number;
  /** A series' maps in order (BO3, BO5); the score above is then the maps won, worked out. */
  maps?: readonly MapScore[] | null;
  /** The screenshot, already kept by the evidence store (`enterResult`); optional for staff. */
  screenshot?: { objectKey: string } | null;
  /** A series' screenshots instead, by map in order, each optional; maps not played ignored. */
  screenshots?: readonly ({ objectKey: string } | null)[] | null;
  /** A series' map names for the maps the veto did not name, each optional for staff. */
  mapNames?: readonly (string | null)[] | null;
  /** Staff's reason for a result entered while MOSS files are missing (M-47). */
  waiver?: string | null;
}

export type RecordResultError =
  | 'not_linked'
  | 'not_staff'
  | 'match_not_found'
  | 'match_closed'
  | 'unsupported_series'
  | 'invalid_score'
  /** A series' maps that do not make a finished result. */
  | 'invalid_series'
  | 'invalid_screenshot'
  | 'screenshot_unstored'
  /** A map name outside the season's pool. */
  | 'unknown_map'
  /** MOSS files are missing: a result first entered needs staff's reason (M-47). */
  | 'files_missing';

export type RecordResultReply =
  | ({
      ok: true;
      match: LeagueMatch;
      scoreA: number;
      scoreB: number;
      /** The result this one replaced, when the match already had one. */
      previous: { scoreA: number; scoreB: number } | null;
      /** Where results are announced, when the league has set it. */
      resultsChannelId: string | null;
      /** The first screenshot's evidence row, if any. */
      evidenceId: number | null;
      // A report still open is superseded: its posts and disputes close (`OpenReportPosts`).
    } & OpenReportPosts)
  | { ok: false; error: RecordResultError }
  // The rule is returned so that the refusal can say which scores are possible.
  | { ok: false; error: 'impossible_score'; rule: GameScoreSettings };

// Statuses a direct staff result may overwrite. A forfeit or an annulled match is changed by its
// own staff action, with its own consequences (forfeit counters, the 50% rule).
export const OPEN_STATUSES: readonly LeagueMatch['status'][] = [
  'scheduled',
  'reported',
  'confirmed',
  'disputed',
  'validated',
];

const SCREENSHOT_TYPES = ['image/png', 'image/jpeg', 'image/webp'];
export const SCREENSHOT_MAX_BYTES = 20 * 1024 * 1024;

/**
 * A screenshot attached to a slash command is hosted by Discord; anything else was not uploaded
 * through the command and is refused.
 */
export function isAcceptableScreenshot(screenshot: Screenshot): boolean {
  return (
    isDiscordAttachmentUrl(screenshot.url) &&
    screenshot.contentType !== null &&
    SCREENSHOT_TYPES.includes(screenshot.contentType) &&
    screenshot.size > 0 &&
    screenshot.size <= SCREENSHOT_MAX_BYTES
  );
}

type Refusal = Extract<RecordResultReply, { ok: false }>;

/**
 * What a result entered now waives: nothing for a correction of a result already counted, else
 * what validation still waits for (MOSS files), which staff get past with a written reason.
 */
function waived(
  db: Pick<Db, 'select'>,
  found: LeagueMatch,
  rawWaiver: string | null | undefined,
): { ok: true; waived: string[]; waiver: string | null } | Refusal {
  if (found.status === 'validated') return { ok: true, waived: [], waiver: null };
  const kinds = validationBlockers(db, found).map((blocker) => blocker.kind);
  const waiver = readWaiver(rawWaiver);
  if (kinds.length > 0 && waiver === null) return { ok: false, error: 'files_missing' };
  return { ok: true, waived: kinds, waiver: kinds.length > 0 ? waiver : null };
}

/** The league's match whose result staff may enter, or why not. */
function openMatch(
  db: Pick<Db, 'select'>,
  league: GuildLeague,
  matchId: number,
): { ok: true; found: LeagueMatch } | Refusal {
  const [found] = listLeagueMatches(db, { matchId });
  // A match of another league is reported as missing: staff of one league learn nothing
  // about another's.
  if (found?.competitionId !== league.competition.id) {
    return { ok: false, error: 'match_not_found' };
  }
  if (!OPEN_STATUSES.includes(found.status)) return { ok: false, error: 'match_closed' };
  return { ok: true, found };
}

/**
 * Staff enter a result with the screenshots uploaded on the website (phase 3f; a series' one per
 * map, each optional): everything is checked first, so a refusal stores no file; the files are
 * then kept by the evidence store, and the result recorded with them. Without a screenshot, as
 * `recordResult`.
 */
export async function enterResult(
  db: Db,
  store: EvidenceStore,
  actor: Actor,
  request: Omit<RecordResultRequest, 'screenshot' | 'screenshots'> & {
    screenshot: Uint8Array | null;
    /** A series' screenshots, by map in order; `screenshot` is then ignored. */
    screenshots?: readonly (Uint8Array | null)[] | null;
  },
  now: number,
): Promise<RecordResultReply> {
  const { screenshot, screenshots, ...entry } = request;
  const uploads = screenshots ?? [screenshot];
  if (uploads.every((upload) => upload === null)) return recordResult(db, actor, entry, now);
  const staff = requireStaff(db, actor, { matchId: entry.matchId });
  if (!staff.ok) return staff;
  const refusal = (() => {
    const opened = openMatch(db, staff.league, entry.matchId);
    if (!opened.ok) return opened;
    const score = readScoreEntry(opened.found, ruleOf(staff.league), entry);
    if (!score.ok) return score;
    const named = namesOf(db, opened.found, score.maps, entry.mapNames);
    if (!named.ok) return named;
    // Refused before the file is kept: a refusal stores nothing.
    const gate = waived(db, opened.found, entry.waiver);
    return gate.ok ? null : gate;
  })();
  if (refusal) return refusal;
  const keys: (string | null)[] = [];
  for (const upload of uploads) {
    if (upload === null) {
      keys.push(null);
      continue;
    }
    const type = upload.byteLength <= SCREENSHOT_MAX_BYTES ? imageTypeOf(upload) : null;
    if (!type) return { ok: false, error: 'invalid_screenshot' };
    keys.push(evidenceKeyOf(entry.matchId, upload, type));
  }
  for (const [index, key] of keys.entries()) {
    const upload = uploads[index];
    if (key === null || !upload) continue;
    try {
      await store.put(key, upload);
    } catch {
      // Without the server's copy the screenshot would be lost: nothing is recorded.
      return { ok: false, error: 'screenshot_unstored' };
    }
  }
  const kept = keys.map((objectKey) => (objectKey === null ? null : { objectKey }));
  return recordResult(db, actor, { ...entry, screenshots: kept }, now);
}

/**
 * Staff enter, or correct, the result of a best-of-1 match. The match counts in standings at
 * once: a staff entry is the validation. The change and its audit entry are one transaction.
 */
export function recordResult(
  db: Db,
  actor: Actor,
  request: RecordResultRequest,
  now: number,
): RecordResultReply {
  const staff = requireStaff(db, actor, { matchId: request.matchId });
  if (!staff.ok) return staff;
  const { league } = staff;
  const screenshots = request.screenshots ?? [request.screenshot ?? null];

  return db.transaction((tx): RecordResultReply => {
    const opened = openMatch(tx, league, request.matchId);
    if (!opened.ok) return opened;
    const { found } = opened;
    const entry = readScoreEntry(found, ruleOf(league), request);
    if (!entry.ok) return entry;
    const { a: scoreA, b: scoreB } = entry.score;
    const named = namesOf(tx, found, entry.maps, request.mapNames);
    if (!named.ok) return named;
    const gate = waived(tx, found, request.waiver);
    if (!gate.ok) return gate;

    const staffPlayer = ensurePlayer(
      tx,
      { orgId: league.org.id, discordUserId: actor.user.id, displayName: actor.user.displayName },
      now,
    );

    // A series is written map by map; a best of 1 is its one game.
    const gameIds = writeSeriesGames(
      tx,
      found.id,
      entry.maps ?? [{ a: scoreA, b: scoreB }],
      'final',
      named.names,
    );
    tx.update(match)
      .set({ status: 'validated', validatedBy: staffPlayer.id, validatedAt: now })
      .where(eq(match.id, found.id))
      .run();
    // A cup match's winner goes through to the next one.
    syncCup(tx, found.stageId, now);
    restitch(tx, found.id, now);
    // Read before the disputes are settled, which would leave none open to name.
    const open = openReportPosts(tx, league, found.id);
    settleDisputes(tx, found.id, 'result_entered', staffPlayer.id, now);

    // One row per screenshot, on its own map; a map not played has none.
    const evidenceIds = gameIds.flatMap((gameId, index) => {
      const screenshot = screenshots[index];
      if (!screenshot) return [];
      return [
        tx
          .insert(evidence)
          .values({
            matchId: found.id,
            gameId,
            kind: 'score_screenshot',
            objectKey: screenshot.objectKey,
            uploadedBy: staffPlayer.id,
            at: now,
          })
          .returning({ id: evidence.id })
          .get().id,
      ];
    });
    const evidenceId = evidenceIds[0] ?? null;

    const hadResult = found.status === 'validated' && found.game !== null;
    // A series' earlier result is its maps won.
    const earlier = found.series ? { scoreA: found.series.a, scoreB: found.series.b } : found.game;
    const previous = hadResult && earlier ? pickScore(earlier) : null;
    tx.insert(auditLog)
      .values({
        actorPlayerId: staffPlayer.id,
        actorKind: 'user',
        action: 'match.result',
        entity: 'match',
        entityId: String(found.id),
        beforeJson: { status: found.status, ...(found.game ? pickScore(found.game) : {}) },
        // The evidence row is named by ID: its address is a signed link and stays out of logs.
        afterJson: {
          status: 'validated',
          scoreA,
          scoreB,
          ...(entry.maps ? { maps: entry.maps } : {}),
          ...(named.names.some((name) => name !== null) ? { mapNames: named.names } : {}),
          evidenceId,
          ...(evidenceIds.length > 1 ? { evidenceIds } : {}),
          ...(gate.waived.length > 0 ? { waived: gate.waived, waiver: gate.waiver } : {}),
        },
        at: now,
      })
      .run();

    return {
      ok: true,
      match: found,
      scoreA,
      scoreB,
      previous,
      resultsChannelId: resultsChannelFor(league, found),
      evidenceId,
      ...open,
    };
  });
}

/** The names staff gave a series' unnamed maps: optional, from the season's pool. */
const namesOf = (
  db: Pick<Db, 'select'>,
  found: LeagueMatch,
  maps: readonly MapScore[] | null,
  names: readonly (string | null)[] | null | undefined,
) => (maps ? readMapNames(db, found, maps, names, false) : { ok: true as const, names: [] });

/** The league's own rule for how a map is won; without one, any score with a winner passes. */
const ruleOf = (league: GuildLeague) => league.competition.rulesetJson.game_score ?? null;

const pickScore = (stored: { scoreA: number; scoreB: number }) => ({
  scoreA: stored.scoreA,
  scoreB: stored.scoreB,
});
