import { broadcastLiveSchema, streamEventSettingsSchema, type BroadcastLive } from '@ligo/db';
import { describe, expect, it } from 'vitest';
import clutch1v3 from '../../../../packages/titles/src/r6/golden/clutch-1v3.round.json' with { type: 'json' };
import {
  eventsOf,
  sceneEvents,
  streamOffset,
  withControl,
  withRound,
  withTypedGames,
  type RoundContext,
} from './stream-event-plan.ts';

const on = streamEventSettingsSchema.parse({ enabled: true });
const START = Date.parse(clutch1v3.timestamp);
const empty = () => eventsOf(broadcastLiveSchema.parse({}));
const live = (events = empty()): BroadcastLive => ({ ...broadcastLiveSchema.parse({}), events });

/** The golden round with accounts, side 0 being the lineup of team B. */
function withAccounts() {
  const raw = structuredClone(clutch1v3);
  raw.players.forEach((p, i) => (p.profileID = `00000000-0000-0000-0000-00000000000${String(i)}`));
  const teamOf = new Map(
    raw.players.map((p) => [p.profileID, p.teamIndex === 0 ? 'B' : 'A'] as const),
  );
  return { raw, teamOf };
}

const context = (overrides: Partial<RoundContext> = {}): RoundContext => ({
  settings: on,
  parser: 'test',
  tradeWindowS: 10,
  accounts: null,
  ...overrides,
});

/** The round's file arrives 55 s after its last event (130 s), on the round's clock. */
const arrival = START + 130_000 + 55_000;
const round = { raw: clutch1v3, writtenAt: null, sentAt: null, simulated: false };

describe('a round’s events on stream', () => {
  it('plans the round’s 4K at the stream’s time, three minutes behind, and drops the rest', () => {
    const events = withRound(empty(), round, context(), arrival);
    if (!events) throw new Error('not read');
    // 55 s from start to file, less the write lag, plus the 3 minute delay.
    expect(streamOffset(events, on)).toBe(225_000);
    const planned = events.items.filter((item) => item.status === 'planned');
    // The quiet default: one event a round, the clutch 1v3 before the 4K, both at 130 s.
    expect(planned.map((item) => [item.kind, item.level, item.player])).toEqual([
      ['clutch', 3, 'Gruby'],
    ]);
    expect(planned[0]?.at).toBe(START + 130_000);
    // Not the 2K, below the league's least; the opening kill and trades are off.
    expect(events.items.map((item) => item.kind)).toEqual(['multi_kill', 'clutch']);
    // Sent again: nothing changes.
    expect(withRound(events, round, context(), arrival + 5_000)).toBe(events);
  });

  it('names the teams from the players’ accounts, and Ligo’s names for them', () => {
    const { raw, teamOf } = withAccounts();
    const nameOf = new Map([[raw.players[2]?.profileID ?? '', 'Gruby Ligo']]);
    const events = withRound(
      empty(),
      { ...round, raw },
      context({ accounts: { teamOf, nameOf, minKnown: 3 } }),
      arrival,
    );
    expect(events?.items.find((item) => item.kind === 'clutch')).toMatchObject({
      side: 'b',
      player: 'Gruby Ligo',
    });
  });

  it('times a simulated round from now, and keeps it out of the stream’s clock', () => {
    const events = withRound(empty(), { ...round, simulated: true }, context(), 1_000);
    expect(events?.rounds).toEqual([]);
    expect(events?.items.find((item) => item.status === 'planned')).toMatchObject({
      clock: 'ligo',
      // 5 s after it arrives for the round's first moment, its opening kill at 79 s: the
      // clutch at 130 s comes 51 s later.
      at: 1_000 + 5_000 + 51_000,
    });
  });

  it('shows a sponsor after a round, every so many minutes only', () => {
    const settings = streamEventSettingsSchema.parse({
      enabled: true,
      custom: [{ id: 'sp', title: 'Sponsorisé par X', trigger: 'every', every_min: 10 }],
    });
    const first = withRound(empty(), round, context({ settings }), arrival);
    const sponsor = first?.items.find((item) => item.kind === 'custom');
    expect(sponsor).toMatchObject({ status: 'planned', custom: 'sp' });
    // Past the gap after the round's end, so the round's clutch keeps its place.
    expect(first?.shown.sp).toBe(START + 130_000 + 31_000 + 225_000);
  });
});

describe('a result typed on the broadcast page', () => {
  const game = (winner: 'a' | 'b' | null, a: number | null = null, b: number | null = null) => ({
    winner,
    score_a: a,
    score_b: b,
  });

  it('shows the map won at once, then the series won instead of its last map', () => {
    const map = withTypedGames(empty(), on, [], [game('a', 7, 5)], 3, 1_000);
    expect(map.items).toMatchObject([
      { kind: 'map_won', level: 1, side: 'a', how: '7 – 5', at: 2_000, status: 'planned' },
    ]);
    const series = withTypedGames(
      map,
      on,
      [game('a', 7, 5)],
      [game('a', 7, 5), game('a', 7, 3)],
      3,
      100_000,
    );
    expect(series.items.slice(1)).toMatchObject([{ kind: 'series_won', side: 'a', how: '2 – 0' }]);
    // Typed again: shown once.
    expect(withTypedGames(series, on, [], [game('a', 7, 5)], 3, 200_000)).toEqual(series);
  });
});

describe('a caster’s controls', () => {
  it('syncs the stream on a round starting on it, once its file is in', () => {
    const waiting = withControl(empty(), on, { kind: 'sync' }, START + 230_000);
    expect(waiting?.sync_at).toBe(START + 230_000);
    const synced = withRound(waiting ?? empty(), round, context(), arrival);
    expect(synced).toMatchObject({ offset_ms: 230_000, sync_at: null });
    const nudged = withControl(synced ?? empty(), on, { kind: 'nudge', ms: -2_000 }, 0);
    expect(nudged && streamOffset(nudged, on)).toBe(228_000);
  });

  it('tests a kind of event in a form, and shows only the league’s own events', () => {
    const test = withControl(
      empty(),
      on,
      { kind: 'test', event: 'multi_kill', form: 'corner', player: 'Joueur' },
      10_000,
    );
    expect(test?.items).toMatchObject([
      { kind: 'multi_kill', level: 5, form: 'corner', forced: true, at: 11_000 },
    ]);
    expect(withControl(empty(), on, { kind: 'show', custom: 'none' }, 0)).toBeNull();
  });
});

describe('what a scene shows', () => {
  const planned = withRound(empty(), round, context(), arrival) ?? empty();
  const at = START + 130_000 + 225_000;

  it('sends an event a few seconds before it shows, and not once it is late', () => {
    expect(sceneEvents(live(planned), on, 'ingame', at - 10_000)).toEqual([]);
    expect(sceneEvents(live(planned), on, 'ingame', at - 4_000)).toMatchObject([
      { kind: 'clutch', form: 'lower', at, player: 'Gruby' },
    ]);
    expect(sceneEvents(live(planned), on, 'ingame', at + 4_000)).toEqual([]);
  });

  it('shows the game’s moments on the in-game scene only, and nothing paused or off', () => {
    expect(sceneEvents(live(planned), on, 'other', at)).toEqual([]);
    expect(sceneEvents(live({ ...planned, paused: true }), on, 'ingame', at)).toEqual([]);
    expect(sceneEvents(live(planned), { ...on, enabled: false }, 'ingame', at)).toEqual([]);
    // A clutch turned off since: not shown either.
    const off = { ...on, kinds: { ...on.kinds, clutch: { ...on.kinds.clutch, on: false } } };
    expect(sceneEvents(live(planned), off, 'ingame', at)).toEqual([]);
  });

  it('shows the series won on the whole screen of a scene without the game, lower in game', () => {
    const won = withTypedGames(empty(), on, [], [{ winner: 'b', score_a: 1, score_b: 7 }], 1, 0);
    expect(sceneEvents(live(won), on, 'other', 1_000)).toMatchObject([
      { kind: 'series_won', form: 'full' },
    ]);
    expect(sceneEvents(live(won), on, 'ingame', 1_000)).toMatchObject([
      { kind: 'series_won', form: 'lower' },
    ]);
  });
});
