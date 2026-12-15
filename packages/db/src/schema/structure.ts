import {
  OBJECT_KINDS,
  pointsSchema,
  rulesetSchema,
  schedulingSchema,
  seasonSettingsSchema,
  stageConfigSchema,
  tiebreakSchema,
} from '@ligo/core';
import { TITLES } from '@ligo/titles';
import { sql } from 'drizzle-orm';
import {
  check,
  index,
  integer,
  primaryKey,
  sqliteTable,
  text,
  unique,
  uniqueIndex,
} from 'drizzle-orm/sqlite-core';
import { isIsoDate, jsonText, oneOf } from '../columns.ts';
import { matchChannelRoleIdsSchema, themeSchema } from '../json.ts';
import {
  CUP_RESULTS,
  DIVISION_KINDS,
  PARTICIPANT_MODES,
  RESERVED_PLACE_OUTCOMES,
  RESERVED_PLACE_STATUSES,
  ROLE_INVITE_DM_STATUSES,
  ROLE_INVITE_ROLES,
  ROLE_INVITE_STATUSES,
  ROSTER_ROLES,
  SEASON_STATUSES,
  SLOT_STATUSES,
  STAGE_KINDS,
  STAGE_STATUSES,
} from './enums.ts';
import { org, player, team } from './people.ts';

// Competition structure: org → competition → season → division → stage.

export const competition = sqliteTable(
  'competition',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    orgId: integer('org_id')
      .notNull()
      .references(() => org.id),
    title: text('title', { enum: TITLES }).notNull(),
    name: text('name').notNull(),
    slug: text('slug').notNull(),
    participantMode: text('participant_mode', { enum: PARTICIPANT_MODES }).notNull(),
    rulesetJson: jsonText(rulesetSchema)('ruleset_json').notNull(),
    pointsJson: jsonText(pointsSchema)('points_json').notNull(),
    tiebreakJson: jsonText(tiebreakSchema)('tiebreak_json').notNull(),
    schedulingJson: jsonText(schedulingSchema)('scheduling_json').notNull(),
    statSchemaVersion: integer('stat_schema_version').notNull(),
    themeJson: jsonText(themeSchema)('theme_json').notNull(),
    // The league's logo on its images, in the asset store as a team's (look phase, 7 December
    // 2026); null shows its name on a badge.
    logoKey: text('logo_key'),
  },
  (t) => [
    unique('competition_org_slug_unique').on(t.orgId, t.slug),
    check('competition_title_check', oneOf(t.title, TITLES)),
    check('competition_participant_mode_check', oneOf(t.participantMode, PARTICIPANT_MODES)),
  ],
);

// What the reconciler manages in a league's server, found by its stored ID, never by name
// (design doc section 6; M-46). `key` names what it is for (`team:12`, `match:40`,
// `division:3:week:2`). `created_by_ligo` is false for a role staff linked: Ligo manages who
// holds it and never deletes it. No foreign key to league_guild: a league that moves to another
// server leaves the old server's rows behind, and they are never read again.
export const discordObject = sqliteTable(
  'discord_object',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    guildId: text('guild_id').notNull(),
    kind: text('kind', { enum: OBJECT_KINDS }).notNull(),
    key: text('key').notNull(),
    discordId: text('discord_id').notNull(),
    createdByLigo: integer('created_by_ligo', { mode: 'boolean' }).notNull(),
    // A linked role whose name Ligo took over when its team was renamed: the reconciler keeps
    // its name, and only its name, in line with the team. Unused for what Ligo created, whose
    // name it always keeps.
    nameManaged: integer('name_managed', { mode: 'boolean' }).notNull().default(false),
    createdAt: integer('created_at').notNull(),
  },
  (t) => [
    unique('discord_object_guild_kind_key_unique').on(t.guildId, t.kind, t.key),
    unique('discord_object_guild_discord_id_unique').on(t.guildId, t.discordId),
    check('discord_object_kind_check', oneOf(t.kind, OBJECT_KINDS)),
  ],
);

// One Discord server maps to one competition. Channel IDs stay NULL until the channels exist.
export const leagueGuild = sqliteTable('league_guild', {
  guildId: text('guild_id').primaryKey(),
  orgId: integer('org_id')
    .notNull()
    .references(() => org.id),
  competitionId: integer('competition_id')
    .notNull()
    .references(() => competition.id),
  staffRoleId: text('staff_role_id').notNull(),
  alertsChannelId: text('alerts_channel_id'),
  resultsChannelId: text('results_channel_id'),
  mercatoChannelId: text('mercato_channel_id'),
  // Ligo's patch notes; null posts none (maintainer, 10 December 2026).
  patchNotesChannelId: text('patch_notes_channel_id'),
  // Deadline notices, until each match has its own channel (phase 4).
  scheduleChannelId: text('schedule_channel_id'),
  // The server's public invitation, shown to a player who must join it first (M-30).
  inviteUrl: text('invite_url'),
  // Roles let into every match channel besides the teams and staff, such as the commentators
  // (M-60). IDs of this server's roles: moving to another server empties the list.
  matchChannelRoleIdsJson: jsonText(matchChannelRoleIdsSchema)('match_channel_role_ids_json')
    .notNull()
    .default(sql`'[]'`),
});

/**
 * The patch notes a league has had, so that a version is posted once. The row is written before
 * the post: a crash in between loses the post rather than repeat it, and leaves no message ID.
 */
export const patchNotePost = sqliteTable(
  'patch_note_post',
  {
    competitionId: integer('competition_id')
      .notNull()
      .references(() => competition.id),
    version: text('version').notNull(),
    channelId: text('channel_id').notNull(),
    messageId: text('message_id'),
    postedAt: integer('posted_at').notNull(),
  },
  (t) => [primaryKey({ columns: [t.competitionId, t.version] })],
);

export const season = sqliteTable(
  'season',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    competitionId: integer('competition_id')
      .notNull()
      .references(() => competition.id),
    name: text('name').notNull(),
    // Calendar dates (YYYY-MM-DD), not instants: a season starts "on 19 October".
    startsOn: text('starts_on').notNull(),
    endsOn: text('ends_on').notNull(),
    settingsJson: jsonText(seasonSettingsSchema)('settings_json').notNull(),
    status: text('status', { enum: SEASON_STATUSES }).notNull(),
  },
  (t) => [
    unique('season_competition_name_unique').on(t.competitionId, t.name),
    check('season_starts_on_check', isIsoDate(t.startsOn)),
    check('season_ends_on_check', isIsoDate(t.endsOn)),
    check('season_status_check', oneOf(t.status, SEASON_STATUSES)),
  ],
);

// What a team did in a season played before Ligo, typed by league staff (maintainer, 15 December
// 2026), such as LFR's Season 2. A season on Ligo is never typed: its ranks come from its matches.
export const pastResult = sqliteTable(
  'past_result',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    competitionId: integer('competition_id')
      .notNull()
      .references(() => competition.id),
    seasonName: text('season_name').notNull(),
    teamId: integer('team_id')
      .notNull()
      .references(() => team.id),
    // Each may be unknown, but not all three.
    division: text('division'),
    rank: integer('rank'),
    cup: text('cup', { enum: CUP_RESULTS }),
  },
  (t) => [
    unique('past_result_season_team_unique').on(t.competitionId, t.seasonName, t.teamId),
    index('past_result_team_idx').on(t.teamId),
    check('past_result_rank_check', sql`${t.rank} is null or ${t.rank} >= 1`),
    check('past_result_cup_check', sql`${t.cup} is null or ${oneOf(t.cup, CUP_RESULTS)}`),
    check(
      'past_result_known_check',
      sql`${t.division} is not null or ${t.rank} is not null or ${t.cup} is not null`,
    ),
  ],
);

export const division = sqliteTable(
  'division',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    seasonId: integer('season_id')
      .notNull()
      .references(() => season.id),
    name: text('name').notNull(),
    kind: text('kind', { enum: DIVISION_KINDS }).notNull(),
    level: integer('level').notNull(),
    region: text('region'),
    categoryPrefix: text('category_prefix').notNull(),
    // Where this division's results are announced; null falls back to the league's channel.
    resultsChannelId: text('results_channel_id'),
    // The server role whose holders act for this division only (M-05); null: competition staff.
    staffRoleId: text('staff_role_id'),
  },
  (t) => [
    unique('division_season_name_unique').on(t.seasonId, t.name),
    check('division_kind_check', oneOf(t.kind, DIVISION_KINDS)),
  ],
);

// The rulebook's SLOT: a team's place in a division.
export const slot = sqliteTable(
  'slot',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    divisionId: integer('division_id')
      .notNull()
      .references(() => division.id),
    teamId: integer('team_id')
      .notNull()
      .references(() => team.id),
    status: text('status', { enum: SLOT_STATUSES }).notNull().default('active'),
    forfeits: integer('forfeits').notNull().default(0),
    excludedAt: integer('excluded_at'),
    // Staff can switch off the automatic exclusion for one team, always with a reason (O-05).
    // The three are set and cleared together by the service: SQLite cannot add a CHECK to an
    // existing table without rebuilding it, which other tables' foreign keys forbid here.
    autoExclusionOffReason: text('auto_exclusion_off_reason'),
    autoExclusionOffBy: integer('auto_exclusion_off_by').references(() => player.id),
    autoExclusionOffAt: integer('auto_exclusion_off_at'),
  },
  (t) => [
    unique('slot_division_team_unique').on(t.divisionId, t.teamId),
    check('slot_status_check', oneOf(t.status, SLOT_STATUSES)),
  ],
);

// A place a team keeps in a new season, from its move at the end of the last one (phase 6; design
// doc section 5, "Promotion, relegation and barrages"; O-43, maintainer, 12 December 2026). A
// returning team still registers (rules, consent, lineup): the reserved place only keeps its
// division, and becomes its slot when the registration is approved. Not a slot status, since
// adding one would rebuild `slot`, which other tables' foreign keys forbid. The service keeps the
// division in `season_id`; SQLite cannot check it across tables.
export const reservedPlace = sqliteTable(
  'reserved_place',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    seasonId: integer('season_id')
      .notNull()
      .references(() => season.id),
    divisionId: integer('division_id')
      .notNull()
      .references(() => division.id),
    teamId: integer('team_id')
      .notNull()
      .references(() => team.id),
    // The place it held in the last season; null for a place staff gave a team without one.
    fromSlotId: integer('from_slot_id').references(() => slot.id),
    outcome: text('outcome', { enum: RESERVED_PLACE_OUTCOMES }).notNull(),
    status: text('status', { enum: RESERVED_PLACE_STATUSES }).notNull().default('reserved'),
    // The slot it became, once taken.
    slotId: integer('slot_id').references(() => slot.id),
    // Why staff freed it, shown on the page; who and when are in the audit log.
    releasedReason: text('released_reason'),
    createdAt: integer('created_at').notNull(),
  },
  (t) => [
    // One place per team and season; a freed one stays as history.
    uniqueIndex('reserved_place_team_unique')
      .on(t.seasonId, t.teamId)
      .where(sql`${t.status} <> 'released'`),
    index('reserved_place_division_idx').on(t.divisionId),
    check('reserved_place_outcome_check', oneOf(t.outcome, RESERVED_PLACE_OUTCOMES)),
    check('reserved_place_status_check', oneOf(t.status, RESERVED_PLACE_STATUSES)),
    check('reserved_place_taken_check', sql`(${t.status} = 'taken') = (${t.slotId} is not null)`),
    check(
      'reserved_place_released_check',
      sql`(${t.status} = 'released') = (${t.releasedReason} is not null)`,
    ),
  ],
);

export const rosterEntry = sqliteTable(
  'roster_entry',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    seasonId: integer('season_id')
      .notNull()
      .references(() => season.id),
    teamId: integer('team_id')
      .notNull()
      .references(() => team.id),
    playerId: integer('player_id')
      .notNull()
      .references(() => player.id),
    role: text('role', { enum: ROSTER_ROLES }).notNull(),
    // The roster's captain, a starter (O-30), who acts in matches like its officials (M-19).
    captain: integer('captain', { mode: 'boolean' }).notNull().default(false),
    validFrom: integer('valid_from').notNull(),
    validTo: integer('valid_to'),
  },
  (t) => [
    index('roster_entry_season_team_idx').on(t.seasonId, t.teamId),
    index('roster_entry_player_idx').on(t.playerId),
    check('roster_entry_role_check', oneOf(t.role, ROSTER_ROLES)),
  ],
);

// TEMPORARY, Season 3 only (M-52, maintainer, 1 December 2026): a holder of a team's hand-made
// Discord role, invited to the roster's lineup of the season when staff linked the role. The
// player row is made only on accepting, so someone who declines leaves no page behind. A pending
// invitation keeps the role until it is answered or expires. To be dropped for Season 4.
export const roleInvite = sqliteTable(
  'role_invite',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    seasonId: integer('season_id')
      .notNull()
      .references(() => season.id),
    teamId: integer('team_id')
      .notNull()
      .references(() => team.id),
    discordUserId: text('discord_user_id').notNull(),
    displayName: text('display_name').notNull(),
    // Starter or substitute, which the team's officials may change while it is pending.
    role: text('role', { enum: ROLE_INVITE_ROLES }).notNull().default('player'),
    status: text('status', { enum: ROLE_INVITE_STATUSES }).notNull().default('pending'),
    // Who linked the role; null when a link carries no player (none today).
    createdByPlayerId: integer('created_by_player_id').references(() => player.id),
    createdAt: integer('created_at').notNull(),
    expiresAt: integer('expires_at').notNull(),
    answeredAt: integer('answered_at'),
    // The bot's direct message: null until it is tried; `failed` when Discord refused it (closed
    // DMs), so the team knows to tell the player, who can still answer on `/me`.
    dmStatus: text('dm_status', { enum: ROLE_INVITE_DM_STATUSES }),
  },
  (t) => [
    // One open invitation per person and roster in a season; answered ones are kept.
    uniqueIndex('role_invite_pending_unique')
      .on(t.seasonId, t.teamId, t.discordUserId)
      .where(sql`${t.status} = 'pending'`),
    index('role_invite_user_idx').on(t.discordUserId),
    check('role_invite_role_check', oneOf(t.role, ROLE_INVITE_ROLES)),
    check('role_invite_status_check', oneOf(t.status, ROLE_INVITE_STATUSES)),
    check('role_invite_dm_status_check', oneOf(t.dmStatus, ROLE_INVITE_DM_STATUSES)),
  ],
);

// A mercato window staff open for a season (design doc section 7; O-35, maintainer, 16 November
// 2026). Its limit and block are filled from `ruleset.mercato` when it opens, then its own: a later
// change of setting does not change a window already announced.
export const mercatoWindow = sqliteTable(
  'mercato_window',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    seasonId: integer('season_id')
      .notNull()
      .references(() => season.id),
    opensAt: integer('opens_at').notNull(),
    closesAt: integer('closes_at').notNull(),
    // Null: no limit.
    maxMovesPerTeam: integer('max_moves_per_team'),
    lockHours: integer('lock_hours').notNull(),
    createdBy: integer('created_by')
      .notNull()
      .references(() => player.id),
    createdAt: integer('created_at').notNull(),
    // Staff closed it before `closes_at`.
    closedEarlyAt: integer('closed_early_at'),
  },
  (t) => [
    index('mercato_window_season_idx').on(t.seasonId),
    check('mercato_window_dates_check', sql`${t.opensAt} < ${t.closesAt}`),
    check(
      'mercato_window_limit_check',
      sql`${t.maxMovesPerTeam} is null or ${t.maxMovesPerTeam} >= 1`,
    ),
    check('mercato_window_lock_check', sql`${t.lockHours} >= 0`),
  ],
);

export const stage = sqliteTable(
  'stage',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    seasonId: integer('season_id')
      .notNull()
      .references(() => season.id),
    divisionId: integer('division_id').references(() => division.id),
    ord: integer('ord').notNull(),
    kind: text('kind', { enum: STAGE_KINDS }).notNull(),
    configJson: jsonText(stageConfigSchema)('config_json').notNull(),
    status: text('status', { enum: STAGE_STATUSES }).notNull().default('draft'),
  },
  (t) => [
    index('stage_season_idx').on(t.seasonId),
    check('stage_kind_check', oneOf(t.kind, STAGE_KINDS)),
    check('stage_status_check', oneOf(t.status, STAGE_STATUSES)),
  ],
);

// A participant of a stage: a slot in team leagues, a player in mixed leagues, or a team invited
// to a cup without a place in the season's divisions (AR3SS ESPORT in Season 3's Coupe de
// France, taking RCK Esport's seed; maintainer, 2 December 2026).
// It has its own id (unlike the design doc) because match_slot.source_ref points at it.
export const stageEntry = sqliteTable(
  'stage_entry',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    stageId: integer('stage_id')
      .notNull()
      .references(() => stage.id),
    slotId: integer('slot_id').references(() => slot.id),
    playerId: integer('player_id').references(() => player.id),
    teamId: integer('team_id').references(() => team.id),
    seed: integer('seed').notNull(),
  },
  (t) => [
    unique('stage_entry_stage_slot_unique').on(t.stageId, t.slotId),
    unique('stage_entry_stage_player_unique').on(t.stageId, t.playerId),
    unique('stage_entry_stage_team_unique').on(t.stageId, t.teamId),
    check(
      'stage_entry_participant_check',
      sql`(${t.slotId} is not null) + (${t.playerId} is not null) + (${t.teamId} is not null) = 1`,
    ),
  ],
);
