import { randomBytes } from 'node:crypto';
import { schema, type Db } from '@ligo/db';
import type { ObjectStore, SignedPut } from '@ligo/storage';
import type { Title } from '@ligo/titles';
import { and, asc, eq, isNotNull } from 'drizzle-orm';
import { auditGameMap, mapKey } from './game-maps.ts';
import { isLigoAdminPlayer } from './ligo-admin.ts';

// Each map's cinematic (maintainer, 15 December 2026): a short video the Ligo admin uploads on
// `/admin/ligo/games/:title`, played by the stream's "Cinématiques" scene before a match and
// during breaks. Files go straight to storage through a signed link, as MOSS files do: a video is
// too large to pass through the server. Only a caster's scenes are given one.

const { gameMap } = schema;

/** Half a minute at 1080p is 15 to 60 MB; more is a file not made for a stream. */
export const MAP_VIDEO_MAX_BYTES = 80 * 1024 * 1024;
export const MAP_VIDEO_UPLOAD_EXPIRY_S = 1800;

const TYPES = { mp4: 'video/mp4', webm: 'video/webm' } as const;
type Extension = keyof typeof TYPES;
export type VideoType = (typeof TYPES)[Extension];

/** A video's file name: its map, then one random part per upload, so a key is never guessed. */
const VIDEO_FILE = /^([1-9]\d{0,9})-[0-9a-f]{32}\.(mp4|webm)$/;

export type MapVideoError =
  'not_allowed' | 'not_found' | 'invalid_video' | 'video_too_big' | 'video_missing';
type Failure = { ok: false; error: MapVideoError };

/** What the file is by its own first bytes: an MP4 names its brand, a WebM starts with EBML. */
function videoTypeOf(head: Uint8Array | null): Extension | null {
  if (!head || head.length < 12) return null;
  const text = (from: number, to: number) => String.fromCharCode(...head.slice(from, to));
  if (text(4, 8) === 'ftyp') return 'mp4';
  return head[0] === 0x1a && head[1] === 0x45 && head[2] === 0xdf && head[3] === 0xa3
    ? 'webm'
    : null;
}

const mapOf = (db: Pick<Db, 'select'>, title: Title, mapId: number) =>
  db
    .select()
    .from(gameMap)
    .where(and(eq(gameMap.id, mapId), eq(gameMap.title, title)))
    .get();

/** A link for one video of a map, to a key for this upload only. */
export async function signMapVideo(
  db: Pick<Db, 'select'>,
  objects: ObjectStore,
  actor: number,
  input: { title: Title; mapId: number; name: string; size: number },
): Promise<({ ok: true; key: string } & SignedPut) | Failure> {
  if (!isLigoAdminPlayer(db, actor)) return { ok: false, error: 'not_allowed' };
  const extension = /\.(mp4|webm)$/i.exec(input.name)?.[1]?.toLowerCase();
  if ((extension !== 'mp4' && extension !== 'webm') || !Number.isInteger(input.size))
    return { ok: false, error: 'invalid_video' };
  if (input.size <= 0) return { ok: false, error: 'invalid_video' };
  if (input.size > MAP_VIDEO_MAX_BYTES) return { ok: false, error: 'video_too_big' };
  if (!mapOf(db, input.title, input.mapId)) return { ok: false, error: 'not_found' };
  const file = `${String(input.mapId)}-${randomBytes(16).toString('hex')}.${extension}`;
  const key = `clips/${input.title}/${file}`;
  const signed = await objects.signPut(key, {
    size: input.size,
    contentType: TYPES[extension],
    expiresInS: MAP_VIDEO_UPLOAD_EXPIRY_S,
  });
  return { ok: true, key, ...signed };
}

/**
 * The browser says the file is up: it becomes the map's video, and the one it replaces is
 * deleted. The file is untrusted: anything but a video of the type it was signed as is deleted.
 */
export async function storeMapVideo(
  db: Db,
  objects: ObjectStore,
  actor: number,
  input: { title: Title; mapId: number; key: string },
  now: number,
): Promise<{ ok: true } | Failure> {
  if (!isLigoAdminPlayer(db, actor)) return { ok: false, error: 'not_allowed' };
  const folder = `clips/${input.title}/`;
  const file = input.key.startsWith(folder)
    ? VIDEO_FILE.exec(input.key.slice(folder.length))
    : null;
  if (!file || Number(file[1]) !== input.mapId) return { ok: false, error: 'video_missing' };
  if (!mapOf(db, input.title, input.mapId)) return { ok: false, error: 'not_found' };
  const size = await objects.size(input.key);
  if (size === null) return { ok: false, error: 'video_missing' };
  if (size > MAP_VIDEO_MAX_BYTES || videoTypeOf(await objects.head(input.key, 12)) !== file[2]) {
    await objects.delete(input.key).catch(() => undefined);
    return { ok: false, error: 'invalid_video' };
  }
  return setVideo(db, objects, actor, input, input.key, now);
}

/** Takes a map's video away, and deletes its file. */
export function removeMapVideo(
  db: Db,
  objects: ObjectStore,
  actor: number,
  input: { title: Title; mapId: number },
  now: number,
): Promise<{ ok: true } | Failure> {
  return setVideo(db, objects, actor, input, null, now);
}

async function setVideo(
  db: Db,
  objects: ObjectStore,
  actor: number,
  { title, mapId }: { title: Title; mapId: number },
  videoKey: string | null,
  now: number,
): Promise<{ ok: true } | Failure> {
  if (!isLigoAdminPlayer(db, actor)) return { ok: false, error: 'not_allowed' };
  const before = db.transaction((tx) => {
    const row = mapOf(tx, title, mapId);
    // The same file said twice (a page sent again) changes nothing.
    if (!row || row.videoKey === videoKey) return row;
    tx.update(gameMap).set({ videoKey }).where(eq(gameMap.id, mapId)).run();
    const action = videoKey === null ? 'game_map.video_remove' : 'game_map.video';
    const change = { before: { videoKey: row.videoKey }, after: { name: row.name, videoKey } };
    auditGameMap(tx, actor, action, mapId, change.before, change.after, now);
    return row;
  });
  if (!before) return { ok: false, error: 'not_found' };
  if (before.videoKey !== null && before.videoKey !== videoKey) {
    // No map shows it any more; a file left over only costs space.
    await objects.delete(before.videoKey).catch(() => undefined);
  }
  return { ok: true };
}

/**
 * The file names of the videos a scene plays: those of the season's map pool in its order, or of
 * every map in play without a pool. Maps without a video are left out.
 */
export function mapVideoFiles(
  db: Pick<Db, 'select'>,
  title: Title,
  pool: readonly string[],
): string[] {
  const rows = db
    .select({ key: gameMap.key, videoKey: gameMap.videoKey, retiredAt: gameMap.retiredAt })
    .from(gameMap)
    .where(and(eq(gameMap.title, title), isNotNull(gameMap.videoKey)))
    .orderBy(asc(gameMap.name))
    .all();
  const shown =
    pool.length === 0
      ? rows.filter((row) => row.retiredAt === null)
      : pool.flatMap((name) => rows.find((row) => row.key === mapKey(name)) ?? []);
  return shown.map((row) => row.videoKey?.split('/').at(-1) ?? '');
}

/** A video to serve, by its file name; null for any file that is no map's video now. */
export function mapVideoFile(
  db: Pick<Db, 'select'>,
  title: Title,
  file: string,
): { key: string; type: VideoType } | null {
  const extension = VIDEO_FILE.exec(file)?.[2];
  if (extension !== 'mp4' && extension !== 'webm') return null;
  const key = `clips/${title}/${file}`;
  const shown = db
    .select({ id: gameMap.id })
    .from(gameMap)
    .where(and(eq(gameMap.title, title), eq(gameMap.videoKey, key)))
    .get();
  return shown ? { key, type: TYPES[extension] } : null;
}
