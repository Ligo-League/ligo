import {
  checkIdentityChange,
  rulesetSchema,
  type FieldErrors,
  type IdentityError,
  type SocialNetwork,
  type TeamRole,
} from '@ligo/core';
import { schema, type Db } from '@ligo/db';
import { and, eq, inArray, ne } from 'drizzle-orm';
import { z } from 'zod';
import type { AssetStore } from '../assets/store.ts';
import { accountLinks, rosterNameTaken, rosterTagTaken, slugOf } from './clubs.ts';
import { prepareLogo, storeLogo, type LogoError } from './logo.ts';
import { officialRoleOf } from './permissions.ts';
import { moveSlug } from './slug-alias.ts';

// A team changing its own name, tag and colours from its settings (maintainer,
// 3 December 2026): no request, in a competition too; league staff hear of a rename in their
// queue channel. A rename moves the team's address, the old one redirecting for a while, and
// hands the name of a Discord role staff linked to Ligo, which keeps it in line with the team
// from then on (the reconciler's next pass renames it).

type Reader = Pick<Db, 'select'>;

/** Who changes a team's identity: its owner and managers. A coach does not. */
const EDITORS: readonly TeamRole[] = ['owner', 'club_manager', 'manager'];

export function editsIdentity(db: Reader, playerId: number, teamId: number): boolean {
  const role = officialRoleOf(db, playerId, teamId);
  return role !== null && EDITORS.includes(role);
}

export interface IdentityInput {
  name: string;
  tag: string;
  /** Null for the club's. */
  colors: string[] | null;
}

export type IdentityFieldError = IdentityError | 'name_taken' | 'tag_taken';

interface Names {
  name: string;
  tag: string;
  slug: string;
}

export type IdentityReply =
  | {
      ok: true;
      changed: boolean;
      /** Before and after, when the name or the tag changed. */
      renamed: { before: Names; after: Names } | null;
      /** The staff queues of the leagues the team plays in, to hear of a rename. */
      queueChannelIds: string[];
    }
  | { ok: false; error: 'not_allowed' | 'team_not_found' }
  | {
      ok: false;
      error: 'invalid';
      errors: FieldErrors<IdentityFieldError>;
      renameFrom?: number;
    };

const HOLDING_SLOTS = ['active', 'frozen'] as const;

/** The competitions a roster plays in now: a place, or a cup invitation, in a season not over. */
function competitionsOf(db: Reader, teamId: number): number[] {
  const { division, season, slot, stage, stageEntry } = schema;
  const placed = db
    .select({ id: season.competitionId })
    .from(slot)
    .innerJoin(division, eq(slot.divisionId, division.id))
    .innerJoin(season, eq(division.seasonId, season.id))
    .where(
      and(
        eq(slot.teamId, teamId),
        ne(season.status, 'closed'),
        inArray(slot.status, HOLDING_SLOTS),
      ),
    )
    .all();
  const invited = db
    .select({ id: season.competitionId })
    .from(stageEntry)
    .innerJoin(stage, eq(stageEntry.stageId, stage.id))
    .innerJoin(season, eq(stage.seasonId, season.id))
    .where(and(eq(stageEntry.teamId, teamId), ne(season.status, 'closed')))
    .all();
  return [...new Set([...placed, ...invited].map((row) => row.id))];
}

/** The longest cooldown of those competitions: a team in two leagues waits for both. */
function cooldownDays(db: Reader, competitionIds: readonly number[]): number {
  if (competitionIds.length === 0) return 0;
  const rows = db
    .select({ ruleset: schema.competition.rulesetJson })
    .from(schema.competition)
    .where(inArray(schema.competition.id, competitionIds))
    .all();
  return Math.max(
    0,
    ...rows.map((row) => rulesetSchema.parse(row.ruleset).team_identity.rename_cooldown_days),
  );
}

function queueChannels(db: Reader, competitionIds: readonly number[]): string[] {
  if (competitionIds.length === 0) return [];
  return db
    .select({ channelId: schema.leagueGuild.alertsChannelId })
    .from(schema.leagueGuild)
    .where(inArray(schema.leagueGuild.competitionId, competitionIds))
    .all()
    .flatMap((row) => (row.channelId ? [row.channelId] : []));
}

/**
 * Changes the team's name, tag and colours, as its owner or a manager, or league staff (`staff`,
 * read by the caller from their Discord roles now). Staff are held by no cooldown: the league's
 * limit is on teams.
 */
export function updateTeamIdentity(
  db: Db,
  by: { playerId: number; staff: boolean },
  teamId: number,
  input: IdentityInput,
  now: number,
): IdentityReply {
  const { team } = schema;
  const row = db.select().from(team).where(eq(team.id, teamId)).get();
  if (!row) return { ok: false, error: 'team_not_found' };
  if (!by.staff && !editsIdentity(db, by.playerId, teamId)) {
    return { ok: false, error: 'not_allowed' };
  }
  const competitions = competitionsOf(db, teamId);
  const checked = checkIdentityChange(
    { name: row.name, tag: row.tag, colors: row.colorsJson },
    input,
    {
      cooldownDays: by.staff ? 0 : cooldownDays(db, competitions),
      renamedAt: row.renamedAt,
      now,
    },
  );
  if (!checked.ok) {
    return {
      ok: false,
      error: 'invalid',
      errors: checked.errors,
      ...(checked.renameFrom === undefined ? {} : { renameFrom: checked.renameFrom }),
    };
  }
  const { value } = checked;
  if (!checked.changed) return { ok: true, changed: false, renamed: null, queueChannelIds: [] };

  const slug = checked.renames ? slugOf(value.name) : row.slug;
  const errors: FieldErrors<IdentityFieldError> = [];
  if (slug === null) errors.push({ field: 'name', error: 'invalid_roster_name' });
  else if (slug !== row.slug && rosterNameTaken(db, row.orgId, slug)) {
    errors.push({ field: 'name', error: 'name_taken' });
  }
  if (value.tag !== row.tag && rosterTagTaken(db, row.orgId, row.title, value.tag)) {
    errors.push({ field: 'tag', error: 'tag_taken' });
  }
  if (slug === null || errors.length > 0) return { ok: false, error: 'invalid', errors };

  const before = { name: row.name, tag: row.tag, slug: row.slug, colors: row.colorsJson };
  const after = { name: value.name, tag: value.tag, slug, colors: value.colors };
  db.transaction((tx) => {
    tx.update(team)
      .set({
        name: after.name,
        tag: after.tag,
        slug: after.slug,
        colorsJson: after.colors === null ? null : [...after.colors],
        ...(checked.renames ? { renamedAt: now } : {}),
      })
      .where(eq(team.id, teamId))
      .run();
    if (slug !== row.slug) {
      moveSlug(tx, {
        orgId: row.orgId,
        entity: 'team',
        entityId: teamId,
        from: row.slug,
        to: slug,
        now,
      });
    }
    if (checked.renames) {
      const { discordObject } = schema;
      tx.update(discordObject)
        .set({ nameManaged: true })
        .where(
          and(
            eq(discordObject.kind, 'team_role'),
            eq(discordObject.key, `team:${String(teamId)}`),
            eq(discordObject.createdByLigo, false),
          ),
        )
        .run();
    }
    tx.insert(schema.auditLog)
      .values({
        actorPlayerId: by.playerId,
        actorKind: 'user',
        action: 'team.identity',
        entity: 'team',
        entityId: String(teamId),
        beforeJson: before,
        afterJson: after,
        at: now,
      })
      .run();
  });
  return {
    ok: true,
    changed: true,
    renamed: checked.renames
      ? {
          before: { name: before.name, tag: before.tag, slug: before.slug },
          after: { name: after.name, tag: after.tag, slug },
        }
      : null,
    queueChannelIds: checked.renames ? queueChannels(db, competitions) : [],
  };
}

export type LogoReply =
  | { ok: true }
  | { ok: false; error: 'not_allowed' | 'team_not_found' | LogoError | 'logo_not_stored' };

/**
 * Gives the team a logo of its own, checked and kept as images and pages use it, or, with no
 * file, takes it back to its club's. Who may: as for its name.
 */
export async function setTeamLogo(
  db: Db,
  assets: Pick<AssetStore, 'write'>,
  by: { playerId: number; staff: boolean },
  teamId: number,
  file: Uint8Array | null,
  now: number,
): Promise<LogoReply> {
  const { team } = schema;
  const row = db.select().from(team).where(eq(team.id, teamId)).get();
  if (!row) return { ok: false, error: 'team_not_found' };
  if (!by.staff && !editsIdentity(db, by.playerId, teamId)) {
    return { ok: false, error: 'not_allowed' };
  }
  let logoKey: string | null = null;
  if (file !== null) {
    const prepared = prepareLogo(file);
    if (!prepared.ok) return prepared;
    logoKey = await storeLogo(assets, row.slug, prepared.logo);
    if (logoKey === null) return { ok: false, error: 'logo_not_stored' };
  }
  // The dark version was one of the old logo: it goes with it (M-65).
  const logoDarkKey = logoKey === row.logoKey ? row.logoDarkKey : null;
  db.transaction((tx) => {
    tx.update(team).set({ logoKey, logoDarkKey }).where(eq(team.id, teamId)).run();
    tx.insert(schema.auditLog)
      .values({
        actorPlayerId: by.playerId,
        actorKind: 'user',
        action: 'team.logo',
        entity: 'team',
        entityId: String(teamId),
        beforeJson: { logoKey: row.logoKey, logoDarkKey: row.logoDarkKey },
        afterJson: { logoKey, logoDarkKey },
        at: now,
      })
      .run();
  });
  return { ok: true };
}

export type DarkLogoReply =
  | { ok: true }
  | {
      ok: false;
      error: 'not_allowed' | 'team_not_found' | 'no_own_logo' | LogoError | 'logo_not_stored';
    };

/**
 * Gives the team's own logo a version for dark backgrounds (M-65), or, with no file, removes it:
 * its logo is then shown there as it is, adapted only if it would vanish. A team showing its club's logo has none to give: its
 * club does. Who may: as for its logo.
 */
export async function setTeamDarkLogo(
  db: Db,
  assets: Pick<AssetStore, 'write'>,
  by: { playerId: number; staff: boolean },
  teamId: number,
  file: Uint8Array | null,
  now: number,
): Promise<DarkLogoReply> {
  const { team } = schema;
  const row = db.select().from(team).where(eq(team.id, teamId)).get();
  if (!row) return { ok: false, error: 'team_not_found' };
  if (!by.staff && !editsIdentity(db, by.playerId, teamId)) {
    return { ok: false, error: 'not_allowed' };
  }
  if (row.logoKey === null) return { ok: false, error: 'no_own_logo' };
  let logoDarkKey: string | null = null;
  if (file !== null) {
    const prepared = prepareLogo(file);
    if (!prepared.ok) return prepared;
    logoDarkKey = await storeLogo(assets, `${row.slug}-dark`, prepared.logo);
    if (logoDarkKey === null) return { ok: false, error: 'logo_not_stored' };
  }
  db.transaction((tx) => {
    tx.update(team).set({ logoDarkKey }).where(eq(team.id, teamId)).run();
    tx.insert(schema.auditLog)
      .values({
        actorPlayerId: by.playerId,
        actorKind: 'user',
        action: 'team.logo_dark',
        entity: 'team',
        entityId: String(teamId),
        beforeJson: { logoDarkKey: row.logoDarkKey },
        afterJson: { logoDarkKey },
        at: now,
      })
      .run();
  });
  return { ok: true };
}

/** A team's description, at most this many characters: a few lines on its page. */
export const DESCRIPTION_MAX = 500;
const STREAM_URL_MAX = 200;
const streamUrlSchema = z.url({ protocol: /^https?$/ }).max(STREAM_URL_MAX);

export interface ProfileInput {
  description: string;
  canStream: boolean;
  /** Empty for none. */
  streamUrl: string;
  /** Its account on each network, empty for its club's; left out, they stay as they are. */
  handles?: Record<SocialNetwork, string>;
}

export type ProfileFieldError = 'description_too_long' | 'invalid_stream_url' | 'invalid_handle';

export type ProfileReply =
  | { ok: true }
  | { ok: false; error: 'not_allowed' | 'team_not_found' }
  | { ok: false; error: 'invalid'; errors: FieldErrors<ProfileFieldError> };

/**
 * What the team's page says of it: a few lines of plain text, whether it streams its matches,
 * and where; and its accounts on social networks, for the league's posts to mention. Who may:
 * as for its name.
 */
export function updateTeamProfile(
  db: Db,
  by: { playerId: number; staff: boolean },
  teamId: number,
  input: ProfileInput,
  now: number,
): ProfileReply {
  const { team } = schema;
  const row = db.select().from(team).where(eq(team.id, teamId)).get();
  if (!row) return { ok: false, error: 'team_not_found' };
  if (!by.staff && !editsIdentity(db, by.playerId, teamId)) {
    return { ok: false, error: 'not_allowed' };
  }
  const errors: FieldErrors<ProfileFieldError> = [];
  const text = input.description.replaceAll('\r\n', '\n').trim();
  if (text.length > DESCRIPTION_MAX) {
    errors.push({ field: 'description', error: 'description_too_long' });
  }
  const typed = input.streamUrl.trim();
  const url = typed === '' ? null : streamUrlSchema.safeParse(typed);
  if (url !== null && !url.success) {
    errors.push({ field: 'streamUrl', error: 'invalid_stream_url' });
  }
  const socialsJson =
    input.handles === undefined
      ? row.socialsJson
      : accountLinks(input.handles, (network, error) =>
          errors.push({ field: `handles.${network}`, error }),
        );
  if (errors.length > 0) return { ok: false, error: 'invalid', errors };
  const after = {
    description: text === '' ? null : text,
    canStream: input.canStream,
    streamUrl: url?.data ?? null,
    socialsJson,
  };
  const before = {
    description: row.description,
    canStream: row.canStream,
    streamUrl: row.streamUrl,
    socialsJson: row.socialsJson,
  };
  db.transaction((tx) => {
    tx.update(team).set(after).where(eq(team.id, teamId)).run();
    tx.insert(schema.auditLog)
      .values({
        actorPlayerId: by.playerId,
        actorKind: 'user',
        action: 'team.profile',
        entity: 'team',
        entityId: String(teamId),
        beforeJson: before,
        afterJson: after,
        at: now,
      })
      .run();
  });
  return { ok: true };
}
