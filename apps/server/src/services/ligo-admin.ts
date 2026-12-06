import { schema, type Db } from '@ligo/db';
import { desc, eq, inArray } from 'drizzle-orm';

// The Ligo admin (M-57, maintainer, 6 December 2026): the maintainer alone, to fix and help any
// team at any time. Read from `LIGO_ADMIN_DISCORD_USER_IDS` when the server starts, never from the
// database, so no page, request or bug can grant it. The admin counts as the owner of every
// organisation, the staff of every competition and an owner of every team, through the same
// pages and checks as everyone: every change is still the service's own, audited as theirs.
//
// The list lives here, set once at start, rather than in every service's arguments: it is a
// fact of the process, like its configuration, and the checks that read it are spread over
// dozens of services.

let admins: ReadonlySet<string> = new Set();

/** Sets the admins' Discord user IDs; the server calls it once, from its configuration. */
export function setLigoAdmins(discordUserIds: readonly string[]): void {
  admins = new Set(discordUserIds);
}

export function isLigoAdmin(discordUserId: string | null | undefined): boolean {
  return discordUserId !== null && discordUserId !== undefined && admins.has(discordUserId);
}

/** Whether a player is a Ligo admin, by their Discord account. */
export function isLigoAdminPlayer(db: Pick<Db, 'select'>, playerId: number): boolean {
  if (admins.size === 0) return false;
  const row = db
    .select({ discordUserId: schema.player.discordUserId })
    .from(schema.player)
    .where(eq(schema.player.id, playerId))
    .get();
  return isLigoAdmin(row?.discordUserId);
}

/** The admins' players, for their changes in the audit log. */
export function ligoAdminPlayerIds(db: Pick<Db, 'select'>): number[] {
  if (admins.size === 0) return [];
  return db
    .select({ id: schema.player.id })
    .from(schema.player)
    .where(inArray(schema.player.discordUserId, [...admins]))
    .all()
    .map((row) => row.id);
}

/** Whether the user owns the organisation: its stored owner, or a Ligo admin. */
export function ownsOrg(
  row: { ownerDiscordUserId: string | null },
  discordUserId: string | null,
): boolean {
  if (discordUserId === null) return false;
  return row.ownerDiscordUserId === discordUserId || isLigoAdmin(discordUserId);
}

export interface AdminChange {
  id: number;
  at: number;
  action: string;
  entity: string;
  entityId: string;
  before: unknown;
  after: unknown;
}

/**
 * The Ligo admin's changes, newest first, for `/admin/ligo`: every audited change whose actor is
 * an admin's player. The audit log already names who acted, so nothing more is stored.
 */
export function adminChanges(db: Pick<Db, 'select'>, limit = 200): AdminChange[] {
  const ids = ligoAdminPlayerIds(db);
  if (ids.length === 0) return [];
  const { auditLog } = schema;
  return db
    .select()
    .from(auditLog)
    .where(inArray(auditLog.actorPlayerId, ids))
    .orderBy(desc(auditLog.at), desc(auditLog.id))
    .limit(limit)
    .all()
    .map((row) => ({
      id: row.id,
      at: row.at,
      action: row.action,
      entity: row.entity,
      entityId: row.entityId,
      before: row.beforeJson,
      after: row.afterJson,
    }));
}
