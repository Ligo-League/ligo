import { describe, expect, it } from 'vitest';
import {
  broadcastSettingsSchema,
  requestPayloadSchema,
  rosterMovePayloadSchema,
  themeSchema,
} from './json.ts';

describe('themeSchema', () => {
  it('accepts an empty theme: every colour then takes the default', () => {
    expect(themeSchema.parse({})).toEqual({});
  });

  it('accepts any subset of the colours as #RRGGBB', () => {
    const theme = { background: '#0F1218', accent: '#f7be50' };
    expect(themeSchema.parse(theme)).toEqual(theme);
  });

  it.each([
    ['a colour name', { accent: 'gold' }],
    ['a short code', { accent: '#FB0' }],
    ['an unknown key', { accent: '#F7BE50', acent: '#000000' }],
  ])('refuses %s', (_name, theme) => {
    expect(themeSchema.safeParse(theme).success).toBe(false);
  });
});

describe('a mercato move’s payload', () => {
  const move = {
    outId: 2,
    in: { playerId: 7, role: 'player' },
    windowId: 1,
    counted: true,
    fromTeamId: null,
    exceptionReason: null,
  };

  it('is a request payload, a swap, an arrival or a departure', () => {
    expect(requestPayloadSchema.parse(move)).toEqual(move);
    expect(rosterMovePayloadSchema.parse({ ...move, outId: null })).toMatchObject({ outId: null });
    expect(rosterMovePayloadSchema.parse({ ...move, in: null })).toMatchObject({ in: null });
  });

  it('refuses a role that is not a starter or a substitute, and unknown keys', () => {
    expect(() =>
      rosterMovePayloadSchema.parse({ ...move, in: { playerId: 7, role: 'coach' } }),
    ).toThrow();
    expect(() => rosterMovePayloadSchema.parse({ ...move, extra: 1 })).toThrow();
  });
});

describe('a broadcast’s settings', () => {
  it('still read those saved before the countdown became an instant and frames had a choice', () => {
    const saved = {
      countdown_to: '00:05',
      caster_count: 1,
      casters: [{ name: 'Alpha', handle: '', camera_url: 'https://vdo.ninja/?view=a' }],
      guest: null,
      host_count: 1,
      hosts: [],
      show_maps: true,
    };
    expect(broadcastSettingsSchema.parse(saved)).toMatchObject({
      countdown_at: null,
      casters: [{ name: 'Alpha', in_obs: false }],
      // Saved before the stream's events: off, and few once on.
      events: {
        enabled: false,
        gap_s: 30,
        per_round: 1,
        kinds: {
          multi_kill: { on: true, min: 4, form: 'lower' },
          opening_kill: { on: false },
          series_won: { form: 'full' },
        },
        custom: [],
      },
    });
  });
});
