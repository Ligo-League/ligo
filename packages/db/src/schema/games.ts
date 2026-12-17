import { TITLES } from '@ligo/titles';
import { check, integer, sqliteTable, text, unique } from 'drizzle-orm/sqlite-core';
import { oneOf } from '../columns.ts';

// Each game's maps, set by the Ligo admin on `/admin/ligo/games/:title` (maintainer, 12 December
// 2026), not in code: a name, a picture, and a retirement once the game drops the map. A season's
// map pool names maps; a name's key (`Kafe Dostoyevsky` → `kafedostoyevsky`) finds its picture.
export const gameMap = sqliteTable(
  'game_map',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    title: text('title', { enum: TITLES }).notNull(),
    /** The name in lower case, letters and digits only: how a pool's name finds its map. */
    key: text('key').notNull(),
    name: text('name').notNull(),
    /** The uploaded picture in the server's storage (`maps/<title>/<sha256>.<ext>`); null: none. */
    pictureKey: text('picture_key'),
    /**
     * The map's cinematic for the stream's scenes, in the server's storage
     * (`clips/<title>/<map id>-<random>.<ext>`; maintainer, 15 December 2026); null: none.
     */
    videoKey: text('video_key'),
    /** Out of the game's competitive play; kept, so past matches still show it. */
    retiredAt: integer('retired_at'),
    createdAt: integer('created_at').notNull(),
  },
  (t) => [
    unique('game_map_title_key_unique').on(t.title, t.key),
    check('game_map_title_check', oneOf(t.title, TITLES)),
  ],
);

// Each game's operator (or agent) icons, uploaded by the Ligo admin on `/admin/ligo/games/:title`
// (maintainer, 14 December 2026), many at once, each file named after its operator. A replay's
// operator name finds its icon by the same key (`Jäger` → `jager`).
export const operatorIcon = sqliteTable(
  'operator_icon',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    title: text('title', { enum: TITLES }).notNull(),
    /** The operator's name in lower case, accents dropped, letters and digits only. */
    key: text('key').notNull(),
    /** The icon in the server's storage (`operators/<title>/<sha256>.<ext>`). */
    pictureKey: text('picture_key').notNull(),
    updatedAt: integer('updated_at').notNull(),
  },
  (t) => [
    unique('operator_icon_title_key_unique').on(t.title, t.key),
    check('operator_icon_title_check', oneOf(t.title, TITLES)),
  ],
);

// Each operator's large picture on a transparent background, for the stream's MVP scenes
// (maintainer, 17 December 2026): uploaded and found like the icons, which are small squares.
export const operatorArt = sqliteTable(
  'operator_art',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    title: text('title', { enum: TITLES }).notNull(),
    key: text('key').notNull(),
    /** In the server's storage (`operator-art/<title>/<sha256>.<ext>`). */
    pictureKey: text('picture_key').notNull(),
    updatedAt: integer('updated_at').notNull(),
  },
  (t) => [
    unique('operator_art_title_key_unique').on(t.title, t.key),
    check('operator_art_title_check', oneOf(t.title, TITLES)),
  ],
);
