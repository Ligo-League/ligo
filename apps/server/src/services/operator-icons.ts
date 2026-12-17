import { createHash } from 'node:crypto';
import { schema, type Db } from '@ligo/db';
import { gameInfo, type Title } from '@ligo/titles';
import { and, asc, eq, isNotNull } from 'drizzle-orm';
import type { EvidenceStore } from '../assets/evidence-store.ts';
import { imageTypeOf, type ImageType } from './evidence.ts';
import { isLigoAdminPlayer } from './ligo-admin.ts';

// Each game's operator icons (maintainer, 14 December 2026): the Ligo admin uploads them on
// `/admin/ligo/games/:title`, many files at once, each named after its operator (`ash.png`,
// `jager.webp`). Pages show an operator's icon beside their name, and their initials while it has
// none. Game art is used as the publishers allow it, never for profit (section 12). Icons are
// public: a route serves the icon of an operator, and nothing else of the store.

const {
  auditLog,
  operatorArt,
  operatorIcon,
  roundPlayer,
  replaySegment,
  match,
  stage,
  season,
  competition,
} = schema;

/**
 * An operator's two pictures: the small square icon of the pages, and the large one, on a
 * transparent background, of the stream's MVP scenes (maintainer, 17 December 2026). Both are
 * uploaded, kept and served the same way.
 */
export type OperatorPicture = 'icon' | 'art';
const PICTURES = {
  icon: { table: operatorIcon, folder: 'operators', entity: 'operator_icon' },
  // The same columns as the icons' table: only the name differs, which the queries read from it.
  art: {
    table: operatorArt as unknown as typeof operatorIcon,
    folder: 'operator-art',
    entity: 'operator_art',
  },
} as const;

// Letters NFD does not split from their accent: `Nøkk` must find `nokk.png`.
const FOLDED: Readonly<Record<string, string>> = { ø: 'o', æ: 'ae', œ: 'oe', ß: 'ss', ł: 'l' };

/** An operator's key for their icon: `Jäger` → `jager`, `Nøkk` → `nokk`, `Capitão` → `capitao`. */
export const operatorKey = (name: string): string =>
  name
    .toLowerCase()
    .replace(/[øæœßł]/g, (letter) => FOLDED[letter] ?? '')
    .normalize('NFD')
    .replace(/[^a-z0-9]/g, '');

/** An operator icon is a few kilobytes; more is a file not meant for a 20-pixel chip. */
export const OPERATOR_ICON_MAX_BYTES = 512 * 1024;
/** A large picture fills half the height of a 1080p scene. */
export const OPERATOR_ART_MAX_BYTES = 1024 * 1024;
const MAX_BYTES = { icon: OPERATOR_ICON_MAX_BYTES, art: OPERATOR_ART_MAX_BYTES } as const;
/** A game's whole set in one go: R6 has about 75 operators. */
export const OPERATOR_ICONS_MAX_FILES = 120;
/** What one upload may weigh, so a whole set fits and a larger body is refused before it is read. */
export const OPERATOR_ICONS_MAX_BODY = 24 * 1024 * 1024;
const KEY_MAX_LENGTH = 30;
const ICON_FILE = /^[0-9a-f]{64}\.(?:png|jpg|webp)$/;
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

export interface OperatorIconView {
  key: string;
  url: string;
}

export type OperatorIconError = 'not_allowed' | 'unknown_game' | 'not_found' | 'no_icons';
/** `skipped`: the files not kept (not a picture, too big, or a name without letters). */
type UploadReply =
  { ok: true; saved: number; skipped: string[] } | { ok: false; error: OperatorIconError };

const urlOf = (pictureKey: string) => `/static/${pictureKey}`;

/** A game's icons, by key. */
export function operatorIconsOf(
  db: Pick<Db, 'select'>,
  title: Title,
  picture: OperatorPicture = 'icon',
): OperatorIconView[] {
  const { table } = PICTURES[picture];
  return db
    .select({ key: table.key, pictureKey: table.pictureKey })
    .from(table)
    .where(eq(table.title, title))
    .orderBy(asc(table.key))
    .all()
    .map((row) => ({ key: row.key, url: urlOf(row.pictureKey) }));
}

/** The address of each icon of a game, by operator key; pages look a name up with `operatorKey`. */
export function operatorIconUrls(
  db: Pick<Db, 'select'>,
  title: Title,
  picture: OperatorPicture = 'icon',
): Record<string, string> {
  return Object.fromEntries(
    operatorIconsOf(db, title, picture).map((icon) => [icon.key, icon.url]),
  );
}

/** The operators the game's replays name that have no icon yet, so the admin knows what is left. */
export function operatorsWithoutIcon(
  db: Pick<Db, 'select' | 'selectDistinct'>,
  title: Title,
  picture: OperatorPicture = 'icon',
): string[] {
  const have = new Set(operatorIconsOf(db, title, picture).map((icon) => icon.key));
  const names = db
    .selectDistinct({ name: roundPlayer.operator })
    .from(roundPlayer)
    .innerJoin(replaySegment, eq(roundPlayer.segmentId, replaySegment.id))
    .innerJoin(match, eq(replaySegment.matchId, match.id))
    .innerJoin(stage, eq(match.stageId, stage.id))
    .innerJoin(season, eq(stage.seasonId, season.id))
    .innerJoin(competition, eq(season.competitionId, competition.id))
    .where(and(eq(competition.title, title), isNotNull(roundPlayer.operator)))
    .all();
  const missing = new Map<string, string>();
  for (const { name } of names) {
    const key = operatorKey(name ?? '');
    if (key !== '' && !have.has(key) && !missing.has(key)) missing.set(key, name ?? '');
  }
  return [...missing.values()].sort((a, b) => a.localeCompare(b));
}

/** An icon to serve, by its file name; null for any file no operator of the game shows. */
export async function operatorIconFile(
  db: Pick<Db, 'select'>,
  store: EvidenceStore,
  title: Title,
  file: string,
  picture: OperatorPicture = 'icon',
): Promise<{ type: ImageType; data: Uint8Array } | null> {
  if (!ICON_FILE.test(file)) return null;
  const { table, folder } = PICTURES[picture];
  const key = `${folder}/${title}/${file}`;
  const shown = db
    .select({ id: table.id })
    .from(table)
    .where(and(eq(table.title, title), eq(table.pictureKey, key)))
    .get();
  if (!shown) return null;
  const data = await store.read(key);
  const type = TYPES[file.split('.').at(-1) ?? ''];
  return data && type ? { type, data } : null;
}

/** A file's operator: its name without the extension (`Jäger.png` → `jager`). */
const keyOfFile = (fileName: string): string => {
  const base = fileName.replace(/\.[^.]*$/, '');
  const key = operatorKey(base);
  return key.length > KEY_MAX_LENGTH ? '' : key;
};

/**
 * Keeps the icons sent, each under the operator its file is named after, replacing the one it
 * had. Files are untrusted: their own first bytes must show a PNG, JPEG or WebP, and each is stored
 * under its content's hash. The files that cannot be kept are named back; the others are kept.
 * Audited once for the whole upload.
 */
export async function uploadOperatorIcons(
  db: Db,
  store: EvidenceStore,
  actor: number,
  title: Title,
  files: readonly { name: string; data: Uint8Array }[],
  now: number,
  picture: OperatorPicture = 'icon',
): Promise<UploadReply> {
  const { table, folder, entity } = PICTURES[picture];
  if (!isLigoAdminPlayer(db, actor)) return { ok: false, error: 'not_allowed' };
  if (!gameInfo(title)) return { ok: false, error: 'unknown_game' };
  if (files.length === 0 || files.length > OPERATOR_ICONS_MAX_FILES) {
    return { ok: false, error: 'no_icons' };
  }
  const skipped: string[] = [];
  const kept = new Map<string, string>();
  for (const file of files) {
    const key = keyOfFile(file.name);
    const type = file.data.length <= MAX_BYTES[picture] ? imageTypeOf(file.data) : null;
    if (key === '' || !type) {
      skipped.push(file.name);
      continue;
    }
    const sha256 = createHash('sha256').update(file.data).digest('hex');
    const pictureKey = `${folder}/${title}/${sha256}.${EXTENSIONS[type]}`;
    await store.put(pictureKey, file.data);
    kept.set(key, pictureKey);
  }
  if (kept.size > 0) {
    db.transaction((tx) => {
      for (const [key, pictureKey] of kept) {
        tx.insert(table)
          .values({ title, key, pictureKey, updatedAt: now })
          .onConflictDoUpdate({
            target: [table.title, table.key],
            set: { pictureKey, updatedAt: now },
          })
          .run();
      }
      tx.insert(auditLog)
        .values({
          actorPlayerId: actor,
          actorKind: 'user',
          action: `${entity}.upload`,
          entity,
          entityId: title,
          beforeJson: null,
          afterJson: { title, keys: [...kept.keys()] },
          at: now,
        })
        .run();
    });
  }
  return { ok: true, saved: kept.size, skipped };
}

/** Takes an operator's icon away; the page shows their initials again. */
export function removeOperatorIcon(
  db: Db,
  actor: number,
  title: Title,
  key: string,
  now: number,
  picture: OperatorPicture = 'icon',
): { ok: true } | { ok: false; error: OperatorIconError } {
  if (!isLigoAdminPlayer(db, actor)) return { ok: false, error: 'not_allowed' };
  const { table, entity } = PICTURES[picture];
  return db.transaction((tx) => {
    const row = tx
      .select()
      .from(table)
      .where(and(eq(table.title, title), eq(table.key, key)))
      .get();
    if (!row) return { ok: false as const, error: 'not_found' as const };
    tx.delete(table).where(eq(table.id, row.id)).run();
    tx.insert(auditLog)
      .values({
        actorPlayerId: actor,
        actorKind: 'user',
        action: `${entity}.remove`,
        entity,
        entityId: String(row.id),
        beforeJson: { title, key, pictureKey: row.pictureKey },
        afterJson: null,
        at: now,
      })
      .run();
    return { ok: true as const };
  });
}
