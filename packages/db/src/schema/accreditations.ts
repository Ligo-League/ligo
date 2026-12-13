import { isNull } from 'drizzle-orm';
import { check, index, integer, sqliteTable, text, uniqueIndex } from 'drizzle-orm/sqlite-core';
import { oneOf } from '../columns.ts';
import { ACCREDITATION_KINDS } from './enums.ts';
import { player } from './people.ts';
import { competition } from './structure.ts';

/** A league-specific accreditation granted to a known player by its staff. */
export const accreditation = sqliteTable(
  'accreditation',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    competitionId: integer('competition_id')
      .notNull()
      .references(() => competition.id),
    playerId: integer('player_id')
      .notNull()
      .references(() => player.id),
    kind: text('kind', { enum: ACCREDITATION_KINDS }).notNull(),
    grantedBy: integer('granted_by')
      .notNull()
      .references(() => player.id),
    grantedAt: integer('granted_at').notNull(),
    revokedAt: integer('revoked_at'),
  },
  (table) => [
    index('accreditation_competition_player_idx').on(table.competitionId, table.playerId),
    uniqueIndex('accreditation_active_player_kind_unique')
      .on(table.competitionId, table.playerId, table.kind)
      .where(isNull(table.revokedAt)),
    check('accreditation_kind_check', oneOf(table.kind, ACCREDITATION_KINDS)),
  ],
);
