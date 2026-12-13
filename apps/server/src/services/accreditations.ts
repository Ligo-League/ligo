import { accreditationKindSchema, schema, type Db, type GuildLeague } from '@ligo/db';
import { and, asc, eq, isNull } from 'drizzle-orm';
import { requireStaff, type Actor } from './permissions.ts';
import { ensurePlayer } from './players.ts';

const { accreditation, auditLog, player } = schema;
type Tx = Parameters<Parameters<Db['transaction']>[0]>[0];

export type AccreditationError =
  'not_linked' | 'not_staff' | 'not_found' | 'already_granted' | 'invalid';
type Reply<T extends object = object> =
  ({ ok: true } & T) | { ok: false; error: AccreditationError };

function staffCompetition(
  db: Pick<Db, 'select'>,
  actor: Actor,
  competitionId: number,
): Reply<{ league: GuildLeague }> {
  const staff = requireStaff(db, actor);
  if (!staff.ok) return staff;
  if (staff.league.competition.id !== competitionId) return { ok: false, error: 'not_found' };
  return { ok: true, league: staff.league };
}

function audit(
  tx: Tx,
  actor: Actor,
  league: GuildLeague,
  entry: {
    action: 'accreditation.grant' | 'accreditation.revoke';
    accreditationId: number;
    before: Record<string, unknown> | null;
    after: Record<string, unknown> | null;
  },
  now: number,
): void {
  const actorPlayer = ensurePlayer(
    tx,
    { orgId: league.org.id, discordUserId: actor.user.id, displayName: actor.user.displayName },
    now,
  );
  tx.insert(auditLog)
    .values({
      actorPlayerId: actorPlayer.id,
      actorKind: 'user',
      action: entry.action,
      entity: 'accreditation',
      entityId: String(entry.accreditationId),
      beforeJson: entry.before,
      afterJson: entry.after,
      at: now,
    })
    .run();
}

/** Grant an accreditation for one competition, audited with the grant in the same transaction. */
export function grantAccreditation(
  db: Db,
  actor: Actor,
  request: { competitionId: number; playerId: number; kind: unknown },
  now: number,
): Reply<{ accreditationId: number }> {
  const staff = staffCompetition(db, actor, request.competitionId);
  if (!staff.ok) return staff;
  const kind = accreditationKindSchema.safeParse(request.kind);
  if (!kind.success) return { ok: false, error: 'invalid' };
  const target = db.select().from(player).where(eq(player.id, request.playerId)).get();
  if (!target?.discordUserId) return { ok: false, error: 'not_found' };

  return db.transaction((tx): Reply<{ accreditationId: number }> => {
    const active = tx
      .select({ id: accreditation.id })
      .from(accreditation)
      .where(
        and(
          eq(accreditation.competitionId, request.competitionId),
          eq(accreditation.playerId, request.playerId),
          eq(accreditation.kind, kind.data),
          isNull(accreditation.revokedAt),
        ),
      )
      .get();
    if (active) return { ok: false, error: 'already_granted' };

    const actorPlayer = ensurePlayer(
      tx,
      {
        orgId: staff.league.org.id,
        discordUserId: actor.user.id,
        displayName: actor.user.displayName,
      },
      now,
    );
    const created = tx
      .insert(accreditation)
      .values({
        competitionId: request.competitionId,
        playerId: request.playerId,
        kind: kind.data,
        grantedBy: actorPlayer.id,
        grantedAt: now,
      })
      .returning({ id: accreditation.id })
      .get();
    audit(
      tx,
      actor,
      staff.league,
      {
        action: 'accreditation.grant',
        accreditationId: created.id,
        before: null,
        after: {
          competition_id: request.competitionId,
          player_id: request.playerId,
          kind: kind.data,
        },
      },
      now,
    );
    return { ok: true, accreditationId: created.id };
  });
}

/** Revoke an active accreditation, audited with the revocation in the same transaction. */
export function revokeAccreditation(
  db: Db,
  actor: Actor,
  request: { competitionId: number; accreditationId: number },
  now: number,
): Reply {
  const staff = staffCompetition(db, actor, request.competitionId);
  if (!staff.ok) return staff;
  return db.transaction((tx): Reply => {
    const row = tx
      .select()
      .from(accreditation)
      .where(
        and(
          eq(accreditation.id, request.accreditationId),
          eq(accreditation.competitionId, request.competitionId),
          isNull(accreditation.revokedAt),
        ),
      )
      .get();
    if (!row) return { ok: false, error: 'not_found' };
    tx.update(accreditation).set({ revokedAt: now }).where(eq(accreditation.id, row.id)).run();
    audit(
      tx,
      actor,
      staff.league,
      {
        action: 'accreditation.revoke',
        accreditationId: row.id,
        before: {
          competition_id: row.competitionId,
          player_id: row.playerId,
          kind: row.kind,
          revoked_at: row.revokedAt,
        },
        after: { revoked_at: now },
      },
      now,
    );
    return { ok: true };
  });
}

/** The Discord accounts holding the competition's commentator accreditation: the caster role's holders. */
export function commentatorDiscordIds(db: Pick<Db, 'select'>, competitionId: number): string[] {
  return db
    .select({ discordUserId: player.discordUserId })
    .from(accreditation)
    .innerJoin(player, eq(accreditation.playerId, player.id))
    .where(
      and(
        eq(accreditation.competitionId, competitionId),
        eq(accreditation.kind, 'commentator'),
        isNull(accreditation.revokedAt),
      ),
    )
    .all()
    .flatMap((row) => (row.discordUserId === null ? [] : [row.discordUserId]))
    .sort();
}

/** Whether a Discord account currently holds the commentator accreditation for a competition. */
export function isCommentator(
  db: Pick<Db, 'select'>,
  competitionId: number,
  discordUserId: string,
): boolean {
  return (
    db
      .select({ id: accreditation.id })
      .from(accreditation)
      .innerJoin(player, eq(accreditation.playerId, player.id))
      .where(
        and(
          eq(accreditation.competitionId, competitionId),
          eq(accreditation.kind, 'commentator'),
          eq(player.discordUserId, discordUserId),
          isNull(accreditation.revokedAt),
        ),
      )
      .get() !== undefined
  );
}

export interface AccreditationView {
  id: number;
  playerId: number;
  displayName: string;
  discordUserId: string;
  kind: (typeof schema.ACCREDITATION_KINDS)[number];
  grantedAt: number;
}

/** Active accreditations for one competition, for its staff page. */
export function listAccreditations(
  db: Pick<Db, 'select'>,
  competitionId: number,
): AccreditationView[] {
  return db
    .select({
      id: accreditation.id,
      playerId: accreditation.playerId,
      displayName: player.displayName,
      discordUserId: player.discordUserId,
      kind: accreditation.kind,
      grantedAt: accreditation.grantedAt,
    })
    .from(accreditation)
    .innerJoin(player, eq(accreditation.playerId, player.id))
    .where(and(eq(accreditation.competitionId, competitionId), isNull(accreditation.revokedAt)))
    .orderBy(asc(player.displayName), asc(accreditation.id))
    .all()
    .flatMap((row) =>
      row.discordUserId === null ? [] : [{ ...row, discordUserId: row.discordUserId }],
    );
}
