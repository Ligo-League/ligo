import {
  matchAccounts,
  schema,
  streamEventSettingsSchema,
  type BroadcastLive,
  type Db,
  type StreamEventSettings,
  type StreamEventsLive,
} from '@ligo/db';
import { inArray } from 'drizzle-orm';
import {
  auditBroadcast,
  broadcastMatch,
  readBroadcast,
  staffMatch,
  upsert,
  type BroadcastError,
} from './broadcasts.ts';
import type { Actor } from './permissions.ts';
import { changeRehearsal } from './rehearsals.ts';
import {
  eventsOf,
  withControl,
  withRound,
  type EventControl,
  type IncomingRound,
  type RoundContext,
} from './stream-event-plan.ts';

// The stream's events (beta, maintainer, 19 December 2026), with the database: a round's file
// from the game computer, a caster's controls, the league staff's settings. The match on air's
// events are its live score's (`broadcast.live_json`), a rehearsal's its own; both start again
// with another match. A round's file is a feed, not a change of anything: it is not audited.

export type StreamEventError = BroadcastError | 'no_rehearsal' | 'events_off';
type Reply = { ok: true } | { ok: false; error: StreamEventError };

/** Where the events go: the match on air, or the caster's own rehearsal. */
export type EventScope = 'live' | 'rehearsal';

/** Changes the events of the scope, once the actor may and the league shows them. */
function changeEvents(
  db: Db,
  actor: Actor,
  request: { matchId: number; scope: EventScope },
  now: number,
  update: (
    events: StreamEventsLive,
    settings: StreamEventSettings,
    found: ReturnType<typeof broadcastMatch> & { ok: true },
  ) => StreamEventsLive | null,
  audit: string | null,
): Reply {
  const target = broadcastMatch(db, actor, request.matchId);
  if (!target.ok) return target;
  const { found, league } = target;
  const { settings } = readBroadcast(db, found.competitionId);
  if (!settings.events.enabled) return { ok: false, error: 'events_off' };
  if (request.scope === 'rehearsal') {
    const reply = changeRehearsal(db, actor, request.matchId, now, (rehearsal) => {
      const next = update(eventsOf(rehearsal.live), settings.events, target);
      return next
        ? { ok: true, next: { ...rehearsal, live: { ...rehearsal.live, events: next } } }
        : { ok: false, error: 'invalid' };
    });
    if (reply.ok) return reply;
    const known: readonly string[] = ['not_linked', 'not_staff', 'not_found', 'no_rehearsal'];
    return {
      ok: false,
      error: known.includes(reply.error) ? (reply.error as StreamEventError) : 'invalid',
    };
  }
  return db.transaction((tx): Reply => {
    const current = readBroadcast(tx, found.competitionId);
    if (current.matchId !== found.id) return { ok: false, error: 'not_on_air' };
    const before = eventsOf(current.live);
    const next = update(before, settings.events, target);
    if (!next) return { ok: false, error: 'invalid' };
    const live: BroadcastLive = { ...current.live, events: next };
    upsert(tx, found.competitionId, { liveJson: live }, now);
    if (audit) {
      const control = (events: StreamEventsLive) => ({
        offset_ms: events.offset_ms,
        nudge_ms: events.nudge_ms,
        sync_at: events.sync_at,
        paused: events.paused,
        items: events.items.length,
      });
      auditBroadcast(
        tx,
        actor,
        league,
        { action: audit, before: control(before), after: control(next) },
        now,
      );
    }
    return { ok: true };
  });
}

/** The lineup players' accounts, their teams and their names on Ligo. */
function accountsOf(db: Pick<Db, 'select'>, found: Parameters<typeof matchAccounts>[1]) {
  const { teamOf, playerOf } = matchAccounts(db, found);
  const ids = [...new Set(playerOf.values())];
  const names = new Map(
    ids.length === 0
      ? []
      : db
          .select({ id: schema.player.id, name: schema.player.displayName })
          .from(schema.player)
          .where(inArray(schema.player.id, ids))
          .all()
          .map((row) => [row.id, row.name]),
  );
  const nameOf = new Map<string, string>();
  for (const [account, id] of playerOf) {
    const name = names.get(id);
    if (name) nameOf.set(account, name);
  }
  return { teamOf, nameOf };
}

/** A round's file from the game computer, sent as soon as the game wrote it. */
export function receiveStreamRound(
  db: Db,
  actor: Actor,
  request: { matchId: number; scope: EventScope; round: IncomingRound; parser: string },
  now: number,
): Reply {
  return changeEvents(
    db,
    actor,
    request,
    now,
    (events, settings, { found, league }) => {
      const { replays } = league.competition.rulesetJson;
      const context: RoundContext = {
        settings,
        parser: request.parser,
        tradeWindowS: replays.trade_window_s,
        accounts:
          request.scope === 'rehearsal'
            ? null
            : { ...accountsOf(db, found), minKnown: replays.min_known_players },
      };
      return withRound(events, request.round, context, now);
    },
    null,
  );
}

/** A caster's sync, nudge, pause, test or click on one of the league's own events. */
export function controlStreamEvents(
  db: Db,
  actor: Actor,
  request: { matchId: number; scope: EventScope; control: EventControl },
  now: number,
): Reply {
  return changeEvents(
    db,
    actor,
    request,
    now,
    (events, settings) => withControl(events, settings, request.control, now),
    `broadcast.events.${request.control.kind}`,
  );
}

/** Three starting points for the settings; each kind can still be changed after. */
export const EVENT_PRESETS = ['quiet', 'normal', 'all'] as const;
export type EventPreset = (typeof EVENT_PRESETS)[number];

export function presetSettings(current: StreamEventSettings, preset: EventPreset) {
  const kinds = current.kinds;
  const set = (kind: keyof typeof kinds, on: boolean, min = kinds[kind].min) => ({
    ...kinds[kind],
    on,
    min,
  });
  const [multi, clutch, opening, trade, round, gap, perRound] =
    preset === 'quiet'
      ? [4, 3, false, false, false, 45, 1]
      : preset === 'normal'
        ? [3, 2, true, false, false, 30, 1]
        : [2, 1, true, true, true, 15, 2];
  return {
    ...current,
    gap_s: gap,
    per_round: perRound,
    kinds: {
      ...kinds,
      multi_kill: set('multi_kill', true, multi),
      clutch: set('clutch', true, clutch),
      opening_kill: set('opening_kill', opening),
      trade: set('trade', trade),
      round_won: set('round_won', round),
    },
  } satisfies StreamEventSettings;
}

/** The stream's events as league staff set them, apart from the overlays' other settings. */
export function setStreamEventSettings(
  db: Db,
  actor: Actor,
  request: { matchId: number; settings: unknown } | { matchId: number; preset: EventPreset },
  now: number,
): Reply {
  const target = staffMatch(db, actor, request.matchId);
  if (!target.ok) return target;
  const { found, league } = target;
  return db.transaction((tx): Reply => {
    const current = readBroadcast(tx, found.competitionId);
    const parsed =
      'preset' in request
        ? { success: true as const, data: presetSettings(current.settings.events, request.preset) }
        : streamEventSettingsSchema.safeParse(request.settings);
    if (!parsed.success) return { ok: false, error: 'invalid' };
    const settings = { ...current.settings, events: parsed.data };
    upsert(tx, found.competitionId, { settingsJson: settings }, now);
    auditBroadcast(
      tx,
      actor,
      league,
      { action: 'broadcast.events', before: current.settings.events, after: parsed.data },
      now,
    );
    return { ok: true };
  });
}
