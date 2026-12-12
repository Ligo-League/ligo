import type { FieldErrors } from '@ligo/core';
import { schema, type Db } from '@ligo/db';
import { gameInfo, type AccountError, type Title } from '@ligo/titles';
import { and, eq, ne } from 'drizzle-orm';

// A player's account in each game, as they declare it on their own page (maintainer, 14 November
// 2026): the name the game shows, the account's ID where the game has one apart (R6's profileID;
// a Riot ID is both), and their rank, which they keep up to date themselves; Ligo looks nothing
// up elsewhere. An R6 replay confirms the account (M-23), after which its profileID no longer
// changes. Each game's own rules come from `packages/titles` (section 12).

const { auditLog, gameAccount } = schema;

export interface GameProfileView {
  name: string;
  accountId: string | null;
  rank: string | null;
  rankUpdatedAt: number | null;
  /** A replay confirmed the account: its ID is fixed. */
  verified: boolean;
}

export function gameProfileOf(
  db: Pick<Db, 'select'>,
  playerId: number,
  title: Title,
): GameProfileView | null {
  const row = db
    .select()
    .from(gameAccount)
    .where(and(eq(gameAccount.playerId, playerId), eq(gameAccount.title, title)))
    .get();
  return row
    ? {
        name: row.displayName,
        accountId: row.externalId,
        rank: row.rank,
        rankUpdatedAt: row.rankUpdatedAt,
        verified: row.verified,
      }
    : null;
}

export type SaveProfileError =
  AccountError | 'invalid_rank' | 'unknown_game' | 'account_taken' | 'profile_id_verified';

/** The player saves their account in a game: created the first time, changed after; audited. */
export function saveGameProfile(
  db: Db,
  playerId: number,
  title: Title,
  input: { name: string; accountId: string | null; rank: string },
  now: number,
): { ok: true } | { ok: false; errors: FieldErrors<SaveProfileError> } {
  const game = gameInfo(title);
  if (!game) return { ok: false, errors: [{ field: 'title', error: 'unknown_game' }] };
  const checked = game.checkAccount({ name: input.name, accountId: input.accountId });
  const errors: FieldErrors<SaveProfileError> = checked.ok ? [] : [...checked.errors];
  if (!game.ranks.includes(input.rank)) errors.push({ field: 'rank', error: 'invalid_rank' });
  if (!checked.ok || errors.length > 0) return { ok: false, errors };
  const { displayName, externalId } = checked.value;
  const { rank } = input;
  // A Riot ID is its own key: one already taken is the name field's problem.
  const idField = game.account === 'riot_id' ? 'name' : 'accountId';
  const fail = (error: SaveProfileError) => ({
    ok: false as const,
    errors: [{ field: idField, error }],
  });

  return db.transaction((tx) => {
    const row = tx
      .select()
      .from(gameAccount)
      .where(and(eq(gameAccount.playerId, playerId), eq(gameAccount.title, title)))
      .get();
    if (row?.verified && row.externalId !== externalId) return fail('profile_id_verified');
    if (externalId !== null) {
      const other = tx
        .select({ id: gameAccount.id })
        .from(gameAccount)
        .where(
          and(
            eq(gameAccount.title, title),
            eq(gameAccount.externalId, externalId),
            ne(gameAccount.playerId, playerId),
          ),
        )
        .get();
      if (other) return fail('account_taken');
    }

    const values = {
      displayName,
      externalId,
      rank,
      rankUpdatedAt: row?.rank === rank ? row.rankUpdatedAt : now,
    };
    if (row) {
      tx.update(gameAccount).set(values).where(eq(gameAccount.id, row.id)).run();
    } else {
      tx.insert(gameAccount)
        .values({ playerId, title, ...values })
        .run();
    }
    tx.insert(auditLog)
      .values({
        actorPlayerId: playerId,
        actorKind: 'user',
        action: 'player.game_profile',
        entity: 'player',
        entityId: String(playerId),
        beforeJson: row
          ? { title, name: row.displayName, accountId: row.externalId, rank: row.rank }
          : null,
        afterJson: { title, name: displayName, accountId: externalId, rank },
        at: now,
      })
      .run();
    return { ok: true as const };
  });
}
