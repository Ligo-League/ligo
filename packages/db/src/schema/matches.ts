import { sql } from 'drizzle-orm';
import {
  check,
  index,
  integer,
  primaryKey,
  real,
  sqliteTable,
  text,
  unique,
} from 'drizzle-orm/sqlite-core';
import { jsonText, oneOf } from '../columns.ts';
import { gameBansSchema, matchVetoSchema, stitchChecksSchema } from '../json.ts';
import {
  CATCH_UP_REFUSAL_STATUSES,
  DISPUTE_RESOLUTIONS,
  PROPOSAL_STATUSES,
  EVIDENCE_KINDS,
  EVIDENCE_VISIBILITIES,
  FORFEIT_SIDES,
  GAME_STATUSES,
  LINEUP_ROLES,
  MATCH_SLOT_SOURCES,
  MATCH_STATUSES,
  SANCTION_KINDS,
  SANCTION_TARGETS,
  SIDES,
  START_SIDES,
  STATS_SOURCES,
  STAT_SHEET_ENTRIES,
  STAT_SOURCES,
  STITCH_STATUSES,
  VETO_ACTIONS,
} from './enums.ts';
import { player, team } from './people.ts';
import { season, stage } from './structure.ts';

// Matches and results. Results are never hard-deleted: a match or game gets status 'void'.

export const match = sqliteTable(
  'match',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    stageId: integer('stage_id')
      .notNull()
      .references(() => stage.id),
    week: integer('week'),
    bracketNode: text('bracket_node'),
    bestOf: integer('best_of').notNull(),
    hostSide: text('host_side', { enum: SIDES }),
    sideChooser: text('side_chooser', { enum: SIDES }),
    otSideChooser: text('ot_side_chooser', { enum: SIDES }),
    status: text('status', { enum: MATCH_STATUSES }).notNull().default('scheduled'),
    windowStart: integer('window_start').notNull(),
    windowEnd: integer('window_end').notNull(),
    scheduledAt: integer('scheduled_at'),
    autoScheduled: integer('auto_scheduled', { mode: 'boolean' }).notNull().default(false),
    // The match's Discord channel where its control message is posted (phase 4), and that
    // message, pinned: posted again when the channel was made anew.
    channelId: text('channel_id'),
    controlMessageId: text('control_message_id'),
    reportedBy: integer('reported_by').references(() => player.id),
    confirmedBy: integer('confirmed_by').references(() => player.id),
    validatedBy: integer('validated_by').references(() => player.id),
    validatedAt: integer('validated_at'),
    // The veto, once started: its frozen settings, and the bot message that shows it.
    vetoJson: jsonText(matchVetoSchema)('veto_json'),
    vetoStartedAt: integer('veto_started_at'),
    vetoChannelId: text('veto_channel_id'),
    vetoMessageId: text('veto_message_id'),
    // MOSS files held by staff during an investigation (M-47): kept past the season's close and
    // `moss.retention_days` until staff release them.
    mossHeldAt: integer('moss_held_at'),
    mossHeldBy: integer('moss_held_by').references(() => player.id),
    mossHoldReason: text('moss_hold_reason'),
    // When the result was last reported (M-66): null for results reported before it was kept.
    reportedAt: integer('reported_at'),
    // The bot's reminders of missing MOSS files in the match's channel, and the line telling
    // league staff once they are done (M-66).
    mossReminders: integer('moss_reminders').notNull().default(0),
    mossRemindedAt: integer('moss_reminded_at'),
    mossStaffAlertedAt: integer('moss_staff_alerted_at'),
    // A late team's match that gives its opponent a match more than its week holds (M-68): the
    // opponent may ask staff to postpone or cancel it for a reason the league lists.
    catchUp: integer('catch_up', { mode: 'boolean' }).notNull().default(false),
    // The side asked to play that match more; null when both are. Checked by the services, as a
    // CHECK would rebuild `match`, which other tables' foreign keys forbid.
    catchUpSide: text('catch_up_side', { enum: SIDES }),
  },
  (t) => [
    index('match_stage_week_idx').on(t.stageId, t.week),
    index('match_status_idx').on(t.status),
    check('match_host_side_check', oneOf(t.hostSide, SIDES)),
    check('match_side_chooser_check', oneOf(t.sideChooser, SIDES)),
    check('match_ot_side_chooser_check', oneOf(t.otSideChooser, SIDES)),
    check('match_status_check', oneOf(t.status, MATCH_STATUSES)),
  ],
);

// Where each side of a match comes from: a stage entry, a seed, or another match's winner/loser.
export const matchSlot = sqliteTable(
  'match_slot',
  {
    matchId: integer('match_id')
      .notNull()
      .references(() => match.id),
    side: text('side', { enum: SIDES }).notNull(),
    sourceKind: text('source_kind', { enum: MATCH_SLOT_SOURCES }).notNull(),
    // stage_entry.id, a seed number or a match.id, depending on source_kind.
    sourceRef: integer('source_ref').notNull(),
    // The team that played this side, kept when its place moved to another team afterwards
    // (`ruleset.slot_team_change`, maintainer, 2 December 2026); null: the place's team.
    teamId: integer('team_id').references(() => team.id),
  },
  (t) => [
    primaryKey({ columns: [t.matchId, t.side] }),
    check('match_slot_side_check', oneOf(t.side, SIDES)),
    check('match_slot_source_kind_check', oneOf(t.sourceKind, MATCH_SLOT_SOURCES)),
  ],
);

export const lineup = sqliteTable(
  'lineup',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    matchId: integer('match_id')
      .notNull()
      .references(() => match.id),
    side: text('side', { enum: SIDES }).notNull(),
    // NULL in mixed-team leagues, where a lineup belongs to no team.
    teamId: integer('team_id').references(() => team.id),
  },
  (t) => [
    unique('lineup_match_side_unique').on(t.matchId, t.side),
    check('lineup_side_check', oneOf(t.side, SIDES)),
  ],
);

export const lineupMember = sqliteTable(
  'lineup_member',
  {
    lineupId: integer('lineup_id')
      .notNull()
      .references(() => lineup.id),
    playerId: integer('player_id')
      .notNull()
      .references(() => player.id),
    role: text('role', { enum: LINEUP_ROLES }).notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.lineupId, t.playerId] }),
    check('lineup_member_role_check', oneOf(t.role, LINEUP_ROLES)),
  ],
);

// One map (R6, Valorant) or one game of a series (Rocket League).
export const game = sqliteTable(
  'game',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    matchId: integer('match_id')
      .notNull()
      .references(() => match.id),
    n: integer('n').notNull(),
    map: text('map'),
    bansJson: jsonText(gameBansSchema)('bans_json').notNull(),
    scoreA: integer('score_a').notNull().default(0),
    scoreB: integer('score_b').notNull().default(0),
    overtime: integer('overtime', { mode: 'boolean' }).notNull().default(false),
    forfeitSide: text('forfeit_side', { enum: FORFEIT_SIDES }),
    // False for a forfeit staff recorded as not counting towards warnings and exclusion, such as
    // a match left unplayed at the end of the regular season (maintainer, 2 December 2026).
    forfeitCounts: integer('forfeit_counts', { mode: 'boolean' }).notNull().default(true),
    status: text('status', { enum: GAME_STATUSES }).notNull().default('pending'),
    statsSource: text('stats_source', { enum: STATS_SOURCES }).notNull().default('none'),
    // Replays (phase 5): how the lobbies were stitched, and the plan's checks for staff. Which
    // team called each re-host is on its lobby (`replay_segment.rehost_called_by`, O-14).
    stitchStatus: text('stitch_status', { enum: STITCH_STATUSES }).notNull().default('none'),
    stitchChecksJson: jsonText(stitchChecksSchema)('stitch_checks_json'),
  },
  (t) => [
    unique('game_match_n_unique').on(t.matchId, t.n),
    check('game_forfeit_side_check', oneOf(t.forfeitSide, FORFEIT_SIDES)),
    check('game_status_check', oneOf(t.status, GAME_STATUSES)),
    check('game_stats_source_check', oneOf(t.statsSource, STATS_SOURCES)),
    check('game_stitch_status_check', oneOf(t.stitchStatus, STITCH_STATUSES)),
  ],
);

// Level 1 stats (design doc section 9): one row per player, per game, per metric, for every
// title. Every metric is additive; derived metrics are computed from sums.
export const stat = sqliteTable(
  'stat',
  {
    gameId: integer('game_id')
      .notNull()
      .references(() => game.id),
    playerId: integer('player_id')
      .notNull()
      .references(() => player.id),
    metric: text('metric').notNull(),
    value: real('value').notNull(),
    source: text('source', { enum: STAT_SOURCES }).notNull(),
    // Who typed it, for a manual stat.
    enteredBy: integer('entered_by').references(() => player.id),
    // False while a side entered by the opponent waits for its own team's confirmation (M-39).
    verified: integer('verified', { mode: 'boolean' }).notNull().default(false),
  },
  (t) => [
    primaryKey({ columns: [t.gameId, t.playerId, t.metric] }),
    index('stat_player_idx').on(t.playerId),
    check('stat_source_check', oneOf(t.source, STAT_SOURCES)),
  ],
);

// One side's manual stats for one game (M-39, maintainer, 19 November 2026): who entered them, as
// its own team, the opponent or staff, and who of its own team confirmed a sheet the opponent
// entered.
export const statSheet = sqliteTable(
  'stat_sheet',
  {
    gameId: integer('game_id')
      .notNull()
      .references(() => game.id),
    side: text('side', { enum: SIDES }).notNull(),
    enteredBy: integer('entered_by')
      .notNull()
      .references(() => player.id),
    enteredAt: integer('entered_at').notNull(),
    enteredAs: text('entered_as', { enum: STAT_SHEET_ENTRIES }).notNull(),
    confirmedBy: integer('confirmed_by').references(() => player.id),
    confirmedAt: integer('confirmed_at'),
  },
  (t) => [
    primaryKey({ columns: [t.gameId, t.side] }),
    check('stat_sheet_side_check', oneOf(t.side, SIDES)),
    check('stat_sheet_entered_as_check', oneOf(t.enteredAs, STAT_SHEET_ENTRIES)),
    check(
      'stat_sheet_confirmed_check',
      sql`(${t.confirmedBy} is null) = (${t.confirmedAt} is null)`,
    ),
  ],
);

// Proof attached to a match: a stored object (object_key) or an external link (url).
export const evidence = sqliteTable(
  'evidence',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    matchId: integer('match_id')
      .notNull()
      .references(() => match.id),
    gameId: integer('game_id').references(() => game.id),
    kind: text('kind', { enum: EVIDENCE_KINDS }).notNull(),
    objectKey: text('object_key'),
    url: text('url'),
    // A score report's public post, with the other team's buttons: its answer edits it, wherever
    // it was given (phase 3e).
    postChannelId: text('post_channel_id'),
    postMessageId: text('post_message_id'),
    uploadedBy: integer('uploaded_by')
      .notNull()
      .references(() => player.id),
    // A MOSS file's player: one per player who played (M-47), uploaded by them or an official.
    playerId: integer('player_id').references(() => player.id),
    // Or, where the season takes MOSS files in slots (`moss_files: 'slots'`), the side and the
    // slot (from 1) it fills, for no player in particular (maintainer, 2 December 2026).
    mossSide: text('moss_side', { enum: SIDES }),
    mossSlot: integer('moss_slot'),
    // A slot's MOSS file's SHA-256, read from storage once uploaded: the same file twice is refused.
    sha256: text('sha256'),
    // When the stored file was deleted (MOSS at season close or after retention); the row stays.
    deletedAt: integer('deleted_at'),
    // Defaults to the most private level: MOSS files and staff evidence are never public.
    visibility: text('visibility', { enum: EVIDENCE_VISIBILITIES }).notNull().default('staff'),
    at: integer('at').notNull(),
  },
  (t) => [
    index('evidence_match_idx').on(t.matchId),
    check('evidence_kind_check', oneOf(t.kind, EVIDENCE_KINDS)),
    check('evidence_visibility_check', oneOf(t.visibility, EVIDENCE_VISIBILITIES)),
    check('evidence_location_check', sql`${t.objectKey} is not null or ${t.url} is not null`),
    check(
      'evidence_moss_player_check',
      sql`${t.kind} <> 'moss' or ${t.playerId} is not null or (${t.mossSide} is not null and ${t.mossSlot} is not null)`,
    ),
    check('evidence_moss_side_check', oneOf(t.mossSide, SIDES)),
  ],
);

export const sanction = sqliteTable(
  'sanction',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    seasonId: integer('season_id')
      .notNull()
      .references(() => season.id),
    targetKind: text('target_kind', { enum: SANCTION_TARGETS }).notNull(),
    // slot.id, team.id or player.id, depending on target_kind.
    targetId: integer('target_id').notNull(),
    kind: text('kind', { enum: SANCTION_KINDS }).notNull(),
    pointsDelta: integer('points_delta'),
    matchId: integer('match_id').references(() => match.id),
    startsAt: integer('starts_at').notNull(),
    endsAt: integer('ends_at'),
    reason: text('reason').notNull(),
    decidedBy: integer('decided_by')
      .notNull()
      .references(() => player.id),
  },
  (t) => [
    index('sanction_season_idx').on(t.seasonId),
    check('sanction_target_kind_check', oneOf(t.targetKind, SANCTION_TARGETS)),
    check('sanction_kind_check', oneOf(t.kind, SANCTION_KINDS)),
  ],
);

// A team disputing a reported result, and how staff settled it. The reason and details are
// shown to staff only: a reason can accuse a player.
export const dispute = sqliteTable(
  'dispute',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    matchId: integer('match_id')
      .notNull()
      .references(() => match.id),
    // The report disputed: its score screenshot.
    evidenceId: integer('evidence_id')
      .notNull()
      .references(() => evidence.id),
    // A key of the competition's `dispute_reasons`, or "other"; kept if the label changes.
    reason: text('reason').notNull(),
    details: text('details'),
    raisedBy: integer('raised_by')
      .notNull()
      .references(() => player.id),
    at: integer('at').notNull(),
    resolution: text('resolution', { enum: DISPUTE_RESOLUTIONS }),
    resolvedBy: integer('resolved_by').references(() => player.id),
    resolvedAt: integer('resolved_at'),
  },
  (t) => [
    index('dispute_match_idx').on(t.matchId),
    // A null resolution passes: SQLite's CHECK fails only on false.
    check('dispute_resolution_check', oneOf(t.resolution, DISPUTE_RESOLUTIONS)),
    // Settled entirely or not at all.
    check(
      'dispute_resolved_check',
      sql`(${t.resolution} is null) = (${t.resolvedBy} is null) and (${t.resolution} is null) = (${t.resolvedAt} is null)`,
    ),
  ],
);

// A time one team proposes for a match; the other team accepts or declines it.
export const matchProposal = sqliteTable(
  'match_proposal',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    matchId: integer('match_id')
      .notNull()
      .references(() => match.id),
    // The side of the match that proposes.
    side: text('side', { enum: SIDES }).notNull(),
    proposedBy: integer('proposed_by')
      .notNull()
      .references(() => player.id),
    // The proposed start of the match, Unix ms.
    at: integer('at').notNull(),
    createdAt: integer('created_at').notNull(),
    status: text('status', { enum: PROPOSAL_STATUSES }).notNull().default('pending'),
    answeredBy: integer('answered_by').references(() => player.id),
    answeredAt: integer('answered_at'),
    // The proposal's post in Discord, with its Accept and Decline buttons, when one was posted:
    // an answer given anywhere edits it (phase 3e).
    channelId: text('channel_id'),
    messageId: text('message_id'),
  },
  (t) => [
    index('match_proposal_match_idx').on(t.matchId),
    check('match_proposal_side_check', oneOf(t.side, SIDES)),
    check('match_proposal_status_check', oneOf(t.status, PROPOSAL_STATUSES)),
  ],
);

// The captain of one side for one match only, when its usual captain cannot play (O-30, O-30b):
// a starter or substitute of the season's lineup, named by the side's officials or its usual
// captain until the result is reported. The usual captain keeps acting too. One per side.
export const matchCaptain = sqliteTable(
  'match_captain',
  {
    matchId: integer('match_id')
      .notNull()
      .references(() => match.id),
    side: text('side', { enum: SIDES }).notNull(),
    playerId: integer('player_id')
      .notNull()
      .references(() => player.id),
    namedBy: integer('named_by')
      .notNull()
      .references(() => player.id),
    namedAt: integer('named_at').notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.matchId, t.side] }),
    index('match_captain_player_idx').on(t.playerId),
    check('match_captain_side_check', oneOf(t.side, SIDES)),
  ],
);

// One step of a map veto, in order. The steps are the veto's whole state (packages/core veto.ts);
// the primary key makes a second click on the same step fail instead of playing twice.
export const vetoStep = sqliteTable(
  'veto_step',
  {
    matchId: integer('match_id')
      .notNull()
      .references(() => match.id),
    seq: integer('seq').notNull(),
    // The match side that chose, or won a toss; null for the decider, which nobody picks.
    side: text('side', { enum: SIDES }),
    action: text('action', { enum: VETO_ACTIONS }).notNull(),
    map: text('map'),
    startSide: text('start_side', { enum: START_SIDES }),
    // A coin toss decision: `side_selection` or `first_ban`, or the match side sent to ban first.
    choice: text('choice'),
    gameN: integer('game_n'),
    at: integer('at').notNull(),
    // Null when the clock chose for a team that ran out of time, and for the decider.
    byPlayerId: integer('by_player_id').references(() => player.id),
    timedOut: integer('timed_out', { mode: 'boolean' }).notNull().default(false),
  },
  (t) => [
    primaryKey({ columns: [t.matchId, t.seq] }),
    check('veto_step_side_check', oneOf(t.side, SIDES)),
    check('veto_step_action_check', oneOf(t.action, VETO_ACTIONS)),
    check('veto_step_start_side_check', oneOf(t.startSide, START_SIDES)),
  ],
);

// A match channel's messages, saved when its season closes, before Ligo deletes the channel
// (phase 4; design doc section 6, "Season end"). The JSON file sits in the storage folder under
// `storage_key` (copied to R2 each night); the row is what lets the reconciler delete the channel.
export const matchTranscript = sqliteTable(
  'match_transcript',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    guildId: text('guild_id').notNull(),
    matchId: integer('match_id')
      .notNull()
      .references(() => match.id),
    channelId: text('channel_id').notNull(),
    storageKey: text('storage_key').notNull(),
    messageCount: integer('message_count').notNull(),
    savedAt: integer('saved_at').notNull(),
  },
  (t) => [unique('match_transcript_guild_match_unique').on(t.guildId, t.matchId)],
);

// A team channel's messages (M-69), saved once its team takes part in no season left open,
// before Ligo deletes the channel. One row per Discord channel: a team that comes back later gets
// a new channel under the same key, saved again when it goes.
export const teamChannelTranscript = sqliteTable(
  'team_channel_transcript',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    guildId: text('guild_id').notNull(),
    teamId: integer('team_id')
      .notNull()
      .references(() => team.id),
    channelId: text('channel_id').notNull(),
    storageKey: text('storage_key').notNull(),
    messageCount: integer('message_count').notNull(),
    savedAt: integer('saved_at').notNull(),
  },
  (t) => [unique('team_channel_transcript_guild_channel_unique').on(t.guildId, t.channelId)],
);

/**
 * A result announcement carrying the match's picture (phase 5-12): where it was posted, its text,
 * and the scoreboard the picture showed, so the server's clock redraws it when stats arrive
 * later (replays stitched, a stat sheet saved). Only a match's latest result is kept: a corrected
 * result's earlier posts show the old score and are left as they are.
 */
export const cardPost = sqliteTable(
  'card_post',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    matchId: integer('match_id')
      .notNull()
      .references(() => match.id),
    channelId: text('channel_id').notNull(),
    messageId: text('message_id').notNull(),
    content: text('content').notNull(),
    // The drawn scoreboard as JSON ('null' for none): another value means stats changed.
    drawn: text('drawn').notNull(),
    postedAt: integer('posted_at').notNull(),
  },
  (t) => [
    index('card_post_match_idx').on(t.matchId),
    unique('card_post_message_unique').on(t.channelId, t.messageId),
  ],
);

// An opponent's refusal of a catch-up match (design doc section 5, M-68): a reason from the
// league's list or "other" with details, and whether the team would play it another week. Staff
// postpone it, cancel it (the match is annulled: no points, out of the 50% rule and the forfeit
// counts) or reject the refusal.
export const catchUpRefusal = sqliteTable(
  'catch_up_refusal',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    matchId: integer('match_id')
      .notNull()
      .references(() => match.id),
    side: text('side', { enum: SIDES }).notNull(),
    reasonKey: text('reason_key').notNull(),
    details: text('details'),
    /** The team would play it another week. */
    anotherWeek: integer('another_week', { mode: 'boolean' }).notNull(),
    status: text('status', { enum: CATCH_UP_REFUSAL_STATUSES }).notNull().default('pending'),
    filedBy: integer('filed_by')
      .notNull()
      .references(() => player.id),
    filedAt: integer('filed_at').notNull(),
    decidedBy: integer('decided_by').references(() => player.id),
    decidedAt: integer('decided_at'),
    /** Staff's words: required to reject. */
    note: text('note'),
  },
  (t) => [
    index('catch_up_refusal_match_idx').on(t.matchId),
    check('catch_up_refusal_side_check', oneOf(t.side, SIDES)),
    check('catch_up_refusal_status_check', oneOf(t.status, CATCH_UP_REFUSAL_STATUSES)),
    check(
      'catch_up_refusal_decided_check',
      sql`(${t.status} = 'pending') = (${t.decidedAt} is null)`,
    ),
  ],
);
