import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { nextTimeOfDay } from '@ligo/core';
import {
  broadcastLiveSchema,
  broadcastSettingsSchema,
  findGuildLeague,
  listLeagueMatches,
  schema,
  type BroadcastLive,
  type BroadcastSettings,
  type Db,
  type GuildLeague,
  type LeagueMatch,
} from '@ligo/db';
import { and, desc, eq, isNull } from 'drizzle-orm';
import { isCommentator } from './accreditations.ts';
import { matchFacts, matchMvp, withMvpChoice, type MatchMvp, type MvpChoice } from './match-mvp.ts';
import { requireStaff, type Actor } from './permissions.ts';
import { ensurePlayer } from './players.ts';
import { eventsOf, withTypedGames } from './stream-event-plan.ts';

// Stream overlays (design doc section 18; maintainer, 13 December 2026). League staff put a
// match on air and type the score shown on stream; each staff member gets an address for OBS or
// Streamlabs that works while they are still the league's staff, checked on every request, and
// until it is renewed or revoked. The score on stream is never a result (section 5).

const { auditLog, broadcast, broadcastLink, player } = schema;
type Tx = Parameters<Parameters<Db['transaction']>[0]>[0];

export type BroadcastError = 'not_linked' | 'not_staff' | 'not_found' | 'not_on_air' | 'invalid';
type Reply<T extends object = object> = ({ ok: true } & T) | { ok: false; error: BroadcastError };

const defaultSettings = (): BroadcastSettings => broadcastSettingsSchema.parse({});
const defaultLive = (): BroadcastLive => broadcastLiveSchema.parse({});

/** A league's broadcast: the match on air, the overlays' settings and the live score. */
export function readBroadcast(
  db: Pick<Db, 'select'>,
  competitionId: number,
): { matchId: number | null; settings: BroadcastSettings; live: BroadcastLive } {
  const row = db.select().from(broadcast).where(eq(broadcast.competitionId, competitionId)).get();
  return {
    matchId: row?.matchId ?? null,
    settings: row?.settingsJson ?? defaultSettings(),
    live: row?.liveJson ?? defaultLive(),
  };
}

/** The match, and the actor as staff of its league or of its division (M-05). */
export function staffMatch(
  db: Pick<Db, 'select'>,
  actor: Actor,
  matchId: number,
): Reply<{ found: LeagueMatch; league: GuildLeague }> {
  const staff = requireStaff(db, actor, { matchId });
  if (!staff.ok) return staff;
  const [found] = listLeagueMatches(db, { matchId });
  if (found?.competitionId !== staff.league.competition.id)
    return { ok: false, error: 'not_found' };
  return { ok: true, found, league: staff.league };
}

/** Staff or an active commentator of this competition may operate its broadcast. */
export function broadcastMatch(
  db: Pick<Db, 'select'>,
  actor: Actor,
  matchId: number,
): Reply<{ found: LeagueMatch; league: GuildLeague }> {
  const [found] = listLeagueMatches(db, { matchId });
  if (!found) return { ok: false, error: 'not_found' };
  const staff = requireStaff(db, actor, { matchId });
  if (staff.ok) {
    return staff.league.competition.id === found.competitionId
      ? { ok: true, found, league: staff.league }
      : { ok: false, error: 'not_found' };
  }
  const league = actor.guildId === null ? undefined : findGuildLeague(db, actor.guildId);
  if (!league) return { ok: false, error: 'not_linked' };
  if (league.competition.id !== found.competitionId) return { ok: false, error: 'not_found' };
  if (!isCommentator(db, found.competitionId, actor.user.id))
    return { ok: false, error: 'not_staff' };
  return { ok: true, found, league };
}

export function upsert(
  tx: Tx,
  competitionId: number,
  values: Partial<Pick<typeof broadcast.$inferInsert, 'matchId' | 'settingsJson' | 'liveJson'>>,
  now: number,
) {
  const existing = tx
    .select({ id: broadcast.id })
    .from(broadcast)
    .where(eq(broadcast.competitionId, competitionId))
    .get();
  if (existing) {
    tx.update(broadcast)
      .set({ ...values, updatedAt: now })
      .where(eq(broadcast.id, existing.id))
      .run();
    return;
  }
  tx.insert(broadcast)
    .values({
      competitionId,
      matchId: null,
      settingsJson: defaultSettings(),
      liveJson: defaultLive(),
      createdAt: now,
      updatedAt: now,
      ...values,
    })
    .run();
}

export function auditBroadcast(
  tx: Tx,
  actor: Actor,
  league: GuildLeague,
  entry: { action: string; before: Record<string, unknown>; after: Record<string, unknown> },
  now: number,
) {
  const staffPlayer = ensurePlayer(
    tx,
    { orgId: league.org.id, discordUserId: actor.user.id, displayName: actor.user.displayName },
    now,
  );
  tx.insert(auditLog)
    .values({
      actorPlayerId: staffPlayer.id,
      actorKind: 'user',
      action: entry.action,
      entity: 'broadcast',
      entityId: String(league.competition.id),
      beforeJson: entry.before,
      afterJson: entry.after,
      at: now,
    })
    .run();
  return staffPlayer;
}

/**
 * Puts a match on air, or takes it off. Another match on air starts its live score again; the
 * same match keeps it.
 */
export function putOnAir(
  db: Db,
  actor: Actor,
  request: { matchId: number; onAir: boolean },
  now: number,
): Reply {
  const target = broadcastMatch(db, actor, request.matchId);
  if (!target.ok) return target;
  const { found, league } = target;
  return db.transaction((tx): Reply => {
    const current = readBroadcast(tx, found.competitionId);
    if (!request.onAir && current.matchId !== found.id) return { ok: false, error: 'not_on_air' };
    if (request.onAir && current.matchId === found.id) return { ok: true };
    upsert(
      tx,
      found.competitionId,
      request.onAir ? { matchId: found.id, liveJson: defaultLive() } : { matchId: null },
      now,
    );
    auditBroadcast(
      tx,
      actor,
      league,
      {
        action: request.onAir ? 'broadcast.on_air' : 'broadcast.off_air',
        before: { match_id: current.matchId },
        after: { match_id: request.onAir ? found.id : null },
      },
      now,
    );
    return { ok: true };
  });
}

/** The score shown on stream for the match on air: never more games than its series has. */
export function setBroadcastLive(
  db: Db,
  actor: Actor,
  request: { matchId: number; live: unknown },
  now: number,
): Reply {
  const target = broadcastMatch(db, actor, request.matchId);
  if (!target.ok) return target;
  const { found, league } = target;
  const parsed = broadcastLiveSchema.safeParse(request.live);
  if (
    !parsed.success ||
    parsed.data.games.length > found.bestOf ||
    parsed.data.current > found.bestOf
  )
    return { ok: false, error: 'invalid' };
  return db.transaction((tx): Reply => {
    const current = readBroadcast(tx, found.competitionId);
    if (current.matchId !== found.id) return { ok: false, error: 'not_on_air' };
    upsert(tx, found.competitionId, { liveJson: parsed.data }, now);
    auditBroadcast(
      tx,
      actor,
      league,
      // The stream's events come with each round: the audit keeps what casters typed.
      {
        action: 'broadcast.live',
        before: { ...current.live, events: undefined },
        after: { ...parsed.data, events: undefined },
      },
      now,
    );
    return { ok: true };
  });
}

/**
 * The map being played: the first one without a winner, or the last one won once a team has
 * won the series, so the scenes stay on how it ended.
 */
export function currentGameOf(games: BroadcastLive['games'], bestOf: number): number {
  const needed = Math.ceil(bestOf / 2);
  const wins = (side: 'a' | 'b') => games.filter((game) => game.winner === side).length;
  if (wins('a') >= needed || wins('b') >= needed) {
    const last = games.findLastIndex((game) => game.winner !== null);
    return last + 1;
  }
  const next = games.findIndex((game) => game.winner === null);
  return Math.min(next === -1 ? games.length + 1 : next + 1, bestOf);
}

/**
 * One map's result on stream, in one click: its winner (null undoes it) and, if typed, its
 * rounds. The map being played follows by itself. Never a result either.
 */
export function recordBroadcastGame(
  db: Db,
  actor: Actor,
  request: { matchId: number; game: number; winner: unknown; scoreA: unknown; scoreB: unknown },
  now: number,
): Reply {
  const target = broadcastMatch(db, actor, request.matchId);
  if (!target.ok) return target;
  const { found } = target;
  const { game } = request;
  if (!Number.isInteger(game) || game < 1 || game > found.bestOf)
    return { ok: false, error: 'invalid' };
  const { live, settings } = readBroadcast(db, found.competitionId);
  const empty = { winner: null, score_a: null, score_b: null };
  const games: unknown[] = Array.from(
    { length: Math.max(live.games.length, game) },
    (_, index) => live.games[index] ?? empty,
  );
  games[game - 1] = { winner: request.winner, score_a: request.scoreA, score_b: request.scoreB };
  const parsed = broadcastLiveSchema.shape.games.safeParse(games);
  if (!parsed.success) return { ok: false, error: 'invalid' };
  // better-sqlite3 is synchronous: nothing else writes between this read and the write below.
  return setBroadcastLive(
    db,
    actor,
    {
      matchId: found.id,
      live: {
        ...live,
        games: parsed.data,
        current: currentGameOf(parsed.data, found.bestOf),
        events: settings.events.enabled
          ? withTypedGames(
              eventsOf(live),
              settings.events,
              live.games,
              parsed.data,
              found.bestOf,
              now,
            )
          : live.events,
      },
    },
    now,
  );
}

/** The figures of a match's maps and who is the MVP, at the score the casters typed. */
export function broadcastMvp(
  db: Pick<Db, 'select'>,
  found: Pick<LeagueMatch, 'id' | 'bestOf'>,
  competition: Pick<GuildLeague['competition'], 'rulesetJson'>,
  live: BroadcastLive,
): MatchMvp {
  return matchMvp(matchFacts(db, found.id), competition.rulesetJson.mvp, live, found.bestOf);
}

/** The player an MVP scene shows: one the casters chose, or the MVP again. */
export function chooseBroadcastMvp(
  db: Db,
  actor: Actor,
  request: { matchId: number; choice: MvpChoice },
  now: number,
): Reply {
  const target = broadcastMatch(db, actor, request.matchId);
  if (!target.ok) return target;
  const { found, league } = target;
  const { live } = readBroadcast(db, found.competitionId);
  const next = withMvpChoice(
    live,
    broadcastMvp(db, found, league.competition, live),
    request.choice,
  );
  if (!next) return { ok: false, error: 'invalid' };
  // better-sqlite3 is synchronous: nothing else writes between this read and the write below.
  return setBroadcastLive(db, actor, { matchId: found.id, live: next }, now);
}

/** The longest countdown started in minutes; one to a time of day is under 24 hours. */
const COUNTDOWN_MAX_MINUTES = 180;

/** What the countdown's card asks for: so many minutes from now, a time of day, or none. */
export type CountdownRequest = { minutes: number } | { time: string } | 'stop';

/** When a countdown asked for now ends: null to stop it, undefined when it is not valid. */
export function countdownEnd(
  request: CountdownRequest,
  now: number,
  timeZone: string,
): number | null | undefined {
  if (request === 'stop') return null;
  if ('time' in request) return nextTimeOfDay(request.time, now, timeZone) ?? undefined;
  const { minutes } = request;
  return Number.isInteger(minutes) && minutes >= 1 && minutes <= COUNTDOWN_MAX_MINUTES
    ? now + minutes * 60_000
    : undefined;
}

/** When the scenes' countdown ends, or null once it has: it never starts again the next day. */
export const runningCountdown = (
  settings: Pick<BroadcastSettings, 'countdown_at'>,
  now: number,
): number | null =>
  settings.countdown_at !== null && settings.countdown_at > now ? settings.countdown_at : null;

/** Starts, moves or stops the scenes' countdown, apart from their other settings. */
export function setBroadcastCountdown(
  db: Db,
  actor: Actor,
  request: { matchId: number; countdown: CountdownRequest },
  now: number,
): Reply {
  const target = broadcastMatch(db, actor, request.matchId);
  if (!target.ok) return target;
  const { found, league } = target;
  const end = countdownEnd(request.countdown, now, league.competition.schedulingJson.time_zone);
  if (end === undefined) return { ok: false, error: 'invalid' };
  return db.transaction((tx): Reply => {
    const { settings } = readBroadcast(tx, found.competitionId);
    upsert(tx, found.competitionId, { settingsJson: { ...settings, countdown_at: end } }, now);
    auditBroadcast(
      tx,
      actor,
      league,
      {
        action: 'broadcast.countdown',
        before: { countdown_at: settings.countdown_at },
        after: { countdown_at: end },
      },
      now,
    );
    return { ok: true };
  });
}

/**
 * The overlays' settings: casters, interview, what the in-game bar shows. The countdown is set
 * on its own (`setBroadcastCountdown`): saving these never stops one that runs.
 */
export function setBroadcastSettings(
  db: Db,
  actor: Actor,
  request: { matchId: number; settings: unknown },
  now: number,
): Reply {
  const target = broadcastMatch(db, actor, request.matchId);
  if (!target.ok) return target;
  const { found, league } = target;
  const parsed = broadcastSettingsSchema.safeParse(request.settings);
  if (!parsed.success) return { ok: false, error: 'invalid' };
  return db.transaction((tx): Reply => {
    const current = readBroadcast(tx, found.competitionId);
    // The countdown and the stream's events are set on their own.
    const settings = {
      ...parsed.data,
      countdown_at: current.settings.countdown_at,
      events: current.settings.events,
    };
    upsert(tx, found.competitionId, { settingsJson: settings }, now);
    auditBroadcast(
      tx,
      actor,
      league,
      { action: 'broadcast.settings', before: current.settings, after: settings },
      now,
    );
    return { ok: true };
  });
}

// ---- overlay addresses ----

export interface OverlayLinkKey {
  id: number;
  nonce: string;
}

const TOKEN = /^([1-9]\d{0,9})\.([A-Za-z0-9_-]{43})$/;
const macOf = (secret: string, link: OverlayLinkKey) =>
  createHmac('sha256', secret)
    .update(`ligo-overlay:${String(link.id)}:${link.nonce}`)
    .digest('base64url');

/** A link's address part: its ID and an HMAC of its nonce, so the database holds no address. */
export function overlayToken(secret: string, link: OverlayLinkKey): string {
  return `${String(link.id)}.${macOf(secret, link)}`;
}

const newNonce = () => randomBytes(18).toString('base64url');

/** The actor's address for the league's overlays: the active one, or a new one. */
export function myOverlayLink(
  db: Db,
  actor: Actor,
  request: { matchId: number; renew: boolean },
  now: number,
  nonce: () => string = newNonce,
): Reply<{ link: OverlayLinkKey }> {
  const target = broadcastMatch(db, actor, request.matchId);
  if (!target.ok) return target;
  const { found, league } = target;
  return db.transaction((tx) => {
    const owner = ensurePlayer(
      tx,
      { orgId: league.org.id, discordUserId: actor.user.id, displayName: actor.user.displayName },
      now,
    );
    const active = tx
      .select({ id: broadcastLink.id, nonce: broadcastLink.nonce })
      .from(broadcastLink)
      .where(
        and(
          eq(broadcastLink.competitionId, found.competitionId),
          eq(broadcastLink.playerId, owner.id),
          isNull(broadcastLink.revokedAt),
        ),
      )
      .orderBy(desc(broadcastLink.id))
      .get();
    if (active && !request.renew) return { ok: true as const, link: active };
    if (active)
      tx.update(broadcastLink).set({ revokedAt: now }).where(eq(broadcastLink.id, active.id)).run();
    const created = tx
      .insert(broadcastLink)
      .values({
        competitionId: found.competitionId,
        playerId: owner.id,
        nonce: nonce(),
        createdAt: now,
      })
      .returning({ id: broadcastLink.id, nonce: broadcastLink.nonce })
      .get();
    auditBroadcast(
      tx,
      actor,
      league,
      {
        action: active ? 'broadcast.link_renew' : 'broadcast.link_create',
        before: { link_id: active?.id ?? null },
        after: { link_id: created.id },
      },
      now,
    );
    return { ok: true as const, link: created };
  });
}

/** Revokes anyone's address for the league's overlays. */
export function revokeOverlayLink(
  db: Db,
  actor: Actor,
  request: { matchId: number; linkId: number },
  now: number,
): Reply {
  const target = staffMatch(db, actor, request.matchId);
  if (!target.ok) return target;
  const { found, league } = target;
  return db.transaction((tx): Reply => {
    const row = tx
      .select({ id: broadcastLink.id })
      .from(broadcastLink)
      .where(
        and(
          eq(broadcastLink.id, request.linkId),
          eq(broadcastLink.competitionId, found.competitionId),
          isNull(broadcastLink.revokedAt),
        ),
      )
      .get();
    if (!row) return { ok: false, error: 'not_found' };
    tx.update(broadcastLink).set({ revokedAt: now }).where(eq(broadcastLink.id, row.id)).run();
    auditBroadcast(
      tx,
      actor,
      league,
      { action: 'broadcast.link_revoke', before: { link_id: row.id }, after: {} },
      now,
    );
    return { ok: true };
  });
}

/** The league's active addresses and whose they are, for staff to see and revoke. */
export function overlayLinks(
  db: Pick<Db, 'select'>,
  competitionId: number,
): { id: number; name: string; createdAt: number; nonce: string }[] {
  return db
    .select({
      id: broadcastLink.id,
      name: player.displayName,
      createdAt: broadcastLink.createdAt,
      nonce: broadcastLink.nonce,
    })
    .from(broadcastLink)
    .innerJoin(player, eq(broadcastLink.playerId, player.id))
    .where(and(eq(broadcastLink.competitionId, competitionId), isNull(broadcastLink.revokedAt)))
    .orderBy(broadcastLink.id)
    .all();
}

export interface OverlayLink {
  id: number;
  competitionId: number;
  owner: { playerId: number; name: string; discordUserId: string | null };
}

/** The active link an address names, if its HMAC is right under `secret`; else null. */
export function findOverlayLink(
  db: Pick<Db, 'select'>,
  secret: string,
  token: string,
): OverlayLink | null {
  const parts = TOKEN.exec(token);
  if (!parts) return null;
  const row = db
    .select({
      id: broadcastLink.id,
      nonce: broadcastLink.nonce,
      competitionId: broadcastLink.competitionId,
      playerId: player.id,
      name: player.displayName,
      discordUserId: player.discordUserId,
    })
    .from(broadcastLink)
    .innerJoin(player, eq(broadcastLink.playerId, player.id))
    .where(and(eq(broadcastLink.id, Number(parts[1])), isNull(broadcastLink.revokedAt)))
    .get();
  if (!row) return null;
  const given = Buffer.from(parts[2] ?? '');
  const expected = Buffer.from(macOf(secret, row));
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null;
  return {
    id: row.id,
    competitionId: row.competitionId,
    owner: { playerId: row.playerId, name: row.name, discordUserId: row.discordUserId },
  };
}

/**
 * Whether a link's owner, as `actor` (their roles read from Discord now), is still staff or an
 * active commentator of the league the link is for: checked on every overlay request.
 */
export function overlayAllowed(
  db: Pick<Db, 'select'>,
  actor: Actor | null,
  link: OverlayLink,
): boolean {
  if (!actor) return false;
  const league = actor.guildId === null ? undefined : findGuildLeague(db, actor.guildId);
  if (!league || league.competition.id !== link.competitionId) return false;
  const onAir = readBroadcast(db, link.competitionId).matchId;
  const staff = requireStaff(db, actor, onAir === null ? undefined : { matchId: onAir });
  return (
    (staff.ok && staff.league.competition.id === link.competitionId) ||
    isCommentator(db, link.competitionId, actor.user.id)
  );
}
