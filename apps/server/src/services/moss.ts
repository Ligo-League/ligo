import { randomBytes } from 'node:crypto';
import {
  actsForSide,
  isDuplicateMoss,
  mossGaps,
  mossSideOf,
  mossSlotGaps,
  type MossGap,
  type MossPlayersFrom,
  type MossSides,
  type MossSlotFile,
} from '@ligo/core';
import { announcedPlayers } from './match-lineup.ts';
import { listLeagueMatches, schema, teamMapSchema, type Db, type LeagueMatch } from '@ligo/db';
import type { ObjectStore, SignedPut } from '@ligo/storage';
import { gameInfo } from '@ligo/titles';
import { and, desc, eq, inArray, isNull } from 'drizzle-orm';
import * as z from 'zod';
import { matchRolesOf, requireStaff, type Actor } from './permissions.ts';
import { ensurePlayer } from './players.ts';
import { playersPerSide } from './games.ts';

// MOSS files (design doc sections 4 and 8; M-47, maintainer 20 and 24 November 2026). Who played
// comes from the match's replays: the players each side's recordings show, by game account.
// Each sends one file, uploaded by them or by an official of their team, and nobody else may:
// no stand-in file for someone who did not play. Files go straight to storage through a signed
// link, are staff-only, and are kept only in case of suspected cheating.
//
// A season may take them in slots instead (`moss_files: 'slots'`; maintainer, 2 December 2026,
// Season 3's cup, whose players are mostly not on Ligo): each side sends 5 files tied to no one,
// through its officials, its captain or staff, and they must all be different files.

const {
  auditLog,
  competition,
  evidence,
  gameAccount,
  match,
  player,
  replayFile,
  replaySegment,
  season,
} = schema;

/** Whether staff hold the match's MOSS files for an investigation: none is deleted meanwhile. */
export function isHeld(db: Pick<Db, 'select'>, matchId: number): boolean {
  const row = db.select({ at: match.mossHeldAt }).from(match).where(eq(match.id, matchId)).get();
  return row?.at !== null && row?.at !== undefined;
}

type Side = 'a' | 'b';

/** A MOSS capture is a few screens an hour: a long series stays far below this. */
export const MOSS_MAX_BYTES = 500 * 1024 * 1024;
export const MOSS_UPLOAD_EXPIRY_S = 1800;
/** MOSS keeps everything in one zip file (maintainer, 24 November 2026). */
const MOSS_TYPE = 'application/zip';
/**
 * `evidence/<match>/moss/<player>-<random>.zip`, or `.../slot-<side><slot>-<random>.zip` for a
 * slot: one key per upload, never guessed.
 */
const MOSS_KEY =
  /^evidence\/([1-9]\d{0,9})\/moss\/(?:([1-9]\d{0,9})|slot-([ab])([1-9]))-[0-9a-f]{32}\.zip$/;

/** Whose file an upload is: a player who played, or a numbered slot of a side. */
export type MossTarget = { playerId: number } | { side: Side; slot: number };
/** A zip starts with a local file header, or with its end record when empty. */
const isZip = (head: Uint8Array | null) =>
  head !== null &&
  head.length >= 4 &&
  head[0] === 0x50 &&
  head[1] === 0x4b &&
  ((head[2] === 3 && head[3] === 4) || (head[2] === 5 && head[3] === 6));

const unitPlayers = z.object({
  players: z.array(
    z.object({
      account: z.string().nullable(),
      name: z.string(),
      side: z.union([z.literal(0), z.literal(1)]),
    }),
  ),
});

/** The league's MOSS settings, for the match's competition. */
export function mossSettings(db: Pick<Db, 'select'>, found: LeagueMatch) {
  const row = db
    .select({ title: competition.title, ruleset: competition.rulesetJson })
    .from(season)
    .innerJoin(competition, eq(season.competitionId, competition.id))
    .where(eq(season.id, found.seasonId))
    .get();
  if (!row) return undefined;
  const { moss } = row.ruleset;
  // A game without replays (Valorant) can only take its players from the lineup.
  return moss.players_from === 'replays' && !gameInfo(row.title)?.hasReplays
    ? { ...moss, players_from: 'lineup' as const }
    : moss;
}

/** Whether the match's season takes its MOSS files in slots (`moss_files`). */
function inSlots(db: Pick<Db, 'select'>, found: LeagueMatch): boolean {
  const row = db
    .select({ settings: season.settingsJson })
    .from(season)
    .where(eq(season.id, found.seasonId))
    .get();
  return row?.settings.moss_files === 'slots';
}

/**
 * Who owes a MOSS file on each side, as the league says (`moss.players_from`, M-47): the
 * players each team announced for the match (its roster's starters until it announces any), or
 * the players the match's replays show.
 */
export function mossSides(db: Pick<Db, 'select'>, found: LeagueMatch): MossSides {
  return mossSettings(db, found)?.players_from === 'replays'
    ? replayPlayers(db, found)
    : lineupPlayers(db, found);
}

/**
 * Each side's players for the match: the lineup its team announced (or stats later recorded),
 * else its season roster's starters when the match was played.
 */
function lineupPlayers(db: Pick<Db, 'select'>, found: LeagueMatch): MossSides {
  const withFile = new Set(mossFiles(db, found.id).map((row) => row.playerId));
  const sideOf = (side: Side) =>
    announcedPlayers(db, found, side)
      .map((p) => ({
        account: null,
        name: p.name,
        playerId: p.playerId,
        hasFile: withFile.has(p.playerId),
      }))
      .sort((x, y) => x.name.localeCompare(y.name));
  return { a: sideOf('a'), b: sideOf('b') };
}

/**
 * The players each side's replays show: the lobbies stitching placed in a game with their teams
 * (an ignored or unplaced lobby says nothing), every recording of them.
 */
function replayPlayers(db: Pick<Db, 'select'>, found: LeagueMatch): MossSides {
  const segments = db
    .select({ lobbyId: replaySegment.lobbyId, teamMap: replaySegment.teamMapJson })
    .from(replaySegment)
    .where(and(eq(replaySegment.matchId, found.id), eq(replaySegment.status, 'ok')))
    .all();
  const teamMaps = new Map(
    segments.flatMap((s) => {
      const map = teamMapSchema.safeParse(s.teamMap);
      return map.success ? [[s.lobbyId, map.data] as const] : [];
    }),
  );
  const seen: Record<Side, Map<string, string>> = { a: new Map(), b: new Map() };
  if (teamMaps.size > 0) {
    const files = db
      .select({ lobbyId: replayFile.lobbyId, parsed: replayFile.parsedJson })
      .from(replayFile)
      .where(
        and(eq(replayFile.matchId, found.id), inArray(replayFile.lobbyId, [...teamMaps.keys()])),
      )
      .all();
    for (const file of files) {
      const map = teamMaps.get(file.lobbyId);
      const unit = unitPlayers.safeParse(file.parsed);
      if (!map || !unit.success) continue;
      for (const { account, name, side } of unit.data.players) {
        // A build that hides profile IDs names nobody: its players cannot be told apart.
        if (account !== null) seen[map[side]].set(account.toLowerCase(), name);
      }
    }
  }
  const accounts = [...seen.a.keys(), ...seen.b.keys()];
  const known = new Map(
    accounts.length === 0
      ? []
      : db
          .select({
            account: gameAccount.externalId,
            playerId: player.id,
            name: player.displayName,
          })
          .from(gameAccount)
          .innerJoin(player, eq(gameAccount.playerId, player.id))
          .where(and(eq(gameAccount.title, 'r6'), inArray(gameAccount.externalId, accounts)))
          .all()
          .flatMap((row) => (row.account === null ? [] : [[row.account, row] as const])),
  );
  const withFile = new Set(mossFiles(db, found.id).map((row) => row.playerId));
  const sideOf = (side: Side) =>
    [...seen[side].entries()]
      .map(([account, replayName]) => {
        const ligo = known.get(account);
        return {
          account,
          name: ligo?.name ?? replayName,
          playerId: ligo?.playerId ?? null,
          hasFile: ligo !== undefined && withFile.has(ligo.playerId),
        };
      })
      .sort((x, y) => x.name.localeCompare(y.name));
  return { a: sideOf('a'), b: sideOf('b') };
}

/** The match's slot files still kept: the latest of each slot, with its SHA-256. */
export function mossSlotFiles(db: Pick<Db, 'select'>, matchId: number) {
  const rows = db
    .select()
    .from(evidence)
    .where(
      and(eq(evidence.matchId, matchId), eq(evidence.kind, 'moss'), isNull(evidence.deletedAt)),
    )
    .orderBy(desc(evidence.at), desc(evidence.id))
    .all();
  const latest = new Map<string, (typeof rows)[number] & MossSlotFile>();
  for (const row of rows) {
    const { mossSide: side, mossSlot: slot, sha256 } = row;
    if (side === null || slot === null || sha256 === null) continue;
    const at = `${side}${String(slot)}`;
    if (!latest.has(at)) latest.set(at, { ...row, side, slot, sha256 });
  }
  return [...latest.values()];
}

/** The match's MOSS files still kept: the latest of each player. */
export function mossFiles(db: Pick<Db, 'select'>, matchId: number) {
  const rows = db
    .select()
    .from(evidence)
    .where(
      and(eq(evidence.matchId, matchId), eq(evidence.kind, 'moss'), isNull(evidence.deletedAt)),
    )
    .orderBy(desc(evidence.at), desc(evidence.id))
    .all();
  const latest = new Map<number, (typeof rows)[number]>();
  for (const row of rows)
    if (row.playerId !== null && !latest.has(row.playerId)) latest.set(row.playerId, row);
  return [...latest.values()];
}

export interface MossCheck {
  /** `moss.required`: off, the files are welcome but block nothing. */
  required: boolean;
  /** Where the players owing a file come from (`moss.players_from`), or slots for the season. */
  from: MossPlayersFrom | 'slots';
  sides: MossSides;
  gaps: MossGap[];
}

export function mossCheck(db: Pick<Db, 'select'>, found: LeagueMatch): MossCheck {
  const settings = mossSettings(db, found);
  if (inSlots(db, found)) {
    return {
      required: settings?.required ?? false,
      from: 'slots',
      sides: { a: [], b: [] },
      gaps: mossSlotGaps(mossSlotFiles(db, found.id), playersPerSide(db, found.competitionId)),
    };
  }
  const sides = mossSides(db, found);
  return {
    required: settings?.required ?? false,
    from: settings?.players_from ?? 'lineup',
    sides,
    gaps: mossGaps({ sides, teamSize: playersPerSide(db, found.competitionId) }),
  };
}

/** A file this person may send: a player's, or a slot's (named by the page). */
export interface MossUploadTarget {
  playerId: number | null;
  slot: number | null;
  name: string;
  side: Side;
  hasFile: boolean;
}

/**
 * The players whose file this person may send: their own, when the replays show them, and as an
 * official or captain of a side, its players. Staff may send anyone's. In slots, the slots of
 * the sides they act for, every slot for staff.
 */
export function mossTargets(
  db: Pick<Db, 'select'>,
  uploaderId: number,
  found: LeagueMatch,
  staff: boolean,
): MossUploadTarget[] {
  const held = matchRolesOf(db, uploaderId, found.seasonId);
  if (inSlots(db, found)) {
    const files = mossSlotFiles(db, found.id);
    return (['a', 'b'] as const).flatMap((side) =>
      staff || actsForSide(held, found, side)
        ? Array.from({ length: playersPerSide(db, found.competitionId) }, (_, i) => ({
            playerId: null,
            slot: i + 1,
            name: '',
            side,
            hasFile: files.some((file) => file.side === side && file.slot === i + 1),
          }))
        : [],
    );
  }
  const sides = mossSides(db, found);
  return (['a', 'b'] as const).flatMap((side) =>
    sides[side].flatMap((p) =>
      p.playerId !== null && (staff || p.playerId === uploaderId || actsForSide(held, found, side))
        ? [{ playerId: p.playerId, slot: null, name: p.name, side, hasFile: p.hasFile }]
        : [],
    ),
  );
}

export type MossUploadError =
  'not_played' | 'not_allowed' | 'too_large' | 'empty' | 'bad_key' | 'not_zip' | 'duplicate';

/**
 * Who may send this file: a player's, by them, an official or captain of their side, or staff,
 * with the side the players are on; a slot's, of a season in slots, by an official or captain of
 * its side, or staff.
 */
function checkTarget(
  db: Pick<Db, 'select'>,
  found: LeagueMatch,
  input: { uploaderId: number; staff: boolean } & MossTarget,
): { ok: true; side: Side } | { ok: false; error: MossUploadError } {
  const slots = inSlots(db, found);
  if ('slot' in input) {
    if (!slots || input.slot < 1 || input.slot > playersPerSide(db, found.competitionId)) {
      return { ok: false, error: 'not_played' };
    }
    const mayAct =
      input.staff ||
      actsForSide(matchRolesOf(db, input.uploaderId, found.seasonId), found, input.side);
    return mayAct ? { ok: true, side: input.side } : { ok: false, error: 'not_allowed' };
  }
  // In slots, a file belongs to no player.
  if (slots) return { ok: false, error: 'not_played' };
  const side = mossSideOf(mossSides(db, found), input.playerId);
  if (side === null) return { ok: false, error: 'not_played' };
  const mayAct =
    input.staff ||
    input.playerId === input.uploaderId ||
    actsForSide(matchRolesOf(db, input.uploaderId, found.seasonId), found, side);
  return mayAct ? { ok: true, side } : { ok: false, error: 'not_allowed' };
}

/** A link for one MOSS file of a player who played, or of a slot, to a key for this upload only. */
export async function signMossUpload(
  db: Pick<Db, 'select'>,
  objects: ObjectStore,
  found: LeagueMatch,
  input: { uploaderId: number; staff: boolean; name: string; size: number } & MossTarget,
): Promise<({ ok: true; key: string } & SignedPut) | { ok: false; error: MossUploadError }> {
  if (input.size <= 0) return { ok: false, error: 'empty' };
  if (!/\.zip$/i.test(input.name)) return { ok: false, error: 'not_zip' };
  if (input.size > MOSS_MAX_BYTES) return { ok: false, error: 'too_large' };
  const target = checkTarget(db, found, input);
  if (!target.ok) return target;
  const owner =
    'slot' in input ? `slot-${input.side}${String(input.slot)}` : String(input.playerId);
  const key = `evidence/${String(found.id)}/moss/${owner}-${randomBytes(16).toString('hex')}.zip`;
  const signed = await objects.signPut(key, {
    size: input.size,
    contentType: MOSS_TYPE,
    expiresInS: MOSS_UPLOAD_EXPIRY_S,
  });
  return { ok: true, key, ...signed };
}

/** Whether the key was made for this match and this player or slot. */
function keyFits(key: string, matchId: number, target: MossTarget): boolean {
  const parts = MOSS_KEY.exec(key);
  if (!parts || Number(parts[1]) !== matchId) return false;
  return 'slot' in target
    ? parts[3] === target.side && Number(parts[4]) === target.slot
    : parts[2] !== undefined && Number(parts[2]) === target.playerId;
}

/**
 * The browser says the file is up: kept as the player's (or the slot's) MOSS file, staff-only. A
 * file sent again replaces the earlier one, which is deleted, unless staff hold the match's
 * files. A slot's file already in another slot of the match is refused and deleted.
 */
export async function storeMoss(
  db: Db,
  objects: ObjectStore,
  found: LeagueMatch,
  input: { uploaderId: number; staff: boolean; key: string } & MossTarget,
  now: number,
): Promise<{ ok: true; evidenceId: number } | { ok: false; error: MossUploadError | 'missing' }> {
  const target: MossTarget =
    'slot' in input ? { side: input.side, slot: input.slot } : { playerId: input.playerId };
  if (!keyFits(input.key, found.id, target)) return { ok: false, error: 'bad_key' };
  const allowed = checkTarget(db, found, input);
  if (!allowed.ok) return allowed;
  const size = await objects.size(input.key);
  if (size === null || size === 0 || size > MOSS_MAX_BYTES) return { ok: false, error: 'missing' };
  // Read the first bytes only: anything but a zip is no MOSS file, and is not kept.
  if (!isZip(await objects.head(input.key, 4))) {
    await objects.delete(input.key).catch(() => undefined);
    return { ok: false, error: 'not_zip' };
  }
  // Only a slot's file is hashed: reading the whole file back is the price of comparing them.
  const sha256 = 'slot' in target ? await objects.sha256(input.key) : null;
  if ('slot' in target && sha256 === null) return { ok: false, error: 'missing' };
  const held = isHeld(db, found.id);
  const replacedOf = (tx: Pick<Db, 'select'>) =>
    'slot' in target
      ? mossSlotFiles(tx, found.id).filter(
          (row) => row.side === target.side && row.slot === target.slot,
        )
      : mossFiles(tx, found.id).filter((row) => row.playerId === target.playerId);
  const replaced = replacedOf(db);
  const evidenceId = db.transaction((tx): number | 'duplicate' => {
    const existing = tx
      .select({ id: evidence.id })
      .from(evidence)
      .where(eq(evidence.objectKey, input.key))
      .get();
    if (existing) return existing.id;
    // Checked in the transaction, so two uploads of one file at once cannot both pass.
    if (
      'slot' in target &&
      sha256 !== null &&
      isDuplicateMoss(mossSlotFiles(tx, found.id), { ...target, sha256 })
    ) {
      return 'duplicate';
    }
    if (!held) {
      for (const row of replacedOf(tx)) {
        tx.update(evidence).set({ deletedAt: now }).where(eq(evidence.id, row.id)).run();
      }
    }
    return tx
      .insert(evidence)
      .values({
        matchId: found.id,
        kind: 'moss',
        objectKey: input.key,
        uploadedBy: input.uploaderId,
        ...('slot' in target
          ? { mossSide: target.side, mossSlot: target.slot, sha256 }
          : { playerId: target.playerId }),
        visibility: 'staff',
        at: now,
      })
      .returning({ id: evidence.id })
      .get().id;
  });
  if (evidenceId === 'duplicate') {
    await objects.delete(input.key).catch(() => undefined);
    return { ok: false, error: 'duplicate' };
  }
  if (!held) {
    for (const row of replaced) {
      if (row.objectKey && row.objectKey !== input.key) {
        // The row says it is gone; a file left over costs space, never privacy.
        await objects.delete(row.objectKey).catch(() => undefined);
      }
    }
  }
  return { ok: true, evidenceId };
}

// ---------------------------------------------------------------------------------------------
// Staff: open a file, hold the match's files during an investigation, release them

export type MossStaffError =
  'not_linked' | 'not_staff' | 'not_found' | 'reason_required' | 'already_held' | 'not_held';

/** A MOSS file for staff of its match's league only, never public: where it is, and its name. */
export function openMoss(
  db: Pick<Db, 'select'>,
  actor: Actor,
  evidenceId: number,
): { ok: true; key: string; fileName: string } | { ok: false; error: MossStaffError } {
  const row = db.select().from(evidence).where(eq(evidence.id, evidenceId)).get();
  if (row?.kind !== 'moss') return { ok: false, error: 'not_found' };
  const staff = requireStaff(db, actor, { matchId: row.matchId });
  if (!staff.ok) return staff;
  const [found] = listLeagueMatches(db, { matchId: row.matchId });
  if (found?.competitionId !== staff.league.competition.id || !row.objectKey || row.deletedAt) {
    return { ok: false, error: 'not_found' };
  }
  const name =
    row.mossSide !== null && row.mossSlot !== null
      ? `slot-${row.mossSide}${String(row.mossSlot)}`
      : db
          .select({ slug: player.slug })
          .from(player)
          .where(eq(player.id, row.playerId ?? 0))
          .get()?.slug;
  const extension = /\.([a-z0-9]{1,8})$/.exec(row.objectKey)?.[1] ?? 'bin';
  return {
    ok: true,
    key: row.objectKey,
    fileName: `moss-match-${String(row.matchId)}-${name ?? 'player'}.${extension}`,
  };
}

/**
 * Staff hold, or release, the match's MOSS files (M-47): held files are deleted neither at the
 * season's close nor after the retention, until staff release them. With a reason to hold;
 * audited both ways.
 */
export function setMossHold(
  db: Db,
  actor: Actor,
  request: { matchId: number; hold: boolean; reason: string },
  now: number,
): { ok: true } | { ok: false; error: MossStaffError } {
  const staff = requireStaff(db, actor, { matchId: request.matchId });
  if (!staff.ok) return staff;
  const { league } = staff;
  const reason = request.reason.trim().slice(0, 500);
  if (request.hold && reason === '') return { ok: false, error: 'reason_required' };
  return db.transaction((tx) => {
    const [found] = listLeagueMatches(tx, { matchId: request.matchId });
    if (found?.competitionId !== league.competition.id) return { ok: false, error: 'not_found' };
    const held = isHeld(tx, found.id);
    if (request.hold && held) return { ok: false, error: 'already_held' };
    if (!request.hold && !held) return { ok: false, error: 'not_held' };
    const staffPlayer = ensurePlayer(
      tx,
      { orgId: league.org.id, discordUserId: actor.user.id, displayName: actor.user.displayName },
      now,
    );
    tx.update(match)
      .set(
        request.hold
          ? { mossHeldAt: now, mossHeldBy: staffPlayer.id, mossHoldReason: reason }
          : { mossHeldAt: null, mossHeldBy: null, mossHoldReason: null },
      )
      .where(eq(match.id, found.id))
      .run();
    tx.insert(auditLog)
      .values({
        actorPlayerId: staffPlayer.id,
        actorKind: 'user',
        action: request.hold ? 'match.moss_hold' : 'match.moss_release',
        entity: 'match',
        entityId: String(found.id),
        beforeJson: { held },
        afterJson: { held: request.hold, ...(reason ? { reason } : {}) },
        at: now,
      })
      .run();
    return { ok: true };
  });
}

/** What staff see of a match's MOSS files: who owes one (or each slot), the files, the hold. */
export function mossOverview(db: Pick<Db, 'select'>, found: LeagueMatch) {
  const check = mossCheck(db, found);
  const files = new Map(mossFiles(db, found.id).map((row) => [row.playerId, row.id]));
  const slotFiles = mossSlotFiles(db, found.id);
  const hold = db
    .select({ at: match.mossHeldAt, reason: match.mossHoldReason })
    .from(match)
    .where(eq(match.id, found.id))
    .get();
  const rows = (side: Side): { name: string; slot: number | null; evidenceId: number | null }[] =>
    check.from === 'slots'
      ? Array.from({ length: playersPerSide(db, found.competitionId) }, (_, i) => ({
          name: '',
          slot: i + 1,
          evidenceId:
            slotFiles.find((file) => file.side === side && file.slot === i + 1)?.id ?? null,
        }))
      : check.sides[side].map((p) => ({
          name: p.name,
          slot: null,
          evidenceId: p.playerId === null ? null : (files.get(p.playerId) ?? null),
        }));
  return {
    required: check.required,
    gaps: check.gaps,
    sides: { a: rows('a'), b: rows('b') },
    held: hold?.at ? { at: hold.at, reason: hold.reason ?? '' } : null,
  };
}
export type MossOverview = ReturnType<typeof mossOverview>;
