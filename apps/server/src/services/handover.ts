import { findGuildLeague, listSeasonTeams, schema, type Db, type SeasonTeam } from '@ligo/db';
import { and, eq, isNull } from 'drizzle-orm';
import { requireStaff, type Actor } from './permissions.ts';
import { ensurePlayer } from './players.ts';
import { managesPlayers } from './rosters.ts';
import type { MemberRef } from './team-staff.ts';

// TEMPORARY, Season 3's handover only (maintainer, 1 December 2026): the teams of Season 3 were
// loaded by Ligo, not registered by their owners. Staff give each team and its club to its real
// owner (`/handover`, which is `setTeamOwner`), and the owner adds its players to the team's
// roster of the season in one command (`/roster-add`), without the invitation link, the player's
// own consent or the mercato. To be removed for Season 4, when teams register on the website and
// their players join from the roster's link.

const { auditLog, player, rosterEntry, rosterPlayer } = schema;

export type SeasonPlayerError =
  | 'not_linked'
  | 'no_season'
  | 'team_not_found'
  | 'not_allowed'
  | 'already_on_roster'
  | 'on_other_team';

export type SeasonPlayerReply =
  | { ok: true; team: SeasonTeam; playerName: string }
  | { ok: false; error: SeasonPlayerError }
  | { ok: false; error: 'roster_full'; max: number };

/**
 * A team's official who manages its players (its owner, a club manager or a manager), or league
 * staff, adds a member to the team's roster of the league's season, as a starter or a substitute,
 * up to the league's starters and substitutes. Audited in the same transaction.
 */
export function addSeasonPlayer(
  db: Db,
  actor: Actor,
  request: { teamId: number; member: MemberRef; role: 'player' | 'sub' },
  now: number,
): SeasonPlayerReply {
  const league = actor.guildId === null ? undefined : findGuildLeague(db, actor.guildId);
  if (!league) return { ok: false, error: 'not_linked' };
  const season = league.season;
  if (!season) return { ok: false, error: 'no_season' };
  const team = listSeasonTeams(db, season.id).find((found) => found.teamId === request.teamId);
  if (!team) return { ok: false, error: 'team_not_found' };
  const caller = db
    .select({ id: player.id })
    .from(player)
    .where(eq(player.discordUserId, actor.user.id))
    .get();
  const allowed =
    requireStaff(db, actor, { teamId: team.teamId }).ok ||
    (caller !== undefined && managesPlayers(db, caller.id, team.teamId));
  if (!allowed) return { ok: false, error: 'not_allowed' };
  const rules = league.competition.rulesetJson.registration;
  const max = rules.starters + rules.subs_max;

  return db.transaction((tx): SeasonPlayerReply => {
    const added = ensurePlayer(
      tx,
      {
        orgId: league.org.id,
        discordUserId: request.member.id,
        displayName: request.member.displayName,
      },
      now,
    );
    const open = tx
      .select()
      .from(rosterEntry)
      .where(and(eq(rosterEntry.seasonId, season.id), isNull(rosterEntry.validTo)))
      .all();
    const held = open.find((entry) => entry.playerId === added.id);
    if (held) {
      return {
        ok: false,
        error: held.teamId === team.teamId ? 'already_on_roster' : 'on_other_team',
      };
    }
    if (open.filter((entry) => entry.teamId === team.teamId).length >= max) {
      return { ok: false, error: 'roster_full', max };
    }
    tx.insert(rosterEntry)
      .values({
        seasonId: season.id,
        teamId: team.teamId,
        playerId: added.id,
        role: request.role,
        validFrom: now,
      })
      .run();
    // The team's own list of players, as if they had joined from its link.
    const listed = tx
      .select({ id: rosterPlayer.id })
      .from(rosterPlayer)
      .where(
        and(
          eq(rosterPlayer.teamId, team.teamId),
          eq(rosterPlayer.playerId, added.id),
          isNull(rosterPlayer.leftAt),
        ),
      )
      .get();
    if (!listed) {
      tx.insert(rosterPlayer)
        .values({ teamId: team.teamId, playerId: added.id, joinedAt: now })
        .run();
    }
    tx.insert(auditLog)
      .values({
        actorPlayerId: caller?.id ?? null,
        actorKind: 'user',
        action: 'roster.add_direct',
        entity: 'team',
        entityId: String(team.teamId),
        afterJson: {
          playerId: added.id,
          seasonId: season.id,
          role: request.role,
          temporary: 'S3 handover',
        },
        at: now,
      })
      .run();
    return { ok: true, team, playerName: added.displayName };
  });
}
