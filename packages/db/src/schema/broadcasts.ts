import { index, integer, sqliteTable, text, uniqueIndex } from 'drizzle-orm/sqlite-core';
import { jsonText } from '../columns.ts';
import { broadcastLiveSchema, broadcastRehearsalSchema, broadcastSettingsSchema } from '../json.ts';
import { match } from './matches.ts';
import { player } from './people.ts';
import { competition } from './structure.ts';

/**
 * A league's stream overlays (design doc section 18; maintainer, 13 December 2026): the match on
 * air, what staff set for the overlays, and the live score. One per competition, so the
 * addresses put in OBS stay the same from one match to the next.
 */
export const broadcast = sqliteTable('broadcast', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  competitionId: integer('competition_id')
    .notNull()
    .unique()
    .references(() => competition.id),
  /** The match the overlays show; null before staff put one on air. */
  matchId: integer('match_id').references(() => match.id),
  settingsJson: jsonText(broadcastSettingsSchema)('settings_json').notNull(),
  liveJson: jsonText(broadcastLiveSchema)('live_json').notNull(),
  createdAt: integer('created_at').notNull(),
  updatedAt: integer('updated_at').notNull(),
});

/**
 * A person's address for a league's overlays. The address is the row's ID and an HMAC of its
 * nonce under the server's secret, so the database holds no usable address; it works while the
 * person is still staff, checked on every request, and until revoked.
 */
export const broadcastLink = sqliteTable(
  'broadcast_link',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    competitionId: integer('competition_id')
      .notNull()
      .references(() => competition.id),
    playerId: integer('player_id')
      .notNull()
      .references(() => player.id),
    nonce: text('nonce').notNull(),
    createdAt: integer('created_at').notNull(),
    revokedAt: integer('revoked_at'),
  },
  (t) => [index('broadcast_link_competition_player_idx').on(t.competitionId, t.playerId)],
);

/**
 * A caster's rehearsal of a broadcast (maintainer, 13 December 2026): one per person and league,
 * shown on their own rehearsal scenes only, so trying the scenes never touches the league's
 * broadcast or a match.
 */
export const broadcastRehearsal = sqliteTable(
  'broadcast_rehearsal',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    competitionId: integer('competition_id')
      .notNull()
      .references(() => competition.id),
    playerId: integer('player_id')
      .notNull()
      .references(() => player.id),
    dataJson: jsonText(broadcastRehearsalSchema)('data_json').notNull(),
    createdAt: integer('created_at').notNull(),
    updatedAt: integer('updated_at').notNull(),
  },
  (t) => [
    uniqueIndex('broadcast_rehearsal_competition_player_idx').on(t.competitionId, t.playerId),
  ],
);
