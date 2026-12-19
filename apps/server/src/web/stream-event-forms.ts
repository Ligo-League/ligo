import { randomBytes } from 'node:crypto';
import { STREAM_EVENT_KINDS } from '@ligo/core';
import { STREAM_EVENT_FORMS } from '@ligo/db';
import type { EventControl } from '../services/stream-event-plan.ts';
import { EVENT_PRESETS, type EventPreset } from '../services/stream-events.ts';

// The forms of the stream's events (beta) on the broadcast and rehearsal pages: league staff's
// settings and presets, casters' sync, nudge, pause, test and their click on a league's event.

/** The page actions; `events-settings` and `events-preset` are league staff's. */
export const EVENT_ACTIONS = [
  'events-settings',
  'events-preset',
  'events-sync',
  'events-nudge',
  'events-pause',
  'events-test',
  'events-show',
] as const;
export type EventAction = (typeof EVENT_ACTIONS)[number];

/** The kinds a caster may test, and those staff set one by one. */
export const SET_KINDS = STREAM_EVENT_KINDS.filter((kind) => kind !== 'custom');
/** The most rows of the league's own events, one of them empty to add another. */
export const CUSTOM_ROWS = 12;

const text = (form: Record<string, unknown>, name: string): string => {
  const value = form[name];
  return typeof value === 'string' ? value : '';
};
/** A number typed, or NaN, which the settings' schema refuses. */
const number = (form: Record<string, unknown>, name: string): number => {
  const value = text(form, name).trim();
  return /^-?\d{1,6}$/.test(value) ? Number(value) : Number.NaN;
};

/** The settings as the form sends them, for `streamEventSettingsSchema` to check. */
export function eventSettingsOfForm(form: Record<string, unknown>): unknown {
  const window = text(form, 'multi_kill_window_s').trim();
  const kinds = Object.fromEntries(
    SET_KINDS.map((kind) => [
      kind,
      {
        on: text(form, `kind_${kind}_on`) === 'on',
        min: number(form, `kind_${kind}_min`),
        form: text(form, `kind_${kind}_form`),
      },
    ]),
  );
  const custom = Array.from({ length: CUSTOM_ROWS }, (_, index) => index).flatMap((index) => {
    const title = text(form, `custom_${String(index)}_title`).trim();
    if (!title) return [];
    const id = text(form, `custom_${String(index)}_id`);
    return [
      {
        // A new row gets its own ID, kept from then on.
        id: /^[a-z0-9]{1,12}$/.test(id) ? id : randomBytes(6).toString('hex'),
        title,
        line: text(form, `custom_${String(index)}_line`),
        form: text(form, `custom_${String(index)}_form`),
        trigger: text(form, `custom_${String(index)}_trigger`),
        every_min: number(form, `custom_${String(index)}_every`),
      },
    ];
  });
  return {
    enabled: text(form, 'enabled') === 'on',
    gap_s: number(form, 'gap_s'),
    per_round: number(form, 'per_round'),
    delay_s: number(form, 'delay_s'),
    multi_kill_window_s: window === '' ? null : number(form, 'multi_kill_window_s'),
    kinds,
    custom,
  };
}

export function eventPresetOfForm(form: Record<string, unknown>): EventPreset | null {
  return EVENT_PRESETS.find((preset) => preset === text(form, 'preset')) ?? null;
}

/** A caster's control from its form; null when it is not one. */
export function eventControlOfForm(
  action: Exclude<EventAction, 'events-settings' | 'events-preset'>,
  form: Record<string, unknown>,
  samplePlayer: string,
): EventControl | null {
  switch (action) {
    case 'events-sync':
      return { kind: 'sync' };
    case 'events-nudge': {
      const ms = number(form, 'ms');
      return ms === 2000 || ms === -2000 ? { kind: 'nudge', ms } : null;
    }
    case 'events-pause':
      return { kind: 'pause', paused: text(form, 'paused') === 'yes' };
    case 'events-test': {
      const event = SET_KINDS.find((kind) => kind === text(form, 'event'));
      const shape = STREAM_EVENT_FORMS.find((entry) => entry === text(form, 'form'));
      return event && shape ? { kind: 'test', event, form: shape, player: samplePlayer } : null;
    }
    case 'events-show':
      return { kind: 'show', custom: text(form, 'custom') };
  }
}
