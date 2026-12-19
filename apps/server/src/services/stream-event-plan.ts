import { createHash } from 'node:crypto';
import {
  admitEvents,
  eventPriority,
  fileTeams,
  guessStreamOffset,
  ROUND_EVENT_KINDS,
  syncedStreamOffset,
  type ReplaySide,
  type RoundTiming,
  type StreamEventKind,
} from '@ligo/core';
import {
  broadcastLiveSchema,
  type BroadcastLive,
  type CustomStreamEvent,
  type StreamEventForm,
  type StreamEventItem,
  type StreamEventSettings,
  type StreamEventsLive,
} from '@ligo/db';
import { normalizeR6, r6Moments, r6RoundEnd } from '@ligo/titles';

// The stream's events (beta, maintainer, 19 December 2026), without the database: what a round
// file, a map's result typed on the broadcast page or a caster's click adds, what is planned of
// it (`admitEvents`), and what a scene gets to show. The same for a match on air and a rehearsal.
//
// A round's events are timed on the round's own clock (its replay's start, plus seconds), which
// an offset moves to the stream's: guessed from when the files arrive and the stream's delay,
// then set by a caster's sync. Never shown before the stream gets there.

/** A round's file is written about this long after its last event (EML, 13 October 2026). */
const WRITE_LAG_MS = 10_000;
/** An event this late is not shown; one this close to showing is never taken back. */
const LATE_MS = 3_000;
export const LOOKAHEAD_MS = 5_000;
/**
 * A league's own event after a round: past the gap after the round's end, so the round's own
 * event keeps its place, and within the next round's preparation phase (45 s).
 */
const afterRoundMs = (settings: StreamEventSettings) =>
  Math.min(Math.max(4, settings.gap_s + 1), 40) * 1000;
/** A sync waits this long for its round's file. */
const SYNC_WAIT_MS = 6 * 60_000;
/** A simulated round's events start this soon after it arrives. */
const SIMULATED_LEAD_MS = 5_000;

const emptyEvents = (): StreamEventsLive => broadcastLiveSchema.shape.events.unwrap().parse({});
export const eventsOf = (live: BroadcastLive): StreamEventsLive => live.events ?? emptyEvents();

const timings = (events: StreamEventsLive): RoundTiming[] =>
  events.rounds.map((r) => ({
    key: r.key,
    startMs: r.start_ms,
    endS: r.end_s,
    arrivedAt: r.arrived_at,
  }));

/** What to add to a round's clock to show its moments with the stream; null before any round. */
export function streamOffset(
  events: StreamEventsLive,
  settings: StreamEventSettings,
): number | null {
  const base =
    events.offset_ms ?? guessStreamOffset(timings(events), settings.delay_s * 1000, WRITE_LAG_MS);
  return base === null ? null : base + events.nudge_ms;
}

const showAt = (item: StreamEventItem, offset: number | null): number | null =>
  item.clock === 'ligo' ? item.at : offset === null ? null : item.at + offset;

/** Whether the league shows this kind of event, at this level. */
function allowed(settings: StreamEventSettings, kind: StreamEventKind, level: number): boolean {
  if (kind === 'custom') return true;
  const setting = settings.kinds[kind];
  return setting.on && (kind === 'multi_kill' || kind === 'clutch' ? level >= setting.min : true);
}

type NewItem = Pick<StreamEventItem, 'id' | 'kind' | 'at' | 'clock'> & Partial<StreamEventItem>;

function itemOf(fields: NewItem): StreamEventItem {
  const level = fields.level ?? 1;
  return {
    level,
    priority: eventPriority(fields.kind, level),
    round: null,
    forced: false,
    status: 'planned',
    side: null,
    player: null,
    how: null,
    custom: null,
    form: null,
    ...fields,
  };
}

/** The events once these are added: those the league shows, planned or dropped. */
function plan(
  events: StreamEventsLive,
  settings: StreamEventSettings,
  incoming: readonly StreamEventItem[],
  now: number,
): StreamEventsLive {
  const offset = streamOffset(events, settings);
  const known = new Set(events.items.map((item) => item.id));
  const wanted = incoming.filter((item) => {
    if (known.has(item.id) || !(item.forced || allowed(settings, item.kind, item.level)))
      return false;
    known.add(item.id);
    return true;
  });
  const slot = (item: StreamEventItem) => {
    const at = showAt(item, offset);
    return at === null ? [] : [{ ...item, at }];
  };
  const admitted = admitEvents(
    events.items.flatMap(slot),
    wanted.flatMap(slot),
    {
      gapMs: settings.gap_s * 1000,
      perRound: settings.per_round,
      lateMs: LATE_MS,
      lockMs: LOOKAHEAD_MS,
    },
    now,
  );
  const status = new Map(admitted.map((s) => [s.id, s.status]));
  const items = [...events.items, ...wanted].map((item) => ({
    ...item,
    status: status.get(item.id) ?? 'dropped',
  }));
  return { ...events, items: items.slice(-400) };
}

/** A round's file, as the game computer read it. */
export interface IncomingRound {
  /** The parser's JSON of the round. */
  raw: unknown;
  /** When the file was written, and when it was sent, both on the game computer's clock. */
  writtenAt: number | null;
  sentAt: number | null;
  /** An old match's round, played again to try the events: shown as soon as it arrives. */
  simulated: boolean;
}

export interface RoundContext {
  settings: StreamEventSettings;
  parser: string;
  tradeWindowS: number;
  /**
   * Each lineup player's account: their team and their name on Ligo. Null in a rehearsal, whose
   * teams are made up: the file's first side is team A.
   */
  accounts: {
    teamOf: ReadonlyMap<string, ReplaySide>;
    nameOf: ReadonlyMap<string, string>;
    minKnown: number;
  } | null;
}

/** The events once a round's file is in: its moments, the stream's clock, a sponsor after it. */
export function withRound(
  events: StreamEventsLive,
  round: IncomingRound,
  context: RoundContext,
  now: number,
): StreamEventsLive | null {
  const read = normalizeR6(round.raw, {
    parser: context.parser,
    fileSha256: createHash('sha256').update(JSON.stringify(round.raw)).digest('hex'),
    tradeWindowS: context.tradeWindowS,
  });
  if (!read.ok) return null;
  const { unit } = read;
  const startMs = Date.parse(unit.started_at);
  if (Number.isNaN(startMs)) return null;
  const key = `${unit.lobby_id}:${String(unit.unit.number)}`;
  if (events.rounds.some((r) => r.key === key)) return events;
  const lastEvent = unit.events.findLast((e) => e.elapsed_s !== null)?.elapsed_s ?? 0;
  const endS = r6RoundEnd(round.raw) ?? lastEvent;

  // Which team each side of the lobby is, from its players' accounts.
  const accounts = (side: 0 | 1) =>
    unit.players.flatMap((p) => (p.side === side && p.account !== null ? [p.account] : []));
  const resolved = context.accounts
    ? fileTeams([accounts(0), accounts(1)], context.accounts.teamOf, context.accounts.minKnown)
    : (['A', 'B'] as const);
  const sideOf = (side: 0 | 1) => {
    const team = resolved?.[side];
    return team === 'A' ? 'a' : team === 'B' ? 'b' : null;
  };
  const nameOf = (index: number | null) => {
    const p = index === null ? undefined : unit.players[index];
    if (!p) return null;
    return (p.account === null ? undefined : context.accounts?.nameOf.get(p.account)) ?? p.name;
  };

  const moments = r6Moments(unit, endS, context.settings.multi_kill_window_s);
  const first = Math.min(...moments.map((m) => m.at_s), endS);
  // Simulated: on Ligo's clock, from now; live: on the round's, which the offset moves.
  const timed = (s: number): Pick<StreamEventItem, 'at' | 'clock'> =>
    round.simulated
      ? { at: now + SIMULATED_LEAD_MS + Math.round((s - first) * 1000), clock: 'ligo' }
      : { at: startMs + Math.round(s * 1000), clock: 'round' };
  const incoming = moments.map((m) =>
    itemOf({
      id: `${key}:${m.kind}:${m.player === null ? 'side' : String(m.player)}:${String(m.at_s)}`,
      kind: m.kind,
      level: m.level,
      round: key,
      side: sideOf(m.side),
      player: nameOf(m.player),
      how: m.how?.slice(0, 40) ?? null,
      ...timed(m.at_s),
    }),
  );

  let next = events;
  if (!round.simulated) {
    const arrivedAt =
      round.writtenAt !== null && round.sentAt !== null
        ? Math.min(now, round.writtenAt + (now - round.sentAt))
        : now;
    next = {
      ...next,
      rounds: [
        ...next.rounds,
        { key, start_ms: startMs, end_s: endS, arrived_at: arrivedAt },
      ].slice(-40),
    };
    if (next.sync_at !== null) {
      const guess = guessStreamOffset(timings(next), context.settings.delay_s * 1000, WRITE_LAG_MS);
      const synced = syncedStreamOffset(next.sync_at, timings(next), guess);
      if (synced !== null) next = { ...next, offset_ms: synced, nudge_ms: 0, sync_at: null };
      else if (now - next.sync_at > SYNC_WAIT_MS) next = { ...next, sync_at: null };
    }
  }

  // The league's own events every so many minutes, after a round only.
  const offset = streamOffset(next, context.settings);
  const after = timed(endS);
  const afterAt = { ...after, at: after.at + afterRoundMs(context.settings) };
  const afterShown =
    after.clock === 'ligo' ? afterAt.at : offset === null ? null : afterAt.at + offset;
  const sponsors =
    afterShown === null
      ? []
      : context.settings.custom.filter(
          (c) =>
            c.trigger === 'every' && afterShown - (next.shown[c.id] ?? 0) >= c.every_min * 60_000,
        );
  const sponsorItems = sponsors.map((c) =>
    itemOf({ id: `custom:${c.id}:${key}`, kind: 'custom', custom: c.id, ...afterAt }),
  );
  next = plan(next, context.settings, [...incoming, ...sponsorItems], now);
  const shown = { ...next.shown };
  for (const item of next.items)
    if (sponsorItems.some((s) => s.id === item.id) && item.status === 'planned' && afterShown)
      shown[item.custom ?? ''] = afterShown;
  return { ...next, shown };
}

const scoreText = (game: BroadcastLive['games'][number] | undefined): string | null =>
  game && game.score_a !== null && game.score_b !== null
    ? `${String(game.score_a)} – ${String(game.score_b)}`
    : null;

/**
 * The events a typed result adds: a map won, the series won, and the league's own events of a
 * map's end. Typed once the stream has shown it, so shown at once, even close to another.
 */
export function withTypedGames(
  events: StreamEventsLive,
  settings: StreamEventSettings,
  before: BroadcastLive['games'],
  after: BroadcastLive['games'],
  bestOf: number,
  now: number,
): StreamEventsLive {
  const needed = Math.ceil(bestOf / 2);
  const wins = (games: BroadcastLive['games'], side: 'a' | 'b') =>
    games.filter((game) => game.winner === side).length;
  const incoming: StreamEventItem[] = [];
  after.forEach((game, index) => {
    const n = index + 1;
    if (game.winner === null || before[index]?.winner) return;
    incoming.push(
      itemOf({
        id: `map:${String(n)}:${game.winner}`,
        kind: 'map_won',
        level: n,
        at: now + 1000,
        clock: 'ligo',
        forced: true,
        side: game.winner,
        how: scoreText(game),
      }),
    );
    for (const c of settings.custom.filter((custom) => custom.trigger === 'map_end'))
      incoming.push(
        itemOf({
          id: `custom:${c.id}:map${String(n)}`,
          kind: 'custom',
          custom: c.id,
          at: now + 1000 + settings.gap_s * 1000,
          clock: 'ligo',
        }),
      );
  });
  for (const side of ['a', 'b'] as const)
    if (wins(after, side) >= needed && wins(before, side) < needed)
      incoming.push(
        itemOf({
          id: `series:${side}`,
          kind: 'series_won',
          at: now + 1000,
          clock: 'ligo',
          forced: true,
          side,
          // A best-of-one's series is its map: its score says more than 1 – 0.
          how:
            bestOf === 1
              ? scoreText(after[0])
              : `${String(wins(after, 'a'))} – ${String(wins(after, 'b'))}`,
        }),
      );
  if (incoming.length === 0) return events;
  // The series' own event takes the map's place.
  const series = incoming.some((item) => item.kind === 'series_won');
  return plan(
    events,
    settings,
    series ? incoming.filter((item) => item.kind !== 'map_won') : incoming,
    now,
  );
}

/** What a caster may do from the broadcast or rehearsal page. */
export type EventControl =
  | { kind: 'sync' }
  | { kind: 'nudge'; ms: number }
  | { kind: 'pause'; paused: boolean }
  | {
      kind: 'test';
      event: Exclude<StreamEventKind, 'custom'>;
      form: StreamEventForm;
      player: string;
    }
  | { kind: 'show'; custom: string };

/** The events after a caster's control; null when it is not valid. */
export function withControl(
  events: StreamEventsLive,
  settings: StreamEventSettings,
  control: EventControl,
  now: number,
): StreamEventsLive | null {
  switch (control.kind) {
    case 'sync': {
      // The round may be in already, when the stream is further behind than a round lasts.
      const guess = guessStreamOffset(timings(events), settings.delay_s * 1000, WRITE_LAG_MS);
      const synced = syncedStreamOffset(now, timings(events), guess);
      return synced === null
        ? { ...events, sync_at: now }
        : { ...events, offset_ms: synced, nudge_ms: 0, sync_at: null };
    }
    case 'nudge': {
      const nudge = events.nudge_ms + control.ms;
      return Math.abs(nudge) > 600_000 ? null : { ...events, nudge_ms: nudge };
    }
    case 'pause':
      return { ...events, paused: control.paused };
    case 'test':
      return plan(
        events,
        settings,
        [
          itemOf({
            id: `test:${String(now)}`,
            kind: control.event,
            level: control.event === 'multi_kill' ? 5 : control.event === 'clutch' ? 3 : 1,
            at: now + 1000,
            clock: 'ligo',
            forced: true,
            side: 'a',
            player: control.player,
            how: control.event === 'round_won' ? 'KilledOpponents' : null,
            form: control.form,
          }),
        ],
        now,
      );
    case 'show': {
      if (!settings.custom.some((c) => c.id === control.custom)) return null;
      return plan(
        events,
        settings,
        [
          itemOf({
            id: `show:${control.custom}:${String(now)}`,
            kind: 'custom',
            custom: control.custom,
            at: now + 1000,
            clock: 'ligo',
            forced: true,
          }),
        ],
        now,
      );
    }
  }
}

/** An event as a scene shows it. */
export interface SceneEvent {
  id: string;
  kind: StreamEventKind;
  form: StreamEventForm;
  /** When it shows, on Ligo's clock. */
  at: number;
  level: number;
  side: 'a' | 'b' | null;
  player: string | null;
  how: string | null;
  custom: CustomStreamEvent | null;
}

/**
 * What a scene shows soon: nothing while the events are off or paused. The game's moments on
 * the in-game scene only; the full screen on scenes without the game, the bar on the in-game one.
 */
export function sceneEvents(
  live: BroadcastLive,
  settings: StreamEventSettings,
  scene: 'ingame' | 'other',
  now: number,
): SceneEvent[] {
  const events = eventsOf(live);
  if (!settings.enabled || events.paused) return [];
  const offset = streamOffset(events, settings);
  const gameplay = new Set<StreamEventKind>(ROUND_EVENT_KINDS);
  return events.items.flatMap((item): SceneEvent[] => {
    const at = showAt(item, offset);
    if (item.status !== 'planned' || at === null || at < now - LATE_MS || at > now + LOOKAHEAD_MS)
      return [];
    if (!item.forced && !allowed(settings, item.kind, item.level)) return [];
    if (scene === 'other' && gameplay.has(item.kind) && item.form === null) return [];
    const custom = settings.custom.find((c) => c.id === item.custom) ?? null;
    if (item.kind === 'custom' && !custom) return [];
    const chosen =
      item.form ??
      (custom ? custom.form : item.kind === 'custom' ? 'corner' : settings.kinds[item.kind].form);
    const form =
      scene === 'ingame' && chosen === 'full'
        ? 'lower'
        : scene === 'other' && chosen === 'bar'
          ? 'lower'
          : chosen;
    return [
      {
        id: item.id,
        kind: item.kind,
        form,
        at,
        level: item.level,
        side: item.side,
        player: item.player,
        how: item.how,
        custom,
      },
    ];
  });
}
