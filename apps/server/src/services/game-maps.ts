import { createHash } from 'node:crypto';
import { schema, type Db } from '@ligo/db';
import { gameInfo, type Title } from '@ligo/titles';
import { and, asc, eq, isNotNull, ne } from 'drizzle-orm';
import type { EvidenceStore } from '../assets/evidence-store.ts';
import { imageTypeOf, type ImageType } from './evidence.ts';
import { isLigoAdminPlayer } from './ligo-admin.ts';

// Each game's maps (maintainer, 12 December 2026): the Ligo admin names them, uploads their
// pictures and retires them on `/admin/ligo/games/:title`, so a new game or a new season's map
// needs no code. Game art is used as Ubisoft and Riot allow it, never for profit (section 12).
// Pictures are public: a route serves the picture of a map, and nothing else of the store.

const { auditLog, gameMap } = schema;

/** A map's key for its picture: `Kafe Dostoyevsky` → `kafedostoyevsky`. */
export const mapKey = (name: string): string => name.toLowerCase().replace(/[^a-z0-9]/g, '');

const NAME_MAX_LENGTH = 40;
/** An official map picture is a few hundred kilobytes; more is a file not meant for a page. */
export const MAP_PICTURE_MAX_BYTES = 2 * 1024 * 1024;
/** A picture's file name under its game: its content's hash and its type's extension. */
const PICTURE_FILE = /^[0-9a-f]{64}\.(?:png|jpg|webp)$/;
const EXTENSIONS: Record<ImageType, string> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/webp': 'webp',
};
const TYPES: Record<string, ImageType> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  webp: 'image/webp',
};

export interface GameMapView {
  id: number;
  key: string;
  name: string;
  pictureKey: string | null;
  /** Whether the map has a cinematic for the stream (`map-videos.ts`). */
  hasVideo: boolean;
  retired: boolean;
}

export type GameMapError =
  | 'not_allowed'
  | 'not_found'
  | 'unknown_game'
  | 'invalid_name'
  | 'taken'
  | 'invalid_picture'
  | 'picture_too_big';
type Reply = { ok: true } | { ok: false; error: GameMapError };

/** A game's maps, those in play first, each group by name. */
export function gameMapsOf(db: Pick<Db, 'select'>, title: Title): GameMapView[] {
  return db
    .select()
    .from(gameMap)
    .where(eq(gameMap.title, title))
    .orderBy(asc(gameMap.name))
    .all()
    .map((row) => ({
      id: row.id,
      key: row.key,
      name: row.name,
      pictureKey: row.pictureKey,
      hasVideo: row.videoKey !== null,
      retired: row.retiredAt !== null,
    }))
    .sort((a, b) => Number(a.retired) - Number(b.retired));
}

/** The address of each uploaded picture of a game, by map key; a map without one is left out. */
export function mapPictureUrls(db: Pick<Db, 'select'>, title: Title): Record<string, string> {
  const rows = db
    .select({ key: gameMap.key, pictureKey: gameMap.pictureKey })
    .from(gameMap)
    .where(and(eq(gameMap.title, title), isNotNull(gameMap.pictureKey)))
    .all();
  // Served under `/static/`, a path no organisation can take (`RESERVED_ORG_SLUGS`).
  return Object.fromEntries(rows.map((row) => [row.key, `/static/${row.pictureKey ?? ''}`]));
}

/** A map's picture to serve, by its file name; null for any file no map of the game shows. */
export async function mapPictureFile(
  db: Pick<Db, 'select'>,
  store: EvidenceStore,
  title: Title,
  file: string,
): Promise<{ type: ImageType; data: Uint8Array } | null> {
  if (!PICTURE_FILE.test(file)) return null;
  const key = `maps/${title}/${file}`;
  const shown = db
    .select({ id: gameMap.id })
    .from(gameMap)
    .where(and(eq(gameMap.title, title), eq(gameMap.pictureKey, key)))
    .get();
  if (!shown) return null;
  const data = await store.read(key);
  const type = TYPES[file.split('.').at(-1) ?? ''];
  return data && type ? { type, data } : null;
}

const tidyName = (name: string): { name: string; key: string } | null => {
  const tidy = name.trim().replace(/\s+/g, ' ');
  const key = mapKey(tidy);
  return key === '' || tidy.length > NAME_MAX_LENGTH ? null : { name: tidy, key };
};

/** Every change to a map is audited, its video's too (`map-videos.ts`). */
export const auditGameMap = (
  db: Pick<Db, 'insert'>,
  actor: number,
  action: string,
  entityId: number,
  before: Record<string, unknown> | null,
  after: Record<string, unknown>,
  now: number,
) =>
  db
    .insert(auditLog)
    .values({
      actorPlayerId: actor,
      actorKind: 'user',
      action,
      entity: 'game_map',
      entityId: String(entityId),
      beforeJson: before,
      afterJson: after,
      at: now,
    })
    .run();

/** The Ligo admin adds a map to a game Ligo describes. */
export function addGameMap(db: Db, actor: number, title: Title, name: string, now: number): Reply {
  if (!isLigoAdminPlayer(db, actor)) return { ok: false, error: 'not_allowed' };
  if (!gameInfo(title)) return { ok: false, error: 'unknown_game' };
  const tidy = tidyName(name);
  if (!tidy) return { ok: false, error: 'invalid_name' };
  return db.transaction((tx) => {
    const taken = tx
      .select({ id: gameMap.id })
      .from(gameMap)
      .where(and(eq(gameMap.title, title), eq(gameMap.key, tidy.key)))
      .get();
    if (taken) return { ok: false as const, error: 'taken' as const };
    const row = tx
      .insert(gameMap)
      .values({ title, key: tidy.key, name: tidy.name, createdAt: now })
      .returning()
      .get();
    auditGameMap(tx, actor, 'game_map.add', row.id, null, { title, ...tidy }, now);
    return { ok: true as const };
  });
}

/** The maps whose picture the server ships that the game's list does not have yet. */
export function missingKnownMaps(db: Pick<Db, 'select'>, title: Title): string[] {
  const have = new Set(gameMapsOf(db, title).map((map) => map.key));
  return (gameInfo(title)?.knownMaps ?? []).filter((name) => !have.has(mapKey(name)));
}

/** The Ligo admin adds, in one step, the maps whose picture the server ships; audited once. */
export function addKnownMaps(db: Db, actor: number, title: Title, now: number): Reply {
  if (!isLigoAdminPlayer(db, actor)) return { ok: false, error: 'not_allowed' };
  if (!gameInfo(title)) return { ok: false, error: 'unknown_game' };
  return db.transaction((tx) => {
    const names = missingKnownMaps(tx, title);
    if (names.length === 0) return { ok: true as const };
    const rows = tx
      .insert(gameMap)
      .values(names.map((name) => ({ title, key: mapKey(name), name, createdAt: now })))
      .returning()
      .all();
    auditGameMap(tx, actor, 'game_map.add_known', rows[0]?.id ?? 0, null, { title, names }, now);
    return { ok: true as const };
  });
}

/** Renames a map; its key follows, so a season's pool finds it under its new name. */
export function renameGameMap(db: Db, actor: number, id: number, name: string, now: number): Reply {
  if (!isLigoAdminPlayer(db, actor)) return { ok: false, error: 'not_allowed' };
  const tidy = tidyName(name);
  if (!tidy) return { ok: false, error: 'invalid_name' };
  return db.transaction((tx) => {
    const row = tx.select().from(gameMap).where(eq(gameMap.id, id)).get();
    if (!row) return { ok: false as const, error: 'not_found' as const };
    const taken = tx
      .select({ id: gameMap.id })
      .from(gameMap)
      .where(and(eq(gameMap.title, row.title), eq(gameMap.key, tidy.key), ne(gameMap.id, id)))
      .get();
    if (taken) return { ok: false as const, error: 'taken' as const };
    tx.update(gameMap).set(tidy).where(eq(gameMap.id, id)).run();
    auditGameMap(tx, actor, 'game_map.rename', id, { name: row.name }, { name: tidy.name }, now);
    return { ok: true as const };
  });
}

/** Retires a map from the game's play, or brings it back. */
export function setGameMapRetired(
  db: Db,
  actor: number,
  id: number,
  retired: boolean,
  now: number,
): Reply {
  if (!isLigoAdminPlayer(db, actor)) return { ok: false, error: 'not_allowed' };
  return db.transaction((tx) => {
    const row = tx.select().from(gameMap).where(eq(gameMap.id, id)).get();
    if (!row) return { ok: false as const, error: 'not_found' as const };
    tx.update(gameMap)
      .set({ retiredAt: retired ? now : null })
      .where(eq(gameMap.id, id))
      .run();
    const action = retired ? 'game_map.retire' : 'game_map.restore';
    auditGameMap(tx, actor, action, id, { retiredAt: row.retiredAt }, { name: row.name }, now);
    return { ok: true as const };
  });
}

/**
 * Keeps a map's new picture. The file is untrusted: its own first bytes must show a PNG, JPEG or
 * WebP. It is stored under its content's hash, so the same file is kept once.
 */
export async function setGameMapPicture(
  db: Db,
  store: EvidenceStore,
  actor: number,
  id: number,
  data: Uint8Array,
  now: number,
): Promise<Reply> {
  if (!isLigoAdminPlayer(db, actor)) return { ok: false, error: 'not_allowed' };
  if (data.length > MAP_PICTURE_MAX_BYTES) return { ok: false, error: 'picture_too_big' };
  const type = imageTypeOf(data);
  if (!type) return { ok: false, error: 'invalid_picture' };
  const row = db.select().from(gameMap).where(eq(gameMap.id, id)).get();
  if (!row) return { ok: false, error: 'not_found' };
  const sha256 = createHash('sha256').update(data).digest('hex');
  const pictureKey = `maps/${row.title}/${sha256}.${EXTENSIONS[type]}`;
  await store.put(pictureKey, data);
  db.transaction((tx) => {
    tx.update(gameMap).set({ pictureKey }).where(eq(gameMap.id, id)).run();
    auditGameMap(
      tx,
      actor,
      'game_map.picture',
      id,
      { pictureKey: row.pictureKey },
      { pictureKey },
      now,
    );
  });
  return { ok: true };
}
