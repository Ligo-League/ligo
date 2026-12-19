// Events on stream (beta, maintainer, 19 December 2026): a multi-kill, a clutch, a map won, a
// sponsor's word, shown on the scenes over the game. Most viewers want the game itself, so few
// are shown: a gap between two, a number a round, the more important one when two clash, and
// none late. Then when each shows: the game's clock, moved to the stream's, which is minutes
// behind.

/** What can be shown: from the replays, from the score the casters type, or the league's own. */
export const STREAM_EVENT_KINDS = [
  'multi_kill',
  'clutch',
  'opening_kill',
  'trade',
  'round_won',
  'map_won',
  'series_won',
  'custom',
] as const;
export type StreamEventKind = (typeof STREAM_EVENT_KINDS)[number];

/** The kinds a round's replay gives. */
export const ROUND_EVENT_KINDS = [
  'multi_kill',
  'clutch',
  'opening_kill',
  'trade',
  'round_won',
] as const satisfies readonly StreamEventKind[];

/**
 * Which of two clashing events is shown: an ace before a clutch 1v3, before a map won, before a
 * 4K. `level` is the kills of a multi-kill or the opponents of a clutch.
 */
export function eventPriority(kind: StreamEventKind, level: number): number {
  switch (kind) {
    case 'multi_kill':
      return level >= 5 ? 100 : level === 4 ? 80 : level === 3 ? 55 : 20;
    case 'clutch':
      return level >= 3 ? 90 + Math.min(level - 3, 2) * 3 : level === 2 ? 60 : 30;
    case 'series_won':
      return 98;
    case 'map_won':
      return 85;
    case 'custom':
      return 50;
    case 'opening_kill':
      return 25;
    case 'trade':
      return 15;
    case 'round_won':
      return 10;
  }
}

export interface EventSlot {
  /** One per event: the same event sent twice is kept once. */
  id: string;
  /** When it shows on stream, in Unix milliseconds. */
  at: number;
  /** The higher wins when two clash. */
  priority: number;
  /** The round it happened in; null outside rounds. */
  round: string | null;
  /** Asked for by a caster: shown whatever else is planned. */
  forced: boolean;
  status: 'planned' | 'dropped';
}

export interface EventRules {
  /** The least time between two events. */
  gapMs: number;
  /** The most events of one round. */
  perRound: number;
  /** An event more this late is not shown at all. */
  lateMs: number;
  /** An event this close to showing is never taken back: the scenes may have it already. */
  lockMs: number;
}

/**
 * The events planned once these arrive. Each is planned unless it clashes, by time or by its
 * round, with one that is more important or about to show; it takes the place of less important
 * ones not on screen yet. Decided once, so what was planned is not undone by a later click.
 */
export function admitEvents(
  slots: readonly EventSlot[],
  incoming: readonly Omit<EventSlot, 'status'>[],
  rules: EventRules,
  now: number,
): EventSlot[] {
  const out = slots.map((s) => ({ ...s }));
  const known = new Set(out.map((s) => s.id));
  const fresh = incoming
    .filter((e) => {
      if (known.has(e.id)) return false;
      known.add(e.id);
      return true;
    })
    .sort((x, y) => Number(y.forced) - Number(x.forced) || y.priority - x.priority || x.at - y.at);
  for (const event of fresh) {
    const planned = out.filter((s) => s.status === 'planned');
    const near = planned.filter((s) => Math.abs(s.at - event.at) < rules.gapMs);
    const unlocked = (s: EventSlot) => !s.forced && s.at > now + rules.lockMs;
    if (event.forced) {
      for (const s of near.filter(unlocked)) s.status = 'dropped';
      out.push({ ...event, status: 'planned' });
      continue;
    }
    const yields = (s: EventSlot) => unlocked(s) && s.priority < event.priority;
    if (event.at < now - rules.lateMs || !near.every(yields)) {
      out.push({ ...event, status: 'dropped' });
      continue;
    }
    const sameRound =
      event.round === null
        ? []
        : planned.filter((s) => s.round === event.round && !near.includes(s));
    let victim: EventSlot | undefined;
    if (sameRound.length >= rules.perRound) {
      victim = sameRound.filter(yields).sort((x, y) => x.priority - y.priority)[0];
      if (!victim) {
        out.push({ ...event, status: 'dropped' });
        continue;
      }
    }
    for (const s of near) s.status = 'dropped';
    if (victim) victim.status = 'dropped';
    out.push({ ...event, status: 'planned' });
  }
  return out;
}

/** A round as the stream's clock reads it. */
export interface RoundTiming {
  key: string;
  /** The round's own time (the replay's), at its action phase's start. */
  startMs: number;
  /** Its last event, in seconds after the action phase started. */
  endS: number;
  /** When its file reached Ligo, on Ligo's clock. */
  arrivedAt: number;
}

const median = (values: readonly number[]): number => {
  const sorted = [...values].sort((x, y) => x - y);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1
    ? (sorted[middle] ?? 0)
    : ((sorted[middle - 1] ?? 0) + (sorted[middle] ?? 0)) / 2;
};

/**
 * What to add to a moment on the round's clock to show it with the stream, guessed before any
 * sync: a file is written `writeLagMs` after the round's last event, and the stream is
 * `delayMs` behind the game. The median of the rounds: a round won on time ends long after its
 * last event.
 */
export function guessStreamOffset(
  rounds: readonly RoundTiming[],
  delayMs: number,
  writeLagMs: number,
): number | null {
  if (rounds.length === 0) return null;
  return (
    median(rounds.map((r) => r.arrivedAt - writeLagMs - (r.startMs + r.endS * 1000))) + delayMs
  );
}

/** How far from the guess a caster's sync may be: past it, the round is another one. */
const SYNC_WINDOW_MS = 120_000;

/**
 * The offset from a caster's sync: they saw a round's action phase start on the stream at
 * `pressAt`. The round is the one the guess puts nearest; null until it has arrived.
 */
export function syncedStreamOffset(
  pressAt: number,
  rounds: readonly RoundTiming[],
  guess: number | null,
): number | null {
  if (guess === null) return null;
  let best: RoundTiming | null = null;
  for (const round of rounds) {
    const distance = Math.abs(round.startMs + guess - pressAt);
    if (
      distance <= SYNC_WINDOW_MS &&
      (!best || distance < Math.abs(best.startMs + guess - pressAt))
    )
      best = round;
  }
  return best ? pressAt - best.startMs : null;
}
