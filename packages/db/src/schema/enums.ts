// Allowed values of the enum columns of schema v1 (design doc section 4).
// Each list types its column and feeds the column's CHECK constraint.

export const LOCALES = ['fr', 'en'] as const;
export const LEGAL_STATUSES = ['association', 'association_1901', 'company', 'amateur'] as const;
// The owner, managers and coaches who act for a team (maintainer, 13 November 2026).
// A roster's own officials. 'owner' is kept for rows from before 0010, when each team had its
// owner; the owner is now the club's (CLUB_STAFF_ROLES).
export const TEAM_STAFF_ROLES = ['owner', 'manager', 'coach'] as const;
export const CLUB_STAFF_ROLES = ['owner', 'manager'] as const;

export const PARTICIPANT_MODES = ['team', 'mixed'] as const;
export const SEASON_STATUSES = ['registration', 'active', 'cup', 'closed'] as const;
export const DIVISION_KINDS = ['league', 'regional'] as const;
export const SLOT_STATUSES = ['active', 'frozen', 'withdrawn', 'excluded'] as const;
// Why a team keeps a place in the next season: its move at the end of the last one
// (`planSeasonMoves`), or `staff` for a place staff gave or changed, with a reason in the audit log.
export const RESERVED_PLACE_OUTCOMES = [
  'champion',
  'stays',
  'promoted',
  'relegated',
  'barrage_won',
  'barrage_lost',
  'staff',
] as const;
// `reserved` until the team's registration is approved (`taken`: its slot), or staff free it.
export const RESERVED_PLACE_STATUSES = ['reserved', 'taken', 'released'] as const;
export const ROSTER_ROLES = ['player', 'sub', 'coach'] as const;
// TEMPORARY, Season 3 only (M-52): an invitation from a team's role joins the lineup as either.
export const ROLE_INVITE_ROLES = ['player', 'sub'] as const;
export const ROLE_INVITE_STATUSES = ['pending', 'accepted', 'declined', 'cancelled'] as const;
export const ROLE_INVITE_DM_STATUSES = ['sent', 'failed'] as const;
/** A player's place in a registration: a starter or a substitute. */
export const REGISTRATION_ROLES = ['player', 'sub'] as const;
export const STAGE_KINDS = [
  'round_robin',
  'single_elim',
  'double_elim',
  'barrage',
  'ladder',
] as const;
export const STAGE_STATUSES = ['draft', 'published', 'closed'] as const;

export const SIDES = ['a', 'b'] as const;
/** Who forfeited a game: one side, or both when neither team showed up (O-28). */
export const FORFEIT_SIDES = ['a', 'b', 'both'] as const;
export const MATCH_STATUSES = [
  'scheduled',
  'reported',
  'confirmed',
  'disputed',
  'validated',
  'forfeit',
  'void',
] as const;
export const MATCH_SLOT_SOURCES = ['entry', 'seed', 'winner_of', 'loser_of'] as const;
export const LINEUP_ROLES = ['starter', 'sub'] as const;
/**
 * A refusal of a catch-up match (M-68): waiting for staff, then postponed to another week,
 * cancelled (the match annulled), or rejected (the match stays).
 */
export const CATCH_UP_REFUSAL_STATUSES = ['pending', 'postponed', 'cancelled', 'rejected'] as const;
export const GAME_STATUSES = ['pending', 'final', 'void'] as const;
export const STATS_SOURCES = ['none', 'manual', 'replay', 'api'] as const;
/** Where a stored stat comes from: the stat grid, a replay or a title's API. */
export const STAT_SOURCES = ['manual', 'replay', 'api'] as const;
/** Who entered a side's stat sheet: its own team, the opponent, or league staff (M-39). */
export const STAT_SHEET_ENTRIES = ['own', 'opponent', 'staff'] as const;
export const EVIDENCE_KINDS = ['score_screenshot', 'moss', 'vod_link', 'other'] as const;
export const EVIDENCE_VISIBILITIES = ['staff', 'teams', 'public'] as const;
/** Where a proposed match time stands; only `pending` can still be answered. */
export const PROPOSAL_STATUSES = [
  'pending',
  'accepted',
  'declined',
  'superseded',
  'withdrawn',
] as const;
/** One step of a map veto (design doc section 5); `decider` is the map left, nobody's choice. */
// The veto's own steps come from packages/core: the BLAST coin toss added three (O-11).
export { VETO_ACTIONS } from '@ligo/core';
export const START_SIDES = ['attack', 'defense'] as const;
/** How staff settled a disputed report: the action that took the match out of dispute. */
export const DISPUTE_RESOLUTIONS = [
  'validated',
  'rejected',
  'voided',
  'result_entered',
  'forfeit',
] as const;
export const SANCTION_TARGETS = ['slot', 'team', 'player', 'staff'] as const;
export const SANCTION_KINDS = [
  'warning',
  'admin_defeat',
  'points',
  'forfeit',
  'suspension',
  'exclusion',
  'slot_freeze',
  'slot_withdrawal',
  'accreditation_removal',
  'league_ban',
] as const;

/** How far a team went in a past season's cup, as staff type it: the round it lost in, or won. */
export const CUP_RESULTS = [
  'won',
  'final',
  'semi',
  'quarter',
  'eighth',
  'sixteenth',
  'preliminary',
] as const;

export const AUDIT_ACTOR_KINDS = ['user', 'bot', 'system'] as const;
/** A league's role-like permissions attached to known Ligo players. */
export const ACCREDITATION_KINDS = ['commentator'] as const;
/** A team's request (design doc section 5): its kind, who answers it, and where it stands. */
export { APPROVAL_MODES, REQUEST_KINDS, REQUEST_STATUSES } from '@ligo/core';
/** What a post in the staff queue is about, so it can be updated once handled. */
export const QUEUE_POST_ENTITIES = ['request', 'match', 'dispute'] as const;

// Replays (phase 5; design doc section 8).
/** How a game's replays were stitched: by Ligo when every check passed, or by staff. */
export const STITCH_STATUSES = ['none', 'auto', 'needs_review', 'staff'] as const;
export const RAW_STATUSES = ['none', 'uploading', 'stored', 'deleted'] as const;
export const REPLAY_VERIFICATIONS = ['unverified', 'verified', 'mismatch'] as const;
/** A lobby in a game; or left out (`unassigned`, with the reason) for staff; or ignored by them. */
export const SEGMENT_STATUSES = ['ok', 'unassigned', 'ignored'] as const;
export const SEGMENT_ISSUES = [
  'unknown_map',
  'ambiguous_map',
  'teams_unresolved',
  'teams_differ',
] as const;
export const ROUND_EVENT_KINDS = ['kill', 'death', 'leave'] as const;
/** A round of the official map: from a replay, awarded by staff (score only), or void. */
/** What the replays tell league staff (5-11): posted once each in the league's staff queue. */
export const REPLAY_ALERT_KINDS = [
  'mismatch',
  'unlisted_player',
  'crossed_player',
  'needs_review',
  'unassigned',
] as const;
export const GAME_ROUND_KINDS = ['replay', 'awarded', 'void'] as const;
export const JOB_KINDS = ['verify_replay', 'stitch_game', 'render_images', 'reparse_game'] as const;
export const JOB_STATUSES = ['queued', 'running', 'done', 'failed'] as const;
