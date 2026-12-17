import { z } from 'zod';
import {
  CATEGORY_PLACEHOLDERS,
  CHANNEL_PLACEHOLDERS,
  CUP_CATEGORY_PLACEHOLDERS,
  CUP_CHANNEL_PLACEHOLDERS,
  DISCORD_NAME_MAX,
  DIVISION_PLACEHOLDERS,
  TEAM_PLACEHOLDERS,
  templateProblems,
} from './discord-names.ts';

// Rule settings a league may change, stored as JSON on the competition, season or stage
// (design doc sections 4 and 5). Every schema is strict and holds only the keys the design doc
// names: a phase that needs a new setting adds it here with its tests.

/**
 * Standings points per match outcome: `season.settings_json.points` counts; the competition's
 * `points_json` is what a new season copies (maintainer, 19 November 2026).
 */
export const pointsSchema = z.strictObject({
  outcomes: z.strictObject({
    win: z.int(),
    loss: z.int(),
    /**
     * Points for a match won or lost in overtime (M-48, maintainer, 23 November 2026): a map that
     * went past regulation, or a series that went the distance. Null or absent: `win` and `loss`.
     */
    overtime_win: z.int().nullable().optional(),
    overtime_loss: z.int().nullable().optional(),
  }),
  forfeit: z.strictObject({
    winner: z.int(),
    loser: z.int(),
    /** Whether a forfeit shows in the played, won and lost columns of both teams. */
    counts_as_played: z.boolean().default(true),
  }),
});
export type PointsSettings = z.infer<typeof pointsSchema>;

export const TIEBREAK_CRITERIA = [
  'points',
  'diff',
  'h2h_points',
  'h2h_diff',
  'score_for',
  'wins',
  'staff_decision',
] as const;
export type TiebreakCriterion = (typeof TIEBREAK_CRITERIA)[number];

export const UNRESOLVED_TIE_MODES = ['shared', 'tiebreak_match', 'staff_decision'] as const;
export type UnresolvedTieMode = (typeof UNRESOLVED_TIE_MODES)[number];

const hasNoDuplicates = (values: readonly (string | number)[]) =>
  new Set(values).size === values.length;

/**
 * Ranking criteria in order, then what to do when they all tie: `season.settings_json.tiebreak`
 * counts; the competition's `tiebreak_json` is what a new season copies.
 */
export const tiebreakSchema = z.strictObject({
  criteria: z
    .array(z.enum(TIEBREAK_CRITERIA))
    .min(1)
    .refine(hasNoDuplicates, { error: 'A criterion can appear only once.' }),
  unresolved_tie: z.enum(UNRESOLVED_TIE_MODES),
});
export type TiebreakSettings = z.infer<typeof tiebreakSchema>;

export const RESULT_VALIDATION_MODES = ['staff', 'opponent'] as const;
/**
 * When the team holding a place in a division may be changed during a season (maintainer,
 * 2 December 2026): `never` (only between seasons, at registration), `after_regular_season`
 * (once the season has moved on to its cup), or `any_time` while it runs.
 */
export const SLOT_TEAM_CHANGES = ['never', 'after_regular_season', 'any_time'] as const;
export type SlotTeamChange = (typeof SLOT_TEAM_CHANGES)[number];
export type ResultValidationMode = (typeof RESULT_VALIDATION_MODES)[number];

/**
 * How one game (a map) is won, in rounds. Overtime starts when both teams are one round short of
 * `win_at`; see `isPossibleGameScore` for the scores this allows.
 */
export const gameScoreSchema = z.strictObject({
  /** Rounds that win the game in regulation: 7 in R6, 13 in Valorant and CS2. */
  win_at: z.int().min(2),
  /** Rounds in one overtime period: 3 in R6, 2 in Valorant (win by two), 6 in CS2. */
  overtime_rounds: z.int().min(1),
});
export type GameScoreSettings = z.infer<typeof gameScoreSchema>;

/** The key of the reason every dispute form offers last, with details required. */
export const OTHER_DISPUTE_REASON = 'other';

/** A reason a team can give when it disputes a reported result. */
export const disputeReasonSchema = z.strictObject({
  /** Stored with the dispute, so a label can be reworded without losing the history. */
  key: z
    .string()
    .regex(/^[a-z][a-z0-9_]{0,31}$/)
    .refine((key) => key !== OTHER_DISPUTE_REASON, { error: '"other" is always offered.' }),
  // Discord shows at most 100 characters per entry of a list.
  label: z.strictObject({
    fr: z.string().min(1).max(100),
    en: z.string().min(1).max(100).optional(),
  }),
});
export type DisputeReason = z.infer<typeof disputeReasonSchema>;

/** The reasons offered until a league sets its own; agreed with the maintainer, 13 Nov 2026. */
export const DEFAULT_DISPUTE_REASONS: readonly DisputeReason[] = [
  { key: 'wrong_score', label: { fr: 'Score incorrect', en: 'Wrong score' } },
  {
    key: 'screenshot',
    label: { fr: 'Capture manquante ou illisible', en: 'Screenshot missing or unreadable' },
  },
  {
    key: 'ineligible_player',
    label: { fr: 'Joueur non inscrit ou non éligible', en: 'Unregistered or ineligible player' },
  },
  { key: 'not_played', label: { fr: 'Match non joué', en: 'Match not played' } },
  {
    key: 'technical',
    label: { fr: 'Problème technique ou re-host', en: 'Technical problem or re-host' },
  },
];

/**
 * The reasons an opponent may give to refuse a late team's catch-up match, before "other"
 * (M-68, maintainer, 12 December 2026: a very serious reason from a near-closed list staff set).
 */
export const DEFAULT_CANCEL_REASONS: readonly DisputeReason[] = [
  {
    key: 'roster_unavailable',
    label: {
      fr: 'Moins de cinq joueurs éligibles disponibles à toutes les dates restantes',
      en: 'Fewer than five eligible players available on every date left',
    },
  },
  {
    key: 'force_majeure',
    label: {
      fr: 'Force majeure : maladie, deuil, événement personnel grave',
      en: 'Force majeure: illness, bereavement, a serious personal event',
    },
  },
  {
    key: 'technical',
    label: {
      fr: 'Panne durable du jeu ou de ses serveurs',
      en: 'A lasting outage of the game or its servers',
    },
  },
];

/** A competition's late entry rules (M-68): what an opponent may refuse a catch-up match for. */
export const lateEntryRulesSchema = z.strictObject({
  cancel_reasons: z
    .array(disputeReasonSchema)
    .max(24)
    .refine((reasons) => hasNoDuplicates(reasons.map((reason) => reason.key)), {
      error: 'A reason key can appear only once.',
    })
    .default(() => DEFAULT_CANCEL_REASONS.map((reason) => ({ ...reason }))),
});

/** One step of a veto sequence: which team (A bans first, section 5) bans or picks a map. */
export const VETO_SEQUENCE_STEPS = ['A_ban', 'B_ban', 'A_pick', 'B_pick'] as const;
export type VetoSequenceStep = (typeof VETO_SEQUENCE_STEPS)[number];

/**
 * Who picks the decider's sides: the team with side selection, as in a BO1 (`team_a`, the name
 * kept from when that was always team A); the team that bans second (`team_b`), as in a VCT BO5;
 * the winner of a new coin toss once the decider is known, as BLAST does in a BO3 or BO5 (O-11);
 * or the team with the better round difference on the earlier maps, decided after they are played.
 */
export const DECIDER_SIDE_RULES = ['team_a', 'team_b', 'coin', 'round_difference'] as const;

export const vetoFormatSchema = z.strictObject({
  /** Bans and picks in order; the map left after the last one is the decider. */
  sequence: z.array(z.enum(VETO_SEQUENCE_STEPS)),
  decider_side: z.enum(DECIDER_SIDE_RULES),
  /**
   * Whether a map's picker also picks its overtime side (R6). Off where overtime swaps sides on
   * its own (Valorant). Absent in rules saved before 12 December 2026: on.
   */
  overtime_side: z.boolean().default(true),
});
export type VetoFormat = z.infer<typeof vetoFormatSchema>;

const alternateBans = (count: number): VetoSequenceStep[] =>
  Array.from({ length: count }, (_step, index) => (index % 2 === 0 ? 'A_ban' : 'B_ban'));

/**
 * The sequences of the BLAST R6 global rulebook 2025, section 5.1.3.2, for a 9-map pool (O-11),
 * and the Six Invitational's 4 minutes per step.
 */
export const DEFAULT_VETO = {
  formats: {
    bo1: { sequence: alternateBans(8), decider_side: 'team_a', overtime_side: true },
    bo3: {
      sequence: [...alternateBans(4), 'A_pick', 'B_pick', ...alternateBans(2)],
      decider_side: 'coin',
      overtime_side: true,
    },
    bo5: {
      sequence: [...alternateBans(2), 'A_pick', 'B_pick', ...alternateBans(2), 'A_pick', 'B_pick'],
      decider_side: 'coin',
      overtime_side: true,
    },
  } as Record<string, VetoFormat>,
  step_seconds: 240,
  timer_minutes_before: 60,
  players_can_act: true,
};

export const vetoSchema = z.strictObject({
  /** By format, `bo1` to `bo9`. A best-of-N sequence picks N − 1 maps; the decider is the last. */
  formats: z
    .record(z.string().regex(/^bo[1-9]$/), vetoFormatSchema)
    .refine(
      (formats) =>
        Object.entries(formats).every(
          ([key, format]) =>
            format.sequence.filter((step) => step.endsWith('_pick')).length ===
            Number(key.slice(2)) - 1,
        ),
      { error: 'A best-of-N sequence picks N − 1 maps.' },
    )
    .default(() =>
      Object.fromEntries(
        Object.entries(DEFAULT_VETO.formats).map(([key, format]) => [
          key,
          { ...format, sequence: [...format.sequence] },
        ]),
      ),
    ),
  /** Time for each step; a step not taken in time is chosen at random. */
  step_seconds: z.int().min(30).max(3600).default(DEFAULT_VETO.step_seconds),
  /**
   * Minutes before the match from which steps are timed (M-59); before then, and while the match
   * has no time, the teams take their steps when they like. Null: every step, from the start.
   */
  timer_minutes_before: z
    .int()
    .min(1)
    .max(7 * 24 * 60)
    .nullable()
    .default(DEFAULT_VETO.timer_minutes_before),
  /**
   * Whether every player of a team's season lineup may start its veto and take its choices, not
   * only its officials and captain (M-71). Read at each click, not frozen with the veto.
   */
  players_can_act: z.boolean().default(DEFAULT_VETO.players_can_act),
});
export type VetoSettings = z.infer<typeof vetoSchema>;

/**
 * Moves between divisions at the end of the regular season, the maintainer's rule
 * (13 November 2026): the last `relegated` teams of a division that has a lower one go down, and
 * that lower division's first `relegated` go up; the `relegation_barrage` teams just above the
 * relegated ones play a barrage against the lower division's teams from `barrage_opponent_place`.
 * When a season skips its barrages (O-43, maintainer, 12 December 2026), `barrage_skipped` gives
 * the place: the upper team keeps it (LFR), the lower team takes it, or staff place both.
 */
export const BARRAGE_SKIPPED_RULES = ['upper_stays', 'lower_goes_up', 'staff'] as const;
export type BarrageSkippedRule = (typeof BARRAGE_SKIPPED_RULES)[number];
/** Whether a season plays its barrages (`season.settings_json.barrages`). */
export const SEASON_BARRAGES = ['played', 'skipped'] as const;
export type SeasonBarrages = (typeof SEASON_BARRAGES)[number];

export const promotionSchema = z
  .strictObject({
    relegated: z.int().min(0).default(2),
    relegation_barrage: z.int().min(0).default(1),
    barrage_opponent_place: z.int().min(1).default(3),
    barrage_skipped: z.enum(BARRAGE_SKIPPED_RULES).default('upper_stays'),
  })
  .refine((rules) => rules.barrage_opponent_place > rules.relegated, {
    error: 'A barrage opponent comes after the teams that go up.',
  });
export type PromotionSettings = z.infer<typeof promotionSchema>;

/**
 * How many people a team may have in each role besides its one owner (maintainer,
 * 13 November 2026): 3 managers, as the rulebook's 3 staff, and 1 coach, as R6 lobbies have one
 * coach slot per team.
 */
export const teamRolesSchema = z.strictObject({
  managers_max: z.int().min(0).default(3),
  coaches_max: z.int().min(0).default(1),
});
export type TeamRolesSettings = z.infer<typeof teamRolesSchema>;

/**
 * A team's name, tag, logo and colours: its officials change them at once, in a competition too
 * (maintainer, 3 December 2026). `rename_cooldown_days`: how long after a change of name or tag
 * the next one may come; 0 for no limit. A roster in several competitions waits for the longest.
 */
export const teamIdentitySchema = z.strictObject({
  rename_cooldown_days: z.int().min(0).default(0),
});
export type TeamIdentitySettings = z.infer<typeof teamIdentitySchema>;

/** What a team can ask of the league (design doc section 5, "Team requests"). */
export const TEAM_REQUEST_KINDS = ['team_owner', 'team_member_add', 'team_member_remove'] as const;
export type TeamRequestKind = (typeof TEAM_REQUEST_KINDS)[number];
/**
 * Every kind of request: a team's, a roster's registration, filed before the team exists, and a
 * mercato move (O-35).
 */
export const REQUEST_KINDS = [...TEAM_REQUEST_KINDS, 'registration', 'roster_move'] as const;
export type RequestKind = (typeof REQUEST_KINDS)[number];

/**
 * Registering a roster (design doc section 7, "Registration"): how many starters it names, how
 * many substitutes it may add, whether each player must accept public stats (O-20), and how long
 * a player's invitation link lasts.
 */
export const registrationSchema = z.strictObject({
  starters: z.int().min(1).max(20).default(5),
  subs_max: z.int().min(0).max(20).default(2),
  stats_consent_required: z.boolean().default(false),
  invite_days: z.int().min(1).max(60).default(7),
  /** Players are at least this old on the season's first day; null: no minimum (O-31, O-33). */
  min_age: z.int().min(1).max(99).nullable().default(null),
  /** Lineups lock this many days before the season starts, then change in mercato windows. */
  lineup_lock_days: z.int().min(0).max(60).default(0),
  /** A division holds at most this many teams (O-16): staff approve no roster beyond it. */
  division_max: z.int().min(2).max(64).default(12),
  /**
   * Registration closes this many days before the season's first day (LFR: 7, maintainer,
   * 13 December 2026); null: open until staff start the season.
   */
  close_days: z.int().min(0).max(60).nullable().default(null),
});
export type RegistrationSettings = z.infer<typeof registrationSchema>;

/** `open`: moves at any time during the season; `windows`: only while staff open a window. */
/**
 * `open`: moves at any time; `windows`: in the windows staff open; `none` (maintainer,
 * 4 December 2026): no mercato, a roster's own list is its lineup, which players enter by its
 * invitation link and leave with the list.
 */
export const MERCATO_MODES = ['open', 'windows', 'none'] as const;
export type MercatoMode = (typeof MERCATO_MODES)[number];
/** A move between two rosters of one club (M-22): an ordinary move, a free one, or none. */
export const INTRA_CLUB_MOVES = ['counted', 'free', 'closed'] as const;
export type IntraClubMoves = (typeof INTRA_CLUB_MOVES)[number];

/**
 * The mercato (design doc section 7; O-35 and M-22, maintainer, 16 and 19 November 2026). The
 * defaults are as lenient as possible, so a small league needs no setup: always open, no limit,
 * no block. A window takes `max_moves_per_team` and `lock_hours` as its own when staff open it;
 * when the mercato is always open, they apply to the whole season.
 */
export const mercatoSchema = z.strictObject({
  mode: z.enum(MERCATO_MODES).default('open'),
  /** Counted moves a team may make; null: no limit. */
  max_moves_per_team: z.int().min(1).max(50).nullable().default(null),
  /** How long an incoming player waits after approval before playing (O-35). */
  lock_hours: z.int().min(0).max(720).default(0),
  intra_club_moves: z.enum(INTRA_CLUB_MOVES).default('counted'),
});
export type MercatoSettings = z.infer<typeof mercatoSchema>;

/**
 * The manual stat grid (design doc section 7; M-39, maintainer, 19 November 2026): how many days
 * after a result is validated teams may still enter or change its stats (null: no deadline;
 * staff can always correct), and how far one side's kills and the other side's deaths may differ
 * before the teams and staff are warned.
 */
export const statsSettingsSchema = z.strictObject({
  entry_days: z.int().min(1).max(365).nullable().default(null),
  kills_deaths_tolerance: z.int().min(0).max(50).default(3),
});
export type StatsSettings = z.infer<typeof statsSettingsSchema>;

/**
 * Replays (design doc sections 4 and 8; phase 5). `required` (M-49): each team uploads its own
 * recording of every game within `deadline_hours`, before the result can be validated.
 * `rehosts_per_team` (O-14, maintainer 24 November 2026): re-hosts each team may call in each
 * game; beyond that, in all or for one team as the teams declared, the game's replays wait for
 * staff approval on the website. `min_known_players`: a lobby side is a team when that many of
 * its players are in the team's lineup. `trade_window_s`: W of section 9.
 *
 * Two settings for players Ligo does not know (M-64, maintainer, 10 December 2026). `accept`:
 * which rounds are taken: `any`; `match`, those with a team of the match recognised, or recorded
 * around it on one of its maps; `known`, with a team recognised only. `linked_by`: who says which
 * player each Ubisoft account is: `teams` for their own players, and staff; or `staff` alone.
 */
export const REPLAYS_ACCEPT = ['any', 'match', 'known'] as const;
export const ACCOUNTS_LINKED_BY = ['teams', 'staff'] as const;
export const replaysSettingsSchema = z.strictObject({
  required: z.boolean().default(false),
  deadline_hours: z.int().min(1).max(720).default(24),
  rehosts_per_team: z.int().min(0).max(10).default(1),
  accept: z.enum(REPLAYS_ACCEPT).default('any'),
  linked_by: z.enum(ACCOUNTS_LINKED_BY).default('teams'),
  min_known_players: z.int().min(1).max(10).default(3),
  trade_window_s: z.int().min(1).max(60).default(10),
  /**
   * Seasons a match's raw replay files are kept after its own season (design doc section 8,
   * retention): deleted once that many later seasons of the competition are closed. Parsed
   * readings and stats stay forever.
   */
  raw_retention_seasons: z.int().min(0).max(10).default(1),
});
export type ReplaysSettings = z.infer<typeof replaysSettingsSchema>;

/** Points for one of a figure: hundredths at most, so scores add up. */
const mvpWeight = (value: number) =>
  z
    .number()
    .min(-10)
    .max(10)
    .refine((weight) => Number.isInteger(Math.round(weight * 1e6) / 1e4), {
      error: 'A weight has two decimals at most.',
    })
    .default(value);
/**
 * What each figure of a player is worth in the MVP score (maintainer, 17 December 2026), by the
 * title's metric.
 */
export const mvpSettingsSchema = z.strictObject({
  kills: mvpWeight(1),
  clutch_wins: mvpWeight(1),
  opening_kills: mvpWeight(0.5),
  rounds_kost: mvpWeight(0.5),
  assists: mvpWeight(0.25),
  trade_kills: mvpWeight(0.25),
  deaths: mvpWeight(-0.5),
  opening_deaths: mvpWeight(-0.25),
});
export type MvpSettings = z.infer<typeof mvpSettingsSchema>;

/**
 * Who owes a MOSS file (M-47, maintainer 24 November 2026): `lineup`, the players each team
 * announced for the match, its roster's starters until it announces any (the default); `replays`,
 * the players the match's replays show, for a league that requires replays.
 */
export const MOSS_PLAYERS_FROM = ['lineup', 'replays'] as const;
/** `season.settings_json.moss_files`: a file per player who played, or numbered slots. */
export const MOSS_FILES = ['players', 'slots'] as const;
export type MossFiles = (typeof MOSS_FILES)[number];
export type MossPlayersFrom = (typeof MOSS_PLAYERS_FROM)[number];

/**
 * MOSS files on the website (M-47; phase 5): one zip per player who played, before validation
 * when `required`. They are deleted when the season closes, or `retention_days` after their
 * upload when set; files staff hold during an investigation stay.
 */
export const mossSettingsSchema = z.strictObject({
  required: z.boolean().default(false),
  players_from: z.enum(MOSS_PLAYERS_FROM).default('lineup'),
  retention_days: z.int().min(1).max(3650).nullable().default(null),
  // The bot's reminder of missing files in the match's channel (M-66, maintainer, 12 December
  // 2026): `remind_after_hours` after the report, then every `remind_every_hours`, at most
  // `reminders_max` times (0: none). Staff hear of files still missing one interval after the last.
  remind_after_hours: z.int().min(0).max(168).default(0),
  remind_every_hours: z.int().min(1).max(168).default(12),
  reminders_max: z.int().min(0).max(20).default(3),
  /** Where a side's replays are missing, or in slot mode, its captain and officials are named. */
  remind_missing_replays: z.boolean().default(true),
  /** Results reported before report times were kept: reminded from now on when true. */
  remind_older_results: z.boolean().default(false),
});
export type MossSettings = z.infer<typeof mossSettingsSchema>;

/** `auto`: applied at once and recorded; `staff`: waits for league staff to approve or refuse. */
export const APPROVAL_MODES = ['auto', 'staff'] as const;
export type ApprovalMode = (typeof APPROVAL_MODES)[number];

/**
 * Who answers each kind of request, and how fast. The defaults are the maintainer's
 * (13 November 2026): staff approve additions and handovers within 24 hours; the owner removes
 * people without asking, since the league restricts only what its rules restrict.
 */
export const requestsSchema = z
  .strictObject({
    approval: z
      .strictObject({
        team_owner: z.enum(APPROVAL_MODES).default('staff'),
        team_member_add: z.enum(APPROVAL_MODES).default('staff'),
        team_member_remove: z.enum(APPROVAL_MODES).default('auto'),
        roster_move: z.enum(APPROVAL_MODES).default('staff'),
      })
      .default({
        team_owner: 'staff',
        team_member_add: 'staff',
        team_member_remove: 'auto',
        roster_move: 'staff',
      }),
    answer_within_hours: z.int().min(1).max(720).default(24),
    /** Staff are reminded this long before the deadline; null: no reminder. */
    remind_before_hours: z.int().min(0).nullable().default(6),
  })
  .refine(
    (rules) =>
      rules.remind_before_hours === null || rules.remind_before_hours < rules.answer_within_hours,
    { error: 'The reminder comes after the request is filed.' },
  );
export type RequestsSettings = z.infer<typeof requestsSchema>;

/** A name template for something Ligo creates in Discord, using only `allowed` placeholders. */
const nameTemplate = (allowed: readonly string[], fallback: string) =>
  z
    .string()
    .max(DISCORD_NAME_MAX)
    .refine((template) => template.trim() !== '', { error: 'A name cannot be empty.' })
    .refine((template) => templateProblems(template, allowed).length === 0, {
      error: `Only ${allowed.map((name) => `{${name}}`).join(', ')} can be used here.`,
    })
    .default(fallback);

/** A role's colour as `#rrggbb`; null leaves Discord's default. */
const roleColor = z.string().regex(/^#[0-9a-f]{6}$/u, { error: 'A colour is written #rrggbb.' });

/** One league role (M-69): whether Ligo makes it, its name, and its colour. */
const leagueRole = (name: string, color: string) =>
  z
    .strictObject({
      on: z.boolean().default(true),
      name: nameTemplate([], name),
      color: roleColor.nullable().default(color),
    })
    .default(() => ({ on: true, name, color }));

const casterRole = z
  .strictObject({
    on: z.boolean().default(false),
    name: z
      .string()
      .max(DISCORD_NAME_MAX)
      .default('')
      .refine((template) => template.trim() === '' || templateProblems(template, []).length === 0, {
        error: 'Only a plain role name can be used here.',
      }),
    color: roleColor.nullable().default(null),
  })
  .refine((role) => !role.on || role.name.trim() !== '', {
    error: 'Name the caster role before enabling it.',
    path: ['name'],
  })
  .default(() => ({ on: false, name: '', color: null }));

/**
 * The league roles besides the team roles (M-69, maintainer, 12 December 2026), so staff can
 * mention each group. The defaults follow LFR's own server: its "Équipes Ligue 1" (blue),
 * "Équipe Ligue 2" (grey) and "Staff Equipe" (white); the cup's, captains' and owners' colours
 * were chosen with the maintainer. A division's colour is taken by its level, the first for
 * level 1; past the list, Discord's default. `{division}` is the division's name.
 */
const leagueRolesSchema = z.strictObject({
  division: z
    .strictObject({
      on: z.boolean().default(true),
      name: nameTemplate(DIVISION_PLACEHOLDERS, 'Équipes {division}'),
      colors: z
        .array(roleColor)
        .max(20)
        .default(() => ['#3498db', '#607d8b']),
    })
    .default(() => ({
      on: true,
      name: 'Équipes {division}',
      colors: ['#3498db', '#607d8b'],
    })),
  cup: leagueRole('Équipes Coupe', '#f1c40f'),
  captain: leagueRole('Capitaines', '#1abc9c'),
  owner: leagueRole('Propriétaires', '#9b59b6'),
  team_staff: leagueRole('Staff Équipe', '#ffffff'),
  caster: casterRole,
});
export type LeagueRolesSettings = z.infer<typeof leagueRolesSchema>;

/**
 * What Ligo manages in the league's Discord server (design doc section 6; M-44, M-46). Off by
 * default: a league turns it on once its server is ready. `manage` covers the team roles and
 * the match channels. `{division}` is the division's category prefix. MOSS files are uploaded on
 * the website, never in Discord (maintainer, 20 November 2026; M-47).
 */
export const discordSettingsSchema = z.strictObject({
  manage: z.boolean().default(false),
  team_role_template: nameTemplate(TEAM_PLACEHOLDERS, '{name}'),
  team_roles_mentionable: z.boolean().default(true),
  /**
   * Off, Ligo gives the team roles and never takes one away: for a league whose players are not
   * all in Ligo yet (LFR's Season 3, maintainer, 2 December 2026).
   */
  team_roles_remove_members: z.boolean().default(true),
  /** A match channel opens this many days before its week starts. */
  open_days_before_week: z.int().min(0).max(14).default(2),
  /** …and is archived this many hours after its result counts, never by the calendar. */
  archive_hours_after_result: z.int().min(0).max(720).default(48),
  channel_template: nameTemplate(CHANNEL_PLACEHOLDERS, 'w{week}-{tagA}-{tagB}'),
  category_template: nameTemplate(CATEGORY_PLACEHOLDERS, '{division} · Semaine {week}'),
  archive_category_template: nameTemplate(DIVISION_PLACEHOLDERS, 'Archives · {division}'),
  // A cup's matches (maintainer, 2 December 2026): a channel as soon as both teams are known, in
  // its round's category; archived like a league match's.
  cup_channel_template: nameTemplate(CUP_CHANNEL_PLACEHOLDERS, '{round}-{tagA}-{tagB}'),
  cup_category_template: nameTemplate(CUP_CATEGORY_PLACEHOLDERS, 'Coupe · {round}'),
  cup_archive_category_template: nameTemplate([], 'Archives · Coupe'),
  // A channel per team (M-69, maintainer, 12 December 2026), cup-only teams included, in its
  // division's category, the cup's, or the archive once the team has left.
  team_channels: z.boolean().default(true),
  team_channel_template: nameTemplate(TEAM_PLACEHOLDERS, '{tag}'),
  team_category_template: nameTemplate(DIVISION_PLACEHOLDERS, 'Équipes · {division}'),
  team_cup_category_template: nameTemplate([], 'Équipes · Coupe'),
  team_archive_category_template: nameTemplate([], 'Archives · Équipes'),
  league_roles_mentionable: z.boolean().default(true),
  league_roles: leagueRolesSchema.default(() => leagueRolesSchema.parse({})),
});
export type DiscordSettings = z.infer<typeof discordSettingsSchema>;

/** `competition.ruleset_json`. */
export const rulesetSchema = z.strictObject({
  result_validation: z.enum(RESULT_VALIDATION_MODES),
  /** Null when any score with a winner is acceptable, as with Rocket League goals. */
  game_score: gameScoreSchema.nullable().default(null),
  team_roles: teamRolesSchema.default(() => teamRolesSchema.parse({})),
  team_identity: teamIdentitySchema.default(() => teamIdentitySchema.parse({})),
  requests: requestsSchema.default(() => requestsSchema.parse({})),
  /** Offered when a team disputes a result, before "other"; Discord lists 25 entries at most. */
  dispute_reasons: z
    .array(disputeReasonSchema)
    .max(24)
    .refine((reasons) => hasNoDuplicates(reasons.map((reason) => reason.key)), {
      error: 'A dispute reason key can appear only once.',
    })
    .default(() => DEFAULT_DISPUTE_REASONS.map((reason) => ({ ...reason }))),
  late_entry: lateEntryRulesSchema.default(() => lateEntryRulesSchema.parse({})),
  veto: vetoSchema.default(() => vetoSchema.parse({})),
  promotion: promotionSchema.default(() => promotionSchema.parse({})),
  registration: registrationSchema.default(() => registrationSchema.parse({})),
  mercato: mercatoSchema.default(() => mercatoSchema.parse({})),
  stats: statsSettingsSchema.default(() => statsSettingsSchema.parse({})),
  replays: replaysSettingsSchema.default(() => replaysSettingsSchema.parse({})),
  mvp: mvpSettingsSchema.default(() => mvpSettingsSchema.parse({})),
  moss: mossSettingsSchema.default(() => mossSettingsSchema.parse({})),
  discord: discordSettingsSchema.default(() => discordSettingsSchema.parse({})),
  slot_team_change: z.enum(SLOT_TEAM_CHANGES).default('never'),
});
export type RulesetSettings = z.infer<typeof rulesetSchema>;

/**
 * Whether the team in a place may be changed now, by the league's setting and the season's
 * status: never once the season is closed, and always during registration, where a new team
 * simply registers.
 */
export function canChangeSlotTeam(
  setting: SlotTeamChange,
  seasonStatus: 'registration' | 'active' | 'cup' | 'closed',
): boolean {
  if (seasonStatus === 'closed') return false;
  if (seasonStatus === 'registration') return true;
  if (setting === 'any_time') return true;
  return setting === 'after_regular_season' && seasonStatus === 'cup';
}

/** `competition.scheduling_json`. */
const isTimeZone = (zone: string) => {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: zone });
    return true;
  } catch {
    return false;
  }
};

export const schedulingSchema = z.strictObject({
  rounds_per_week: z.int().min(1),
  /** 1: each pair meets once; 2: home and away, the second leg with the sides swapped. */
  legs: z.union([z.literal(1), z.literal(2)]).default(1),
  /** Where weeks start at midnight and match times are typed; an IANA zone. */
  time_zone: z.string().refine(isTimeZone, { error: 'Unknown time zone.' }).default('Europe/Paris'),
  /** Weeks added when the teams agree no time during their week; LFR's rulebook gives one. */
  extension_weeks: z.int().min(1).max(4).default(1),
  /**
   * The time the match is set to when the extension starts without an agreed time, on the last
   * such weekday of the extension (1 = Monday, 7 = Sunday). Null: no automatic time.
   */
  auto_slot: z
    .strictObject({
      weekday: z.int().min(1).max(7),
      time: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/),
    })
    .nullable()
    .default({ weekday: 7, time: '21:00' }),
});
export type SchedulingSettings = z.infer<typeof schedulingSchema>;

/**
 * The forfeit counts that call for a warning and for exclusion; null switches one off. The
 * rulebook warns at the 2nd forfeit and excludes at the 3rd.
 */
export const forfeitThresholdsSchema = z.strictObject({
  warning_at: z.int().min(1).nullable(),
  exclusion_at: z.int().min(1).nullable(),
});
export type ForfeitThresholds = z.infer<typeof forfeitThresholdsSchema>;

/** Rounds for and rounds against one side of a forfeit: feeds F, C and D. */
const forfeitRoundsSchema = z.tuple([z.int().min(0), z.int().min(0)]);

/**
 * The rounds each side of a forfeit gets. The two sides need not mirror each other: LFR Season 4
 * gives the team that receives the forfeit 7-3 (+4, Season 3's average difference of a played
 * match) and the team that forfeits 0-7 (-7), so forfeiting is never better than losing (O-36,
 * maintainer, 19 November 2026). When both teams forfeit, each gets `loser`.
 */
export const forfeitScoreSchema = z.strictObject({
  winner: forfeitRoundsSchema,
  loser: forfeitRoundsSchema,
});
export type ForfeitScore = z.infer<typeof forfeitScoreSchema>;

/** A forfeit scored like a played match: the loser gets the winner's rounds the other way round. */
export function mirroredForfeitScore(winnerRounds: number, loserRounds: number): ForfeitScore {
  return { winner: [winnerRounds, loserRounds], loser: [loserRounds, winnerRounds] };
}

/**
 * A team that joins a division after its schedule is published (M-68, maintainer, 12 December
 * 2026): it catches up with at most `max_per_week` matches a week (LFR 2; LFV 3 in its Season 2,
 * then 2), each opponent playing at most `opponent_extra_per_week` match more than its week
 * holds; staff may add up to `max_added_weeks` weeks to the season for it. It may start at the
 * latest in `latest_start_week`; null: mid-season, half the weeks rounded up, or the first week
 * after the break between two legs.
 */
export const lateEntrySchema = z.strictObject({
  max_per_week: z.int().min(1).max(7).default(2),
  opponent_extra_per_week: z.int().min(0).max(3).default(1),
  max_added_weeks: z.int().min(0).max(8).default(1),
  latest_start_week: z.int().min(1).nullable().default(null),
});
export type LateEntrySettings = z.infer<typeof lateEntrySchema>;

/** `season.settings_json`. */
export const seasonSettingsSchema = z.strictObject({
  /**
   * The season's own points and tie-breakers, copied from the competition when the season is
   * created, so changing the competition's leaves the seasons already played as they were
   * (maintainer, 19 November 2026; M-40).
   */
  points: pointsSchema,
  tiebreak: tiebreakSchema,
  /**
   * The rounds of a forfeit recorded by staff (a team that did not show up), side by side.
   * LFR: 7-3 / 0-7 (+4 / -7) from Season 4, previewed on Season 3 (O-36); 7-0 before.
   */
  forfeit_score: forfeitScoreSchema,
  /** The same for a forfeit the 50% rule creates for an excluded team; null: `forfeit_score`. */
  exclusion_forfeit_score: forfeitScoreSchema.nullable().default(null),
  map_pool: z
    .array(z.string().min(1))
    .refine(hasNoDuplicates, { error: 'A map can appear only once.' }),
  forfeits: forfeitThresholdsSchema.default({ warning_at: 2, exclusion_at: 3 }),
  /**
   * Who owes the MOSS files where the league requires them (`moss.required`): `players`, one
   * per player who played, as `moss.players_from` says; `slots`, as many files per side as a
   * team has players, tied to no one, all different (maintainer, 2 December 2026: Season 3's cup,
   * whose players are mostly not on Ligo).
   */
  moss_files: z.enum(MOSS_FILES).default('players'),
  late_entry: lateEntrySchema.default(() => lateEntrySchema.parse({})),
  /**
   * `skipped`: the season plays no barrage, and `promotion.barrage_skipped` says who takes the
   * place (O-43, maintainer, 12 December 2026: Season 3's cup ran into the barrage's dates). Set
   * by staff with a reason, which the audit log keeps.
   */
  barrages: z.enum(SEASON_BARRAGES).default('played'),
});
export type SeasonSettings = z.infer<typeof seasonSettingsSchema>;

/**
 * One round of a cup: its format and its days, in the league's time zone (Coupe de France,
 * maintainer, 1 December 2026). The teams have `agree_days` from the round's start to agree a
 * time; after that, staff set it. A round with a `fixed_time` (the grand final, Sunday 20:00) is
 * played on its one day at that time, with nothing to agree.
 */
export const cupRoundSchema = z
  .strictObject({
    best_of: z.union([z.literal(1), z.literal(3), z.literal(5)]),
    starts_on: z.iso.date(),
    ends_on: z.iso.date(),
    agree_days: z.int().min(1).max(14).default(3),
    fixed_time: z.iso.time({ precision: -1 }).nullable().default(null),
  })
  .refine((round) => round.ends_on >= round.starts_on, {
    error: 'A round ends on or after its first day.',
  })
  .refine((round) => round.fixed_time === null || round.ends_on === round.starts_on, {
    error: 'A round with a set time is played on one day.',
  });
export type CupRound = z.infer<typeof cupRoundSchema>;

/**
 * `stage.config_json`. A round robin's stored shuffle seed, and the days of the weeks staff mark
 * on its draft: weeks without matches, and weeks that hold one round more (M-45). A cup's rounds,
 * from the first.
 */
export const stageConfigSchema = z.strictObject({
  rounds: z.array(cupRoundSchema).optional(),
  /**
   * A cup whose seeds were drawn at random: each seed's place in the ranking, seed 1 first. The
   * draw decides the pairings; sides and host still follow the ranking (maintainer, 1 December
   * 2026). Absent: the seeds are the ranking.
   */
  ranks: z.array(z.int().min(1)).optional(),
  seed: z.int().optional(),
  weeks_off: z.array(z.iso.date()).default([]),
  extra_round_weeks: z.array(z.iso.date()).default([]),
  /** Every match of the stage: BO1 in LFR's leagues, BO3 in a National league. */
  best_of: z.union([z.literal(1), z.literal(3), z.literal(5)]).default(1),
  /** Weeks staff added after the last one for late teams (M-68), up to `late_entry.max_added_weeks`. */
  added_weeks: z.int().min(0).max(20).default(0),
  /** Play weeks whose match channels staff opened before the usual day (`/week publish`). */
  opened_weeks: z
    .array(z.int().min(1).max(200))
    .refine(hasNoDuplicates, { error: 'A week can be opened only once.' })
    .default([]),
});
export type StageConfig = z.infer<typeof stageConfigSchema>;
