import * as z from 'zod';
import type { R6Unit } from './normalize.ts';

// What a round gives the stream's events (beta, maintainer, 19 December 2026): its multi-kills,
// its clutch, its opening kill, its trades and who won it, each at the moment it happened on
// the round's clock, so the scenes show it when the stream does. Never a result.

export interface R6Moment {
  kind: 'multi_kill' | 'clutch' | 'opening_kill' | 'trade' | 'round_won';
  /** Seconds after the action phase started. */
  at_s: number;
  /** The player, by their index in the unit's players; null for a round won. */
  player: number | null;
  side: 0 | 1;
  /** The kills of a multi-kill, the opponents of a clutch; 1 otherwise. */
  level: number;
  /** How a round was won (`KilledOpponents`, `Time`…); null otherwise. */
  how: string | null;
}

// Read apart from the normaliser, which leaves the countdown and the defuser's events out.
const endSchema = z.object({
  teams: z.array(z.object({ winCondition: z.string().optional() })).optional(),
  matchFeedback: z
    .array(
      z.object({
        phase: z.string().optional(),
        elapsedSeconds: z.number(),
        timeInSeconds: z.number().optional(),
      }),
    )
    .nullable(),
});

/** Won when a clock ran out: the round's own, or the defuser's. */
const ON_TIME = new Set(['Time', 'DefusedBomb']);

/**
 * When the round ended, in seconds after its action phase started: its last event, or, won on
 * time or by the defuser going off, when that clock ran out. Null when its clock never ran.
 */
export function r6RoundEnd(raw: unknown): number | null {
  const parsed = endSchema.safeParse(raw);
  if (!parsed.success) return null;
  const timed = (parsed.data.matchFeedback ?? []).filter((e) => e.phase !== undefined);
  const last = timed.at(-1);
  if (!last) return null;
  const onTime = parsed.data.teams?.some((t) => ON_TIME.has(t.winCondition ?? '')) ?? false;
  return last.elapsedSeconds + (onTime ? (last.timeInSeconds ?? 0) : 0);
}

/**
 * The round's moments. A multi-kill counts a player's kills in the round, or, with a window,
 * the most within that many seconds; it shows at the kill that made it. A team kill counts for
 * nothing. A clutch and the round show at its end (`endS`, from `r6RoundEnd`).
 */
export function r6Moments(unit: R6Unit, endS: number, multiKillWindowS: number | null): R6Moment[] {
  const sideOf = (player: number) => unit.players[player]?.side ?? 0;
  const kills = unit.events.flatMap((e) =>
    e.type === 'kill' && !e.team_kill && e.actor !== null && e.elapsed_s !== null
      ? [{ actor: e.actor, at: e.elapsed_s, trade: e.trade }]
      : [],
  );
  const moments: R6Moment[] = [];
  const moment = (kind: R6Moment['kind'], at_s: number, player: number, level = 1): R6Moment => ({
    kind,
    at_s,
    player,
    side: sideOf(player),
    level,
    how: null,
  });

  const byPlayer = new Map<number, number[]>();
  for (const kill of kills)
    byPlayer.set(kill.actor, [...(byPlayer.get(kill.actor) ?? []), kill.at]);
  for (const [player, times] of byPlayer) {
    let best = { level: 0, at: 0 };
    if (multiKillWindowS === null) best = { level: times.length, at: times.at(-1) ?? 0 };
    else
      times.forEach((at, end) => {
        const level = end - times.findIndex((start) => at - start <= multiKillWindowS) + 1;
        if (level > best.level) best = { level, at };
      });
    if (best.level >= 2) moments.push(moment('multi_kill', best.at, player, best.level));
  }

  unit.players.forEach((p, index) => {
    if (p.detail.clutch_vs > 0 && p.stats.clutch_wins > 0)
      moments.push(moment('clutch', endS, index, p.detail.clutch_vs));
  });
  const [opening] = kills;
  if (opening) moments.push(moment('opening_kill', opening.at, opening.actor));
  for (const kill of kills) if (kill.trade) moments.push(moment('trade', kill.at, kill.actor));
  const winner = unit.sides.find((side) => side.won);
  if (winner)
    moments.push({
      kind: 'round_won',
      at_s: endS,
      player: null,
      side: winner.idx,
      level: 1,
      how: winner.win_condition,
    });
  return moments.sort((x, y) => x.at_s - y.at_s);
}
