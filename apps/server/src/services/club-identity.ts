import { checkColors, type FieldErrors } from '@ligo/core';
import { schema, type Db } from '@ligo/db';
import { and, eq, inArray, isNull } from 'drizzle-orm';
import type { AssetStore } from '../assets/store.ts';
import {
  checkNewClub,
  clubNameTaken,
  slugOf,
  type ClubFieldError,
  type ClubForm,
} from './clubs.ts';
import { prepareLogo, storeLogo, type LogoError } from './logo.ts';
import { moveSlug } from './slug-alias.ts';

// A club changing its own details from its settings (maintainer, 3 December 2026): its name,
// city, legal status, links, team Discord and the default colours of its rosters, at once. A
// rename moves its address as a team's does; its rosters keep their own names.

type Reader = Pick<Db, 'select'>;

/** Whether the player runs the club now: its owner or one of its managers. */
export function runsClub(db: Reader, playerId: number, clubId: number): boolean {
  const { clubStaff } = schema;
  return (
    db
      .select({ role: clubStaff.role })
      .from(clubStaff)
      .where(
        and(
          eq(clubStaff.clubId, clubId),
          eq(clubStaff.playerId, playerId),
          isNull(clubStaff.until),
          inArray(clubStaff.role, ['owner', 'manager']),
        ),
      )
      .get() !== undefined
  );
}

export type ClubDetailsError = ClubFieldError | 'invalid_colors';

export type ClubDetailsReply =
  | { ok: true; slug: string; changed: boolean }
  | { ok: false; error: 'not_allowed' | 'club_not_found' }
  | { ok: false; error: 'invalid'; errors: FieldErrors<ClubDetailsError> };

/**
 * Changes the club's details, as its owner or a manager, or the group's admins (`staff`). The
 * checks are a new club's.
 */
export function updateClubDetails(
  db: Db,
  by: { playerId: number; staff: boolean },
  clubId: number,
  input: ClubForm & { colors: string[] },
  now: number,
): ClubDetailsReply {
  const { club } = schema;
  const row = db.select().from(club).where(eq(club.id, clubId)).get();
  if (!row) return { ok: false, error: 'club_not_found' };
  if (!by.staff && !runsClub(db, by.playerId, clubId)) return { ok: false, error: 'not_allowed' };
  const errors: FieldErrors<ClubDetailsError> = [];
  const details = checkNewClub(input, (field, error) => errors.push({ field, error }));
  const slug = slugOf(details.name);
  // `/clubs/new` is the creation page: no club takes its address.
  if (slug === 'new' || (slug !== null && slug !== row.slug && clubNameTaken(db, row.orgId, slug)))
    errors.push({ field: 'club.name', error: 'club_taken' });
  const colors = checkColors(input.colors);
  if (colors === null) errors.push({ field: 'colors', error: 'invalid_colors' });
  if (errors.length > 0 || slug === null || colors === null) {
    return { ok: false, error: 'invalid', errors };
  }
  const before = {
    name: row.name,
    slug: row.slug,
    city: row.city,
    legalStatus: row.legalStatus,
    colors: row.colorsJson,
    socials: row.socialsJson,
    discordUrl: row.discordUrl,
  };
  const after = {
    name: details.name,
    slug,
    city: details.city,
    legalStatus: details.legalStatus,
    colors,
    socials: details.socials,
    discordUrl: details.discordUrl,
  };
  if (JSON.stringify(before) === JSON.stringify(after)) return { ok: true, slug, changed: false };
  db.transaction((tx) => {
    tx.update(club)
      .set({
        name: after.name,
        slug,
        city: after.city,
        legalStatus: after.legalStatus,
        colorsJson: colors,
        socialsJson: after.socials,
        discordUrl: after.discordUrl,
      })
      .where(eq(club.id, clubId))
      .run();
    if (slug !== row.slug) {
      moveSlug(tx, {
        orgId: row.orgId,
        entity: 'club',
        entityId: clubId,
        from: row.slug,
        to: slug,
        now,
      });
    }
    tx.insert(schema.auditLog)
      .values({
        actorPlayerId: by.playerId,
        actorKind: 'user',
        action: 'club.details',
        entity: 'club',
        entityId: String(clubId),
        beforeJson: before,
        afterJson: after,
        at: now,
      })
      .run();
  });
  return { ok: true, slug, changed: true };
}

export type ClubLogoReply =
  | { ok: true }
  | { ok: false; error: 'not_allowed' | 'club_not_found' | LogoError | 'logo_not_stored' };

/** Gives the club a new logo, the default of its rosters without one of their own. */
export async function setClubLogo(
  db: Db,
  assets: Pick<AssetStore, 'write'>,
  by: { playerId: number; staff: boolean },
  clubId: number,
  file: Uint8Array,
  now: number,
): Promise<ClubLogoReply> {
  const { club } = schema;
  const row = db.select().from(club).where(eq(club.id, clubId)).get();
  if (!row) return { ok: false, error: 'club_not_found' };
  if (!by.staff && !runsClub(db, by.playerId, clubId)) return { ok: false, error: 'not_allowed' };
  const prepared = prepareLogo(file);
  if (!prepared.ok) return prepared;
  const logoKey = await storeLogo(assets, `club-${row.slug}`, prepared.logo);
  if (logoKey === null) return { ok: false, error: 'logo_not_stored' };
  // The dark version was one of the old logo: it goes with it (M-65).
  const logoDarkKey = logoKey === row.logoKey ? row.logoDarkKey : null;
  db.transaction((tx) => {
    tx.update(club).set({ logoKey, logoDarkKey }).where(eq(club.id, clubId)).run();
    tx.insert(schema.auditLog)
      .values({
        actorPlayerId: by.playerId,
        actorKind: 'user',
        action: 'club.logo',
        entity: 'club',
        entityId: String(clubId),
        beforeJson: { logoKey: row.logoKey, logoDarkKey: row.logoDarkKey },
        afterJson: { logoKey, logoDarkKey },
        at: now,
      })
      .run();
  });
  return { ok: true };
}

export type ClubDarkLogoReply =
  | { ok: true }
  | {
      ok: false;
      error: 'not_allowed' | 'club_not_found' | 'no_own_logo' | LogoError | 'logo_not_stored';
    };

/**
 * Gives the club's logo a version for dark backgrounds (M-65), or, with no file, removes it. Its
 * rosters without a logo of their own show it too.
 */
export async function setClubDarkLogo(
  db: Db,
  assets: Pick<AssetStore, 'write'>,
  by: { playerId: number; staff: boolean },
  clubId: number,
  file: Uint8Array | null,
  now: number,
): Promise<ClubDarkLogoReply> {
  const { club } = schema;
  const row = db.select().from(club).where(eq(club.id, clubId)).get();
  if (!row) return { ok: false, error: 'club_not_found' };
  if (!by.staff && !runsClub(db, by.playerId, clubId)) return { ok: false, error: 'not_allowed' };
  if (row.logoKey === null) return { ok: false, error: 'no_own_logo' };
  let logoDarkKey: string | null = null;
  if (file !== null) {
    const prepared = prepareLogo(file);
    if (!prepared.ok) return prepared;
    logoDarkKey = await storeLogo(assets, `club-${row.slug}-dark`, prepared.logo);
    if (logoDarkKey === null) return { ok: false, error: 'logo_not_stored' };
  }
  db.transaction((tx) => {
    tx.update(club).set({ logoDarkKey }).where(eq(club.id, clubId)).run();
    tx.insert(schema.auditLog)
      .values({
        actorPlayerId: by.playerId,
        actorKind: 'user',
        action: 'club.logo_dark',
        entity: 'club',
        entityId: String(clubId),
        beforeJson: { logoDarkKey: row.logoDarkKey },
        afterJson: { logoDarkKey },
        at: now,
      })
      .run();
  });
  return { ok: true };
}
