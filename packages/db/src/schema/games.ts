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
    /** Out of the game's competitive play; kept, so past matches still show it. */
    retiredAt: integer('retired_at'),
    createdAt: integer('created_at').notNull(),
  },
  (t) => [
    unique('game_map_title_key_unique').on(t.title, t.key),
    check('game_map_title_check', oneOf(t.title, TITLES)),
  ],
);
