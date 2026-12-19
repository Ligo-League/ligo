import { applyVetoStep, vetoBoard, vetoState, type VetoConfig, type VetoState } from '@ligo/core';
import {
  broadcastRehearsalSchema,
  broadcastSettingsSchema,
  listLeagueMatches,
  schema,
  type BroadcastRehearsal,
  type Db,
  type GuildLeague,
  type LeagueMatch,
} from '@ligo/db';
import { and, eq } from 'drizzle-orm';
import {
  auditBroadcast,
  broadcastMatch,
  countdownEnd,
  currentGameOf,
  readBroadcast,
  type BroadcastError,
  type CountdownRequest,
} from './broadcasts.ts';
import {
  matchMvp,
  rehearsalFacts,
  withMvpChoice,
  type MatchMvp,
  type MvpChoice,
} from './match-mvp.ts';
import type { Actor } from './permissions.ts';
import { ensurePlayer } from './players.ts';
import { eventsOf, withTypedGames } from './stream-event-plan.ts';

// A caster's rehearsal (maintainer, 13 December 2026): a made-up match of two of the league's
// teams, shown on that caster's rehearsal scenes only, so they can try the scenes, the veto and
// the live score before their first stream. Its veto replays the competition's own sequence and
// pool with the core's rules, the caster playing both teams; nothing of it is a match, a result
// or the league's broadcast. Only starting one is audited: the clicks after it change nothing
// anyone else sees.

const { broadcastRehearsal, player, season } = schema;

export type RehearsalError =
  | BroadcastError
  | 'no_format'
  | 'pool_size'
  | 'no_rehearsal'
  | 'stale'
  | 'finished'
  | 'invalid_choice';
type Reply<T extends object = object> = ({ ok: true } & T) | { ok: false; error: RehearsalError };

export interface RehearsalTeam {
  teamId: number;
  name: string;
  tag: string | null;
}

/** The teams a rehearsal can use: every team with a match in the match's season, by name. */
export function rehearsalTeams(db: Pick<Db, 'select'>, found: LeagueMatch): RehearsalTeam[] {
  const teams = new Map<number, RehearsalTeam>();
  for (const row of listLeagueMatches(db, { seasonId: found.seasonId })) {
    for (const side of [row.a, row.b]) {
      if (!teams.has(side.teamId))
        teams.set(side.teamId, { teamId: side.teamId, name: side.name, tag: side.tag });
    }
  }
  return [...teams.values()].sort((x, y) => x.name.localeCompare(y.name, 'fr'));
}

/** The person's rehearsal in this league; null before they start one. */
export function readRehearsal(
  db: Pick<Db, 'select'>,
  competitionId: number,
  playerId: number,
): BroadcastRehearsal | null {
  const row = db
    .select({ data: broadcastRehearsal.dataJson })
    .from(broadcastRehearsal)
    .where(
      and(
        eq(broadcastRehearsal.competitionId, competitionId),
        eq(broadcastRehearsal.playerId, playerId),
      ),
    )
    .get();
  return row?.data ?? null;
}

/** The actor's player in the league's organisation, if Ligo knows them. */
function ownerOf(db: Pick<Db, 'select'>, league: GuildLeague, actor: Actor): number | null {
  const row = db
    .select({ id: player.id })
    .from(player)
    .where(and(eq(player.orgId, league.org.id), eq(player.discordUserId, actor.user.id)))
    .get();
  return row?.id ?? null;
}

/** The actor's own rehearsal, read from a match of the league: staff and commentators only. */
export function myRehearsal(
  db: Pick<Db, 'select'>,
  actor: Actor,
  matchId: number,
): Reply<{ rehearsal: BroadcastRehearsal | null; found: LeagueMatch }> {
  const target = broadcastMatch(db, actor, matchId);
  if (!target.ok) return target;
  const owner = ownerOf(db, target.league, actor);
  return {
    ok: true,
    found: target.found,
    rehearsal: owner === null ? null : readRehearsal(db, target.found.competitionId, owner),
  };
}

/** The veto a rehearsal plays: the competition's sequence for its format, A banning first. */
export function rehearsalVetoConfig(
  league: Pick<GuildLeague, 'competition'>,
  rehearsal: { best_of: number; pool: readonly string[] },
): VetoConfig | null {
  const format = league.competition.rulesetJson.veto.formats[`bo${String(rehearsal.best_of)}`];
  return format ? { format, pool: rehearsal.pool, opening: 'ranked' } : null;
}

/** Where the rehearsal's veto stands; null when the competition's rules no longer fit it. */
export function rehearsalVetoState(
  league: Pick<GuildLeague, 'competition'>,
  rehearsal: BroadcastRehearsal,
): VetoState | null {
  const config = rehearsalVetoConfig(league, rehearsal);
  if (!config) return null;
  const view = vetoState(config, rehearsal.steps);
  return view.ok ? view.state : null;
}

/** The rehearsal's veto as the scenes show it, teams as sides: A is team a. */
export function rehearsalBoard(
  league: Pick<GuildLeague, 'competition'>,
  rehearsal: BroadcastRehearsal,
) {
  const config = rehearsalVetoConfig(league, rehearsal);
  if (!config || !vetoState(config, rehearsal.steps).ok) return [];
  return vetoBoard(config, rehearsal.steps).map((slot) => ({
    ...slot,
    side: slot.team === null ? null : slot.team === 'A' ? ('a' as const) : ('b' as const),
  }));
}

function save(
  db: Pick<Db, 'insert'>,
  competitionId: number,
  playerId: number,
  data: BroadcastRehearsal,
  now: number,
) {
  const parsed = broadcastRehearsalSchema.parse(data);
  db.insert(broadcastRehearsal)
    .values({ competitionId, playerId, dataJson: parsed, createdAt: now, updatedAt: now })
    .onConflictDoUpdate({
      target: [broadcastRehearsal.competitionId, broadcastRehearsal.playerId],
      set: { dataJson: parsed, updatedAt: now },
    })
    .run();
}

/**
 * Starts the actor's rehearsal again from nothing: two of the season's teams, a format the
 * competition has a veto sequence for, and the season's pool. The scenes' settings are kept, or
 * copied from the league's broadcast for a first rehearsal.
 */
export function startRehearsal(
  db: Db,
  actor: Actor,
  request: { matchId: number; teamA: number; teamB: number; bestOf: number },
  now: number,
): Reply {
  const target = broadcastMatch(db, actor, request.matchId);
  if (!target.ok) return target;
  const { found, league } = target;
  const teams = rehearsalTeams(db, found);
  const a = teams.find((team) => team.teamId === request.teamA);
  const b = teams.find((team) => team.teamId === request.teamB);
  const bestOf = request.bestOf;
  if (!a || !b || a.teamId === b.teamId || (bestOf !== 1 && bestOf !== 3 && bestOf !== 5))
    return { ok: false, error: 'invalid' };
  const seasonRow = db
    .select({ settings: season.settingsJson })
    .from(season)
    .where(eq(season.id, found.seasonId))
    .get();
  const pool = seasonRow?.settings.map_pool ?? [];
  const config = rehearsalVetoConfig(league, { best_of: bestOf, pool });
  if (!config) return { ok: false, error: 'no_format' };
  if (!vetoState(config, []).ok) return { ok: false, error: 'pool_size' };
  return db.transaction((tx): Reply => {
    const owner = ensurePlayer(
      tx,
      { orgId: league.org.id, discordUserId: actor.user.id, displayName: actor.user.displayName },
      now,
    );
    const before = readRehearsal(tx, found.competitionId, owner.id);
    const side = (team: typeof a) => ({ team_id: team.teamId, name: team.name, tag: team.tag });
    save(
      tx,
      found.competitionId,
      owner.id,
      {
        teams: { a: side(a), b: side(b) },
        best_of: bestOf,
        pool,
        steps: [],
        live: { games: [], current: 1 },
        settings: before?.settings ?? readBroadcast(tx, found.competitionId).settings,
      },
      now,
    );
    auditBroadcast(
      tx,
      actor,
      league,
      {
        action: 'broadcast.rehearsal_start',
        before: {},
        after: { team_a: a.teamId, team_b: b.teamId, best_of: bestOf },
      },
      now,
    );
    return { ok: true };
  });
}

/** Changes the actor's rehearsal, once found and owned. */
export function changeRehearsal(
  db: Db,
  actor: Actor,
  matchId: number,
  now: number,
  update: (
    rehearsal: BroadcastRehearsal,
    league: GuildLeague,
    found: LeagueMatch,
  ) => Reply<{ next: BroadcastRehearsal }>,
): Reply {
  const target = broadcastMatch(db, actor, matchId);
  if (!target.ok) return target;
  const { found, league } = target;
  const owner = ownerOf(db, league, actor);
  const rehearsal = owner === null ? null : readRehearsal(db, found.competitionId, owner);
  if (owner === null || !rehearsal) return { ok: false, error: 'no_rehearsal' };
  const result = update(rehearsal, league, found);
  if (!result.ok) return result;
  // better-sqlite3 is synchronous: nothing else writes between the read above and this.
  save(db, found.competitionId, owner, result.next, now);
  return { ok: true };
}

/**
 * The next step of the rehearsal's veto, for whichever team's turn it is. `step` is the number
 * of steps the page showed, so a double click never plays two turns.
 */
export function playRehearsalStep(
  db: Db,
  actor: Actor,
  request: { matchId: number; step: number; choice: string },
  now: number,
  coin: () => 'A' | 'B',
): Reply {
  return changeRehearsal(db, actor, request.matchId, now, (rehearsal, league) => {
    const config = rehearsalVetoConfig(league, rehearsal);
    const state = rehearsalVetoState(league, rehearsal);
    if (!config || !state) return { ok: false, error: 'no_format' };
    if (state.status === 'done') return { ok: false, error: 'finished' };
    if (state.step !== request.step) return { ok: false, error: 'stale' };
    const result = applyVetoStep(config, rehearsal.steps, {
      team: state.team,
      choice: request.choice,
      coin: coin(),
    });
    if (!result.ok)
      return { ok: false, error: result.error === 'finished' ? 'finished' : 'invalid_choice' };
    return { ok: true, next: { ...rehearsal, steps: [...rehearsal.steps, ...result.added] } };
  });
}

/** One map's result in the rehearsal, as on the real broadcast page. */
export function recordRehearsalGame(
  db: Db,
  actor: Actor,
  request: { matchId: number; game: number; winner: unknown; scoreA: unknown; scoreB: unknown },
  now: number,
): Reply {
  return changeRehearsal(db, actor, request.matchId, now, (rehearsal, _league, found) => {
    const { game } = request;
    if (!Number.isInteger(game) || game < 1 || game > rehearsal.best_of)
      return { ok: false, error: 'invalid' };
    const empty = { winner: null, score_a: null, score_b: null };
    const games: unknown[] = Array.from(
      { length: Math.max(rehearsal.live.games.length, game) },
      (_, index) => rehearsal.live.games[index] ?? empty,
    );
    games[game - 1] = { winner: request.winner, score_a: request.scoreA, score_b: request.scoreB };
    const parsed = broadcastRehearsalSchema.shape.live.shape.games.safeParse(games);
    if (!parsed.success) return { ok: false, error: 'invalid' };
    // The league's settings: a rehearsal tries the events as they will show.
    const { events } = readBroadcast(db, found.competitionId).settings;
    return {
      ok: true,
      next: {
        ...rehearsal,
        live: {
          ...rehearsal.live,
          games: parsed.data,
          current: currentGameOf(parsed.data, rehearsal.best_of),
          events: events.enabled
            ? withTypedGames(
                eventsOf(rehearsal.live),
                events,
                rehearsal.live.games,
                parsed.data,
                rehearsal.best_of,
                now,
              )
            : rehearsal.live.events,
        },
      },
    };
  });
}

/** The rehearsal's MVPs, from made-up figures for each map given a winner. */
export function rehearsalMvp(
  league: Pick<GuildLeague, 'competition'>,
  rehearsal: BroadcastRehearsal,
): MatchMvp {
  const maps = Array.from(
    { length: rehearsal.best_of },
    (_, index) =>
      rehearsalBoard(league, rehearsal).find((slot) => slot.game === index + 1)?.map ?? null,
  );
  const { mvp } = league.competition.rulesetJson;
  return matchMvp(rehearsalFacts(rehearsal, maps), mvp, rehearsal.live, rehearsal.best_of);
}

/** The player the rehearsal's MVP scenes show, as on the real broadcast page. */
export function chooseRehearsalMvp(
  db: Db,
  actor: Actor,
  request: { matchId: number; choice: MvpChoice },
  now: number,
): Reply {
  return changeRehearsal(db, actor, request.matchId, now, (rehearsal, league) => {
    const live = withMvpChoice(rehearsal.live, rehearsalMvp(league, rehearsal), request.choice);
    return live ? { ok: true, next: { ...rehearsal, live } } : { ok: false, error: 'invalid' };
  });
}

/** The rehearsal scenes' own settings: the league's stay as they are. */
export function setRehearsalSettings(
  db: Db,
  actor: Actor,
  request: { matchId: number; settings: unknown },
  now: number,
): Reply {
  return changeRehearsal(db, actor, request.matchId, now, (rehearsal) => {
    const parsed = broadcastSettingsSchema.safeParse(request.settings);
    if (!parsed.success) return { ok: false, error: 'invalid' };
    const { countdown_at } = rehearsal.settings;
    return { ok: true, next: { ...rehearsal, settings: { ...parsed.data, countdown_at } } };
  });
}

/** The countdown of the rehearsal scenes, as on the real broadcast page. */
export function setRehearsalCountdown(
  db: Db,
  actor: Actor,
  request: { matchId: number; countdown: CountdownRequest },
  now: number,
): Reply {
  return changeRehearsal(db, actor, request.matchId, now, (rehearsal, league) => {
    const end = countdownEnd(request.countdown, now, league.competition.schedulingJson.time_zone);
    if (end === undefined) return { ok: false, error: 'invalid' };
    return {
      ok: true,
      next: { ...rehearsal, settings: { ...rehearsal.settings, countdown_at: end } },
    };
  });
}
