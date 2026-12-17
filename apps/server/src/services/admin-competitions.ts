import {
  LEAGUE_ROLE_KEYS,
  rulesetSchema,
  schedulingSchema,
  type PointsSettings,
  type TiebreakSettings,
} from '@ligo/core';
import { schema, themeSchema, type Db, type Theme } from '@ligo/db';
import { resolveTheme } from '@ligo/render';
import { gameInfo, TITLES, type Title } from '@ligo/titles';
import { and, desc, eq } from 'drizzle-orm';
import { z } from 'zod';
import type { AssetStore } from '../assets/store.ts';
import { ownsOrg } from './ligo-admin.ts';
import { prepareLogo, storeLogo, type LogoError } from './logo.ts';
import type { OrgUser } from './orgs.ts';
import {
  readSettingsForm,
  settingsFormValues,
  type SettingErrors,
  type SettingField,
} from './settings-form.ts';

// Competitions in the admin panel (phase 3h; design doc section 7, M-20, maintainer,
// 19 November 2026). The organisation's owner creates them; the owner and the competition's staff
// (its server's staff role, checked by the caller) change their settings. The slug, game and
// participant mode are fixed once the competition exists: addresses and stats depend on them.
// The scoring settings (points, tie-breakers) and the rules come in their own forms (3h-5).

const { auditLog, competition, org, season } = schema;
type Reader = Pick<Db, 'select'>;

const SLUG = /^[a-z0-9](?:[a-z0-9-]{0,38}[a-z0-9])?$/;
/**
 * Words the admin panel's own routes use where a competition's slug goes: `/admin/:org/new`,
 * `/admin/:org/logo`, `/admin/:org/owner`.
 */
export const RESERVED_COMPETITION_SLUGS: readonly string[] = ['logo', 'new', 'owner'];

/** What a new competition starts with: lenient defaults a league then changes. */
const DEFAULT_POINTS: PointsSettings = {
  outcomes: { win: 3, loss: 0 },
  forfeit: { winner: 3, loser: 0, counts_as_played: true },
};
const DEFAULT_TIEBREAK: TiebreakSettings = {
  criteria: ['points', 'diff'],
  unresolved_tie: 'shared',
};

export interface CompetitionValues {
  title: string;
  name: string;
  slug: string;
  participantMode: string;
}

type CreateField = 'title' | 'name' | 'slug' | 'participantMode';
export type CreateCompetitionReply =
  | { ok: true; slug: string }
  | { ok: false; error: 'not_found' | 'not_owner' }
  | {
      ok: false;
      errors: Partial<Record<CreateField, 'invalid' | 'taken' | 'reserved' | 'length'>>;
    };

const orgOf = (db: Reader, slug: string) => db.select().from(org).where(eq(org.slug, slug)).get();
const isOwner = (row: { ownerDiscordUserId: string | null }, user: OrgUser) =>
  ownsOrg(row, user.discordUserId);

/** The organisation's owner creates a competition, with defaults; its Discord server comes next. */
export function createCompetition(
  db: Db,
  user: OrgUser,
  orgSlug: string,
  values: CompetitionValues,
  now: number,
): CreateCompetitionReply {
  const orgRow = orgOf(db, orgSlug);
  if (!orgRow) return { ok: false, error: 'not_found' };
  if (!isOwner(orgRow, user)) return { ok: false, error: 'not_owner' };
  const errors: Partial<Record<CreateField, 'invalid' | 'taken' | 'reserved' | 'length'>> = {};
  const title = TITLES.find((entry) => entry === values.title);
  if (!title) errors.title = 'invalid';
  const mode = schema.PARTICIPANT_MODES.find((entry) => entry === values.participantMode);
  if (!mode) errors.participantMode = 'invalid';
  const name = values.name.trim();
  if (name.length < 2 || name.length > 60) errors.name = 'length';
  const slug = values.slug.trim();
  if (!SLUG.test(slug)) errors.slug = 'invalid';
  else if (RESERVED_COMPETITION_SLUGS.includes(slug)) errors.slug = 'reserved';
  else if (
    db
      .select({ id: competition.id })
      .from(competition)
      .where(and(eq(competition.orgId, orgRow.id), eq(competition.slug, slug)))
      .get()
  ) {
    errors.slug = 'taken';
  }
  if (!title || !mode || Object.keys(errors).length > 0) return { ok: false, errors };
  const game = gameInfo(title);
  db.transaction((tx) => {
    const created = tx
      .insert(competition)
      .values({
        orgId: orgRow.id,
        title,
        name,
        slug,
        participantMode: mode,
        // A new league validates results through staff until it chooses otherwise.
        rulesetJson: rulesetSchema.parse({
          result_validation: 'staff',
          // How a map is won and the veto's sequences, from the game Ligo knows (section 12);
          // with none, any score with a winner and core's own sequences.
          game_score: game?.gameScore ?? null,
          ...(game?.veto ? { veto: { formats: game.veto } } : {}),
        }),
        pointsJson: DEFAULT_POINTS,
        tiebreakJson: DEFAULT_TIEBREAK,
        schedulingJson: schedulingSchema.parse({ rounds_per_week: 1 }),
        statSchemaVersion: 1,
        themeJson: {},
      })
      .returning()
      .get();
    tx.insert(auditLog)
      .values({
        actorPlayerId: user.playerId,
        actorKind: 'user',
        action: 'competition.create',
        entity: 'competition',
        entityId: String(created.id),
        beforeJson: null,
        afterJson: { title, name, slug, participantMode: mode },
        at: now,
      })
      .run();
  });
  return { ok: true, slug };
}

/**
 * The general settings: the competition's name, result validation, scheduling, requests, roles,
 * what Ligo manages in its Discord server, and its images.
 */
const generalSchema = z.strictObject({
  name: z.string().min(2).max(60),
  ruleset: rulesetSchema,
  scheduling: schedulingSchema,
  theme: themeSchema,
});
type General = z.infer<typeof generalSchema>;

const choice = (options: readonly string[]) => ({ type: 'choice' as const, options });
const APPROVAL = choice(['staff', 'auto']);

export const GENERAL_FIELDS: readonly SettingField[] = [
  { path: 'name', kind: { type: 'text' } },
  { path: 'ruleset.result_validation', kind: choice(['staff', 'opponent']) },
  {
    path: 'ruleset.slot_team_change',
    kind: choice(['never', 'after_regular_season', 'any_time']),
  },
  { path: 'scheduling.time_zone', kind: { type: 'text' } },
  { path: 'scheduling.rounds_per_week', kind: { type: 'int' } },
  { path: 'scheduling.extension_weeks', kind: { type: 'int' } },
  { path: 'scheduling.auto_slot.weekday', kind: { type: 'optionalInt' } },
  { path: 'scheduling.auto_slot.time', kind: { type: 'text' } },
  { path: 'ruleset.requests.approval.team_owner', kind: APPROVAL },
  { path: 'ruleset.requests.approval.team_member_add', kind: APPROVAL },
  { path: 'ruleset.requests.approval.team_member_remove', kind: APPROVAL },
  { path: 'ruleset.requests.approval.roster_move', kind: APPROVAL },
  { path: 'ruleset.requests.answer_within_hours', kind: { type: 'int' } },
  { path: 'ruleset.requests.remind_before_hours', kind: { type: 'optionalInt' } },
  { path: 'ruleset.team_roles.managers_max', kind: { type: 'int' } },
  { path: 'ruleset.team_roles.coaches_max', kind: { type: 'int' } },
  // The bot's reminder of missing MOSS files (M-66).
  { path: 'ruleset.moss.remind_after_hours', kind: { type: 'int' } },
  { path: 'ruleset.moss.remind_every_hours', kind: { type: 'int' } },
  { path: 'ruleset.moss.reminders_max', kind: { type: 'int' } },
  { path: 'ruleset.moss.remind_missing_replays', kind: { type: 'bool' } },
  { path: 'ruleset.moss.remind_older_results', kind: { type: 'bool' } },
  // What Ligo manages in the league's Discord server (phase 4; design doc section 6).
  { path: 'ruleset.discord.manage', kind: { type: 'bool' } },
  { path: 'ruleset.discord.team_role_template', kind: { type: 'text' } },
  { path: 'ruleset.discord.team_roles_mentionable', kind: { type: 'bool' } },
  { path: 'ruleset.discord.team_roles_remove_members', kind: { type: 'bool' } },
  { path: 'ruleset.discord.open_days_before_week', kind: { type: 'int' } },
  { path: 'ruleset.discord.archive_hours_after_result', kind: { type: 'int' } },
  { path: 'ruleset.discord.channel_template', kind: { type: 'text' } },
  { path: 'ruleset.discord.category_template', kind: { type: 'text' } },
  { path: 'ruleset.discord.archive_category_template', kind: { type: 'text' } },
  { path: 'ruleset.discord.cup_channel_template', kind: { type: 'text' } },
  { path: 'ruleset.discord.cup_category_template', kind: { type: 'text' } },
  { path: 'ruleset.discord.cup_archive_category_template', kind: { type: 'text' } },
  // A channel per team, and the league roles (M-69).
  { path: 'ruleset.discord.team_channels', kind: { type: 'bool' } },
  { path: 'ruleset.discord.team_channel_template', kind: { type: 'text' } },
  { path: 'ruleset.discord.team_category_template', kind: { type: 'text' } },
  { path: 'ruleset.discord.team_cup_category_template', kind: { type: 'text' } },
  { path: 'ruleset.discord.team_archive_category_template', kind: { type: 'text' } },
  { path: 'ruleset.discord.league_roles_mentionable', kind: { type: 'bool' } },
  { path: 'ruleset.discord.league_roles.division.on', kind: { type: 'bool' } },
  { path: 'ruleset.discord.league_roles.division.name', kind: { type: 'text' } },
  { path: 'ruleset.discord.league_roles.division.colors', kind: { type: 'colors' } },
  ...LEAGUE_ROLE_KEYS.flatMap((role): SettingField[] => [
    { path: `ruleset.discord.league_roles.${role}.on`, kind: { type: 'bool' } },
    { path: `ruleset.discord.league_roles.${role}.name`, kind: { type: 'text' } },
    { path: `ruleset.discord.league_roles.${role}.color`, kind: { type: 'color' } },
  ]),
  // Its images (look phase, maintainer, 7 December 2026).
  { path: 'theme.seed_line', kind: { type: 'bool' } },
  // The strip of three colours along their bottom edge (maintainer, 17 December 2026).
  { path: 'theme.strip_left', kind: { type: 'color' } },
  { path: 'theme.strip_middle', kind: { type: 'color' } },
  { path: 'theme.strip_right', kind: { type: 'color' } },
];

/** No weekday: no automatic slot at all. */
function shapeAutoSlot(draft: Record<string, unknown>): void {
  const scheduling = draft.scheduling as { auto_slot?: { weekday?: unknown } | null } | undefined;
  if (scheduling?.auto_slot?.weekday === null) scheduling.auto_slot = null;
}

export type CompetitionAdminView =
  | {
      ok: true;
      owner: boolean;
      org: { name: string; slug: string };
      competition: {
        id: number;
        name: string;
        slug: string;
        title: Title;
        participantMode: string;
        /** Its logo on its images, in the asset store; null shows its name on a badge. */
        logoKey: string | null;
      };
      /** Each general field's current value, as typed in its form. */
      values: Record<string, string>;
      /** Its seasons, the latest first. */
      seasons: {
        id: number;
        name: string;
        startsOn: string;
        endsOn: string;
        status: (typeof schema.SEASON_STATUSES)[number];
      }[];
    }
  | { ok: false; error: 'not_found' | 'not_allowed' };

/**
 * Who opens the competition's admin pages: the organisation's owner and the competition's staff
 * (`staffIds`, the competitions whose staff role the user holds now).
 */
export function openCompetition(
  db: Reader,
  user: OrgUser,
  orgSlug: string,
  compSlug: string,
  staffIds: readonly number[],
) {
  const orgRow = orgOf(db, orgSlug);
  const row =
    orgRow &&
    db
      .select()
      .from(competition)
      .where(and(eq(competition.orgId, orgRow.id), eq(competition.slug, compSlug)))
      .get();
  if (!orgRow || !row) return { ok: false as const, error: 'not_found' as const };
  const owner = isOwner(orgRow, user);
  if (!owner && !staffIds.includes(row.id))
    return { ok: false as const, error: 'not_allowed' as const };
  return { ok: true as const, orgRow, row, owner };
}

/** The strip's colours as the pictures use them, so that the form shows those of a new league. */
function withStrip(theme: Theme): Theme {
  const [left, middle, right] = resolveTheme(theme).strip;
  const lower = (color: string) => color.toLowerCase();
  return {
    ...theme,
    strip_left: lower(left),
    strip_middle: lower(middle),
    strip_right: lower(right),
  };
}

const generalOf = (row: typeof competition.$inferSelect): General => ({
  name: row.name,
  ruleset: row.rulesetJson,
  scheduling: row.schedulingJson,
  theme: withStrip(row.themeJson),
});

/** The competition's admin page; `staffIds` are the competitions whose staff role the user holds. */
export function competitionAdmin(
  db: Reader,
  user: OrgUser,
  orgSlug: string,
  compSlug: string,
  staffIds: readonly number[],
): CompetitionAdminView {
  const access = openCompetition(db, user, orgSlug, compSlug, staffIds);
  if (!access.ok) return access;
  const { orgRow, row, owner } = access;
  const general = generalOf(row);
  return {
    ok: true,
    owner,
    org: { name: orgRow.name, slug: orgRow.slug },
    competition: {
      id: row.id,
      name: row.name,
      slug: row.slug,
      title: row.title,
      participantMode: row.participantMode,
      logoKey: row.logoKey,
    },
    values: settingsFormValues(general, GENERAL_FIELDS),
    seasons: db
      .select({
        id: season.id,
        name: season.name,
        startsOn: season.startsOn,
        endsOn: season.endsOn,
        status: season.status,
      })
      .from(season)
      .where(eq(season.competitionId, row.id))
      .orderBy(desc(season.startsOn), desc(season.id))
      .all(),
  };
}

export type UpdateGeneralReply =
  | { ok: true }
  | { ok: false; error: 'not_found' | 'not_allowed' }
  | { ok: false; error: 'invalid'; errors: SettingErrors };

/** Saves the general form; every other setting keeps its value. Audited, before and after. */
export function updateCompetitionGeneral(
  db: Db,
  user: OrgUser,
  key: { orgSlug: string; compSlug: string; staffIds: readonly number[] },
  form: Readonly<Record<string, string>>,
  now: number,
): UpdateGeneralReply {
  const access = openCompetition(db, user, key.orgSlug, key.compSlug, key.staffIds);
  if (!access.ok) return access;
  const { row } = access;
  const current = generalOf(row);
  const read = readSettingsForm(generalSchema, current, GENERAL_FIELDS, form, shapeAutoSlot);
  if (!read.ok) return { ok: false, error: 'invalid', errors: read.errors };
  const next = read.value;
  db.transaction((tx) => {
    tx.update(competition)
      .set({
        name: next.name.trim(),
        rulesetJson: next.ruleset,
        schedulingJson: next.scheduling,
        themeJson: next.theme,
      })
      .where(eq(competition.id, row.id))
      .run();
    tx.insert(auditLog)
      .values({
        actorPlayerId: user.playerId,
        actorKind: 'user',
        action: 'competition.settings',
        entity: 'competition',
        entityId: String(row.id),
        beforeJson: current,
        afterJson: { ...next, name: next.name.trim() },
        at: now,
      })
      .run();
  });
  return { ok: true };
}

export type CompetitionLogoReply =
  { ok: true } | { ok: false; error: 'not_found' | 'not_allowed' | LogoError | 'logo_not_stored' };

/**
 * The owner or the competition's staff give it the logo its images show, with the same checks as
 * a team's logo, kept as the 128 px square images use; null takes it away, and the images show
 * the competition's name on a badge again. Audited.
 */
export async function setCompetitionLogo(
  db: Db,
  assets: Pick<AssetStore, 'write'>,
  user: OrgUser,
  key: { orgSlug: string; compSlug: string; staffIds: readonly number[] },
  file: Uint8Array | null,
  now: number,
): Promise<CompetitionLogoReply> {
  const access = openCompetition(db, user, key.orgSlug, key.compSlug, key.staffIds);
  if (!access.ok) return access;
  const { row } = access;
  let logoKey: string | null = null;
  if (file) {
    const prepared = prepareLogo(file);
    if (!prepared.ok) return prepared;
    logoKey = await storeLogo(assets, `competition-${String(row.id)}`, prepared.logo);
    if (logoKey === null) return { ok: false, error: 'logo_not_stored' };
  }
  db.transaction((tx) => {
    tx.update(competition).set({ logoKey }).where(eq(competition.id, row.id)).run();
    tx.insert(auditLog)
      .values({
        actorPlayerId: user.playerId,
        actorKind: 'user',
        action: 'competition.logo',
        entity: 'competition',
        entityId: String(row.id),
        beforeJson: { logoKey: row.logoKey },
        afterJson: { logoKey },
        at: now,
      })
      .run();
  });
  return { ok: true };
}
