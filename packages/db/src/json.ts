import {
  ADDABLE_TEAM_ROLES,
  ROSTER_COLORS_MAX,
  ROSTER_COLORS_MIN,
  START_SIDES,
  STREAM_EVENT_KINDS,
  VETO_ACTIONS,
  VETO_OPENINGS,
  vetoFormatSchema,
} from '@ligo/core';
import { z } from 'zod';
import { ACCREDITATION_KINDS, LEGAL_STATUSES, REGISTRATION_ROLES, SIDES } from './schema/enums.ts';

// zod schemas for the `*_json` columns that are not league rule settings.
// Rule settings (points, tie-breaks, ruleset, scheduling, season, stage) live in @ligo/core.

/** `org.settings_json`. The design doc names no org setting yet. */
/**
 * `org.settings_json`: settings of the whole group. `club_roles`: how many managers a club may
 * have besides its owner (maintainer, 14 November 2026: a setting; 3 like a roster's managers
 * until the league says otherwise).
 */
export const orgSettingsSchema = z.strictObject({
  club_roles: z
    .strictObject({ managers_max: z.int().min(0).default(3) })
    .default({ managers_max: 3 }),
  // A roster's own players before any competition (M-34): how many, and how long its
  // invitation link lasts.
  rosters: z
    .strictObject({
      players_max: z.int().min(1).max(50).default(10),
      invite_days: z.int().min(1).max(60).default(7),
    })
    .default({ players_max: 10, invite_days: 7 }),
});
export type OrgSettings = z.infer<typeof orgSettingsSchema>;

const hexColor = z.string().regex(/^#[0-9a-fA-F]{6}$/);

/**
 * `competition.theme_json`: the colours of the league's images. Every key is optional; a missing
 * one takes the renderer's default.
 */
export const themeSchema = z.strictObject({
  background: hexColor.optional(),
  surface: hexColor.optional(),
  text: hexColor.optional(),
  muted: hexColor.optional(),
  accent: hexColor.optional(),
  /** A cup's seed under each team's name on match pictures (maintainer, 7 December 2026). */
  seed_line: z.boolean().optional(),
  /**
   * The strip along the bottom of the pictures, left to right (maintainer, 17 December 2026); its
   * ends also colour each team's side. A missing one is the stream's blue, white or red.
   */
  strip_left: hexColor.optional(),
  strip_middle: hexColor.optional(),
  strip_right: hexColor.optional(),
  /**
   * No longer used: the pictures were light or dark (M-65) until they all took the stream's look
   * (maintainer, 17 December 2026). Kept so that a league's stored theme still reads, as are the
   * light look's colours above.
   */
  look: z.enum(['light', 'dark']).optional(),
});
export type Theme = z.infer<typeof themeSchema>;

/** `team.colors_json`. "At least 2 colours" is a registration-form rule, not a storage rule. */
export const teamColorsSchema = z.array(hexColor);
export type TeamColors = z.infer<typeof teamColorsSchema>;

/** `club.socials_json` and `team.socials_json`. Links are rendered on public pages, so only http(s) is accepted. */
export const teamSocialsSchema = z.array(
  z.strictObject({
    label: z.string().min(1),
    url: z.url({ protocol: /^https?$/ }),
  }),
);
export type TeamSocials = z.infer<typeof teamSocialsSchema>;

/** `game.bans_json`: the maps banned before this game, in ban order. */
export const gameBansSchema = z.array(
  z.strictObject({ side: z.enum(SIDES), map: z.string().min(1) }),
);
export type GameBans = z.infer<typeof gameBansSchema>;

/**
 * `match.veto_json`: the veto's format, pool and timer, frozen when it starts, so that staff
 * changing the settings mid-veto cannot break the steps already taken.
 */
export const matchVetoSchema = z.strictObject({
  format: vetoFormatSchema,
  pool: z.array(z.string().min(1)),
  step_seconds: z.int().min(1),
  /** How team A was found; vetoes started before the coin toss existed were all ranked. */
  opening: z.enum(VETO_OPENINGS).default('ranked'),
  /**
   * The match side of the veto's team A. Missing on vetoes started before the coin toss, whose
   * team A was always `match.side_chooser`.
   */
  team_a: z.enum(SIDES).optional(),
  /**
   * Minutes before the match from which steps are timed (M-59). Missing on vetoes started before
   * the setting existed, whose every step is timed, as null says.
   */
  timer_minutes_before: z.int().min(1).nullable().optional(),
  /** When the server's clock first saw the timer due, while it still is (M-59). */
  timer_armed_at: z.int().nullable().optional(),
});
export type MatchVeto = z.infer<typeof matchVetoSchema>;

/**
 * A `registration` request (design doc section 7, "Registration"): a new club, or one the filer
 * already runs, the roster's details, and the rulebook version the filer accepted. The players
 * join apart, each from the invitation (`registration_player`).
 */
export const registrationPayloadSchema = z.strictObject({
  club: z.discriminatedUnion('kind', [
    z.strictObject({
      kind: z.literal('new'),
      name: z.string().min(2).max(40),
      city: z.string().min(1).max(60).nullable(),
      legalStatus: z.enum(LEGAL_STATUSES).nullable(),
      socials: teamSocialsSchema.max(5),
      // A Discord invitation, shown on the club's page: https only.
      discordUrl: z.url({ protocol: /^https$/ }).nullable(),
    }),
    z.strictObject({ kind: z.literal('existing'), clubId: z.int().positive() }),
  ]),
  roster: z.strictObject({
    name: z.string().min(2).max(40),
    tag: z.string().regex(/^[A-Z0-9]{2,12}$/),
    colors: teamColorsSchema.min(ROSTER_COLORS_MIN).max(ROSTER_COLORS_MAX),
    /** The uploaded logo, by its key in the asset store; none yet is allowed. */
    logoKey: z
      .string()
      .regex(/^uploads\/[0-9a-f]{64}\.png$/)
      .nullable(),
    canStream: z.boolean(),
  }),
  rules: z.strictObject({ versionId: z.int().positive(), acceptedAt: z.int().nonnegative() }),
});
export type RegistrationPayload = z.infer<typeof registrationPayloadSchema>;

/**
 * `request.payload_json` of a registration that enters an existing roster (M-33, maintainer,
 * 15 November 2026): the roster is the request's `team_id`, its lineup the registration's
 * players; only the rulebook accepted is kept here. Registrations filed before carry the
 * roster and its club instead (`registrationPayloadSchema`), kept for their history.
 */
export const rosterRegistrationPayloadSchema = z.strictObject({
  rules: z.strictObject({ versionId: z.int().positive(), acceptedAt: z.int().nonnegative() }),
});
export type RosterRegistrationPayload = z.infer<typeof rosterRegistrationPayloadSchema>;

/**
 * `request.payload_json` of a mercato move (design doc section 7; O-35): who leaves the roster's
 * lineup, who arrives from its own players and in which role, the window it was filed in, whether
 * it counts against the limit, the roster the incoming player leaves, and, for a staff
 * exception, why. What counts is fixed when filed, so a team's count is read without
 * recomputing every move.
 */
export const rosterMovePayloadSchema = z.strictObject({
  outId: z.int().positive().nullable(),
  in: z.strictObject({ playerId: z.int().positive(), role: z.enum(REGISTRATION_ROLES) }).nullable(),
  windowId: z.int().positive().nullable(),
  counted: z.boolean(),
  fromTeamId: z.int().positive().nullable(),
  exceptionReason: z.string().min(1).max(500).nullable(),
});
export type RosterMovePayload = z.infer<typeof rosterMovePayloadSchema>;

/** `audit_log.before_json` / `after_json`: a snapshot of the changed entity. */
export const auditSnapshotSchema = z.record(z.string(), z.unknown());

/** `replay_file.parsed_json`: the title's ParsedUnit, checked by its normaliser before storing. */
export const parsedUnitJsonSchema = z.record(z.string(), z.unknown());

/** `replay_segment.team_map_json`: the match side of each file side of the lobby. */
/** `replay_alert.details_json`: what staff read in the alert; names, never accounts. */
export const replayAlertDetailsSchema = z.strictObject({
  game: z.int().optional(),
  lobbyId: z.string().optional(),
  fileName: z.string().optional(),
  name: z.string().optional(),
  side: z.enum(['a', 'b']).optional(),
  issue: z.string().optional(),
});
export type ReplayAlertDetails = z.infer<typeof replayAlertDetailsSchema>;

export const teamMapSchema = z.tuple([z.enum(['a', 'b']), z.enum(['a', 'b'])]);

/** `game.stitch_checks_json`: the last stitch plan's checks, for the staff review page. */
export const stitchChecksSchema = z.array(
  z.strictObject({ code: z.string(), ok: z.boolean().nullable() }),
);

/**
 * `league_guild.match_channel_role_ids_json`: the server's roles added to every match channel,
 * such as its commentators (M-60). Discord IDs are text: snowflakes exceed safe integers.
 */
export const MATCH_CHANNEL_ROLES_MAX = 25;
export const matchChannelRoleIdsSchema = z
  .array(z.string().regex(/^\d{1,20}$/))
  .max(MATCH_CHANNEL_ROLES_MAX);

/** `round_player.operator_swaps_json`: operators in swap order, during preparation. */
export const operatorSwapsSchema = z.array(z.string());

/** `job.payload_json`: each kind's payload is checked by its handler. */
export const jobPayloadSchema = z.record(z.string(), z.unknown());
export type AuditSnapshot = z.infer<typeof auditSnapshotSchema>;
export const accreditationKindSchema = z.enum(ACCREDITATION_KINDS);

/**
 * `request.payload_json`: what a team asks for, about one player (design doc section 5, "Team
 * requests"). The request's `kind` says which shape it has; the server checks the pair.
 */
export const requestPayloadSchema = z.union([
  z.strictObject({ playerId: z.int().positive(), role: z.enum(ADDABLE_TEAM_ROLES) }),
  z.strictObject({ playerId: z.int().positive() }),
  // `registration`: filed before the team existed (until 15 November 2026), so it carries the
  // roster and its club; since, it names its roster in `team_id`.
  z.lazy(() => registrationPayloadSchema),
  z.lazy(() => rosterRegistrationPayloadSchema),
  z.lazy(() => rosterMovePayloadSchema),
]);
export type RequestPayload = z.infer<typeof requestPayloadSchema>;

// A webcam shown on a stream overlay: a name, a line under it, and optionally the camera's own
// link (a VDO.Ninja view link, say), shown in the overlay's window; https only.
const overlayCameraSchema = z.strictObject({
  name: z.string().max(60).default(''),
  handle: z.string().max(60).default(''),
  camera_url: z
    .url({ protocol: /^https$/ })
    .max(500)
    .nullable()
    .default(null),
  /**
   * The webcam is a source of the caster's own OBS, placed behind the scene: the frame stays
   * transparent. Otherwise it shows the link's video, or the league's card without one.
   */
  in_obs: z.boolean().default(false),
});
export type OverlayCamera = z.infer<typeof overlayCameraSchema>;

/** How an event shows on stream: in the in-game bar, a small card in a lower corner, a band
 * along the bottom, or the whole screen (scenes without the game only). */
export const STREAM_EVENT_FORMS = ['bar', 'corner', 'lower', 'full'] as const;
export type StreamEventForm = (typeof STREAM_EVENT_FORMS)[number];

const eventKindSetting = (on: boolean, min: number, form: StreamEventForm) =>
  z
    .strictObject({
      on: z.boolean().default(on),
      /** The least kills of a multi-kill, opponents of a clutch, to show it. */
      min: z.int().min(1).max(5).default(min),
      form: z.enum(STREAM_EVENT_FORMS).default(form),
    })
    .prefault({});

/** One of the league's own events: a sponsor's word, a notice. */
const customEventSchema = z.strictObject({
  id: z.string().regex(/^[a-z0-9]{1,12}$/),
  title: z.string().trim().min(1).max(40),
  line: z.string().trim().max(80).default(''),
  form: z.enum(['corner', 'lower', 'full']).default('corner'),
  /** A caster's click only, every so many minutes between two rounds, or at each map's end. */
  trigger: z.enum(['manual', 'every', 'map_end']).default('manual'),
  every_min: z.int().min(5).max(180).default(15),
});
export type CustomStreamEvent = z.infer<typeof customEventSchema>;

/**
 * The stream's events (beta, maintainer, 19 December 2026), set by league staff: off until
 * turned on, and few by default, since most viewers want the game itself.
 */
export const streamEventSettingsSchema = z
  .strictObject({
    enabled: z.boolean().default(false),
    /** The least time between two events. */
    gap_s: z.int().min(5).max(600).default(30),
    per_round: z.int().min(1).max(5).default(1),
    /** How far the stream is behind the game, before a caster syncs it. */
    delay_s: z.int().min(0).max(900).default(180),
    /** Null: a multi-kill counts the round's kills; else only those within so many seconds. */
    multi_kill_window_s: z.int().min(1).max(60).nullable().default(null),
    kinds: z
      .strictObject({
        multi_kill: eventKindSetting(true, 4, 'lower'),
        clutch: eventKindSetting(true, 2, 'lower'),
        opening_kill: eventKindSetting(false, 1, 'bar'),
        trade: eventKindSetting(false, 1, 'bar'),
        round_won: eventKindSetting(false, 1, 'bar'),
        map_won: eventKindSetting(true, 1, 'lower'),
        series_won: eventKindSetting(true, 1, 'full'),
      })
      .prefault({}),
    custom: z.array(customEventSchema).max(12).default([]),
  })
  .prefault({});
export type StreamEventSettings = z.infer<typeof streamEventSettingsSchema>;

/**
 * `broadcast.settings_json`: what staff set for a league's stream overlays (design doc section
 * 18), kept from one match to the next: the countdown, the casters and the interview.
 */
export const broadcastSettingsSchema = z.strictObject({
  /** When the scenes' countdown ends, in Unix milliseconds; null: none. */
  countdown_at: z.int().min(0).nullable().default(null),
  /** Before 15 December 2026, the countdown was a time of day. Rows may hold it; nothing reads it. */
  countdown_to: z.string().nullable().optional(),
  caster_count: z.int().min(1).max(3).default(2),
  casters: z.array(overlayCameraSchema).max(3).default([]),
  guest: overlayCameraSchema.nullable().default(null),
  host_count: z.int().min(0).max(3).default(1),
  hosts: z.array(overlayCameraSchema).max(3).default([]),
  /** Whether the in-game bar shows the series' maps on its right. */
  show_maps: z.boolean().default(true),
  events: streamEventSettingsSchema,
});
export type BroadcastSettings = z.infer<typeof broadcastSettingsSchema>;

/**
 * A player the casters chose for an MVP scene instead of the MVP (maintainer, 17 December 2026).
 * `latest`: the last map with figures then; the choice ends once there is another.
 */
const mvpChoiceSchema = z.strictObject({
  /** The map whose figures are shown; null for the match's. */
  game: z.int().min(1).max(5).nullable(),
  player: z.string().max(64),
  latest: z.int().min(1).max(5),
});

/**
 * `broadcast.live_json`: the score shown on stream for the match on air, typed by staff as it
 * is played. Never a result: results count once reported and validated (design doc section 5).
 * One entry per game, in play order.
 */
/** An event of the stream, planned or dropped (`admitEvents` in @ligo/core). */
const streamEventItemSchema = z.strictObject({
  id: z.string().min(1).max(120),
  kind: z.enum(STREAM_EVENT_KINDS),
  level: z.int().min(1).max(10),
  /** When it shows: on Ligo's clock, or on its round's, which the stream's offset moves. */
  at: z.int(),
  clock: z.enum(['ligo', 'round']),
  priority: z.int(),
  round: z.string().max(80).nullable(),
  forced: z.boolean(),
  status: z.enum(['planned', 'dropped']),
  side: z.enum(SIDES).nullable(),
  player: z.string().max(64).nullable(),
  /** How a round was won. */
  how: z.string().max(40).nullable(),
  /** A league's own event, by its ID. */
  custom: z.string().max(12).nullable(),
  /** A caster's test: in the form they picked. */
  form: z.enum(STREAM_EVENT_FORMS).nullable(),
});
export type StreamEventItem = z.infer<typeof streamEventItemSchema>;

/** The stream's events for the match on air: its rounds' timing, the casters' sync and pause. */
const streamEventsLiveSchema = z.strictObject({
  rounds: z
    .array(
      z.strictObject({
        key: z.string().max(80),
        start_ms: z.int(),
        end_s: z.number(),
        arrived_at: z.int(),
      }),
    )
    .max(40)
    .default([]),
  /** Set by a caster's sync: what to add to a round's clock. Null: guessed from the rounds. */
  offset_ms: z.int().nullable().default(null),
  nudge_ms: z.int().min(-600_000).max(600_000).default(0),
  /** A sync waiting for its round's file. */
  sync_at: z.int().nullable().default(null),
  paused: z.boolean().default(false),
  /** When each of the league's own events was last shown, by its ID. */
  shown: z.record(z.string().max(12), z.int()).default({}),
  items: z.array(streamEventItemSchema).max(400).default([]),
});
export type StreamEventsLive = z.infer<typeof streamEventsLiveSchema>;

export const broadcastLiveSchema = z.strictObject({
  games: z
    .array(
      z.strictObject({
        winner: z.enum(SIDES).nullable().default(null),
        score_a: z.int().min(0).max(99).nullable().default(null),
        score_b: z.int().min(0).max(99).nullable().default(null),
      }),
    )
    .max(5)
    .default([]),
  /** The game being played, from 1. */
  current: z.int().min(1).max(5).default(1),
  /** Who the MVP scenes show; absent or null: the MVP. */
  mvp: z
    .strictObject({ map: mvpChoiceSchema.nullable(), match: mvpChoiceSchema.nullable() })
    .optional(),
  events: streamEventsLiveSchema.optional(),
});
export type BroadcastLive = z.infer<typeof broadcastLiveSchema>;

/**
 * `broadcast_rehearsal.data_json`: a caster's rehearsal (maintainer, 13 December 2026), a made-up
 * match of two of the league's teams shown on their rehearsal scenes only. Its veto is played
 * by the caster for both teams, A banning first; nothing of it is a match, a result or a veto.
 */
export const broadcastRehearsalSchema = z.strictObject({
  teams: z.strictObject({
    a: z.strictObject({ team_id: z.int(), name: z.string(), tag: z.string().nullable() }),
    b: z.strictObject({ team_id: z.int(), name: z.string(), tag: z.string().nullable() }),
  }),
  best_of: z.union([z.literal(1), z.literal(3), z.literal(5)]),
  /** The season's pool when the rehearsal started: the sequence is the competition's own. */
  pool: z.array(z.string()),
  steps: z.array(
    z.strictObject({
      team: z.enum(['A', 'B']).nullable(),
      action: z.enum(VETO_ACTIONS),
      map: z.string().nullable(),
      side: z.enum(START_SIDES).nullable(),
      choice: z.string().nullable(),
      game: z.int().nullable(),
      timedOut: z.boolean(),
    }),
  ),
  live: broadcastLiveSchema,
  settings: broadcastSettingsSchema,
});
export type BroadcastRehearsal = z.infer<typeof broadcastRehearsalSchema>;
