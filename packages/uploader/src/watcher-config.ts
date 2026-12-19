import * as z from 'zod';

// What the server gives the MatchReplay watcher of the stream's events (beta), on the broadcast
// and rehearsal pages: the match, where the rounds go, and the parser build to read them with.

/** The texts the watcher shows, from the server's message catalog (`web.events.watch.<key>`). */
export const WATCHER_MESSAGES = [
  'pick',
  'pickHelp',
  'unsupported',
  'watching',
  'lastRound',
  'simulate',
  'simulateHelp',
  'simulating',
  'simulated',
  'noRounds',
  'stop',
  'unreadable',
  'refused.events_off',
  'refused.not_on_air',
  'refused.no_rehearsal',
  'refused.other',
  'parserChanged',
] as const;
export type WatcherMessage = (typeof WATCHER_MESSAGES)[number];

export const watcherConfigSchema = z.strictObject({
  matchId: z.int(),
  /** The session's CSRF token, sent in a header with every round. */
  csrf: z.string(),
  /** The match on air's scenes, or the caster's rehearsal's. */
  scope: z.enum(['live', 'rehearsal']),
  parser: z.strictObject({ version: z.string(), wasm: z.string(), worker: z.string() }),
  /** A worker that only keeps time: a hidden tab's own timers run once a minute at most. */
  tick: z.string(),
  messages: z.record(z.enum(WATCHER_MESSAGES), z.string()),
});
export type WatcherConfig = z.infer<typeof watcherConfigSchema>;
