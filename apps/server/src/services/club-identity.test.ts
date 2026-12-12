import { schema, type Db } from '@ligo/db';
import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { fakeAssetStore } from '../assets/store.ts';
import { leagueDatabase, TEST_GUILD, TEST_STAFF_ROLE } from '../testing.ts';
import { setClubDarkLogo, setClubLogo, updateClubDetails } from './club-identity.ts';
import { socialFields } from './clubs.ts';
import { darkLogoFor, pngForTests } from './logo.ts';
import type { Actor } from './permissions.ts';
import { aliasTarget } from './slug-alias.ts';
import { addTeamMember, setTeamOwner } from './team-staff.ts';

// A club changing its own details (maintainer, 3 December 2026). Bravo's club is owned by Ana;
// Cléo manages the club, Ben manages the Bravo roster only.

const NOW = 1_800_000_000_000;
const ANA = { id: '700000000000000001', displayName: 'Ana' };
const BEN = { id: '700000000000000002', displayName: 'Ben' };
const CLEO = { id: '700000000000000005', displayName: 'Cléo' };
const LEA = { id: '222222222222222222', displayName: 'Léa Staff' };
const STAFF: Actor = { guildId: TEST_GUILD, user: LEA, memberRoleIds: [TEST_STAFF_ROLE] };

const playerOf = (db: Db, discordUserId: string) =>
  db.select().from(schema.player).where(eq(schema.player.discordUserId, discordUserId)).get()?.id ??
  0;

function league() {
  const db = leagueDatabase();
  setTeamOwner(db, STAFF, { teamId: 2, member: ANA }, 100);
  addTeamMember(db, STAFF, { teamId: 2, member: BEN, role: 'manager' }, 100);
  addTeamMember(db, STAFF, { teamId: 2, member: CLEO, role: 'club_manager' }, 100);
  const clubId =
    db.select({ clubId: schema.team.clubId }).from(schema.team).where(eq(schema.team.id, 2)).get()
      ?.clubId ?? 0;
  const club = () => db.select().from(schema.club).where(eq(schema.club.id, clubId)).get();
  const by = (discordUserId: string) => ({ playerId: playerOf(db, discordUserId), staff: false });
  return { db, clubId, club, by };
}

const DETAILS = {
  name: 'Bravo Gaming',
  city: 'Lyon',
  legalStatus: 'association_1901',
  socials: 'https://x.com/bravo\nhttps://twitch.tv/bravo',
  discordUrl: 'https://discord.gg/bravo',
  colors: ['#ff0000', '#000000'],
};

describe('updateClubDetails', () => {
  it('changes the club’s details at once, keeps its old address for a while, and audits it', () => {
    const { db, clubId, club, by } = league();
    const before = club()?.slug ?? '';
    expect(updateClubDetails(db, by(ANA.id), clubId, DETAILS, NOW)).toEqual({
      ok: true,
      slug: 'bravo-gaming',
      changed: true,
    });
    expect(club()).toMatchObject({
      name: 'Bravo Gaming',
      slug: 'bravo-gaming',
      city: 'Lyon',
      legalStatus: 'association_1901',
      colorsJson: ['#FF0000', '#000000'],
      socialsJson: [
        { label: 'x.com', url: 'https://x.com/bravo' },
        { label: 'twitch.tv', url: 'https://twitch.tv/bravo' },
      ],
      discordUrl: 'https://discord.gg/bravo',
    });
    expect(aliasTarget(db, 'club', before, NOW + 1)).toBe('bravo-gaming');
    expect(
      db.select().from(schema.auditLog).where(eq(schema.auditLog.action, 'club.details')).all(),
    ).toHaveLength(1);
    // Again, the same: nothing to do.
    expect(updateClubDetails(db, by(ANA.id), clubId, DETAILS, NOW)).toMatchObject({
      changed: false,
    });
  });

  it('keeps its accounts among its links, its other links after them', () => {
    const { db, clubId, club, by } = league();
    const save = (handles: { x?: string; instagram?: string; bluesky?: string }) =>
      updateClubDetails(
        db,
        by(ANA.id),
        clubId,
        { ...DETAILS, socials: 'https://twitch.tv/bravo\nhttps://x.com/Academy', handles },
        NOW,
      );
    expect(save({ x: '@Bravo', instagram: 'instagram.com/bravo.gg', bluesky: 'bravo' }).ok).toBe(
      true,
    );
    const links = club()?.socialsJson ?? [];
    expect(links.map((link) => link.url)).toEqual([
      'https://x.com/Bravo',
      'https://www.instagram.com/bravo.gg',
      'https://bsky.app/profile/bravo.bsky.social',
      'https://twitch.tv/bravo',
      'https://x.com/Academy',
    ]);
    // The form shows each account in its own field, and the rest as links.
    expect(socialFields(links)).toEqual({
      handles: { x: 'Bravo', instagram: 'bravo.gg', bluesky: 'bravo.bsky.social' },
      socials: 'https://twitch.tv/bravo\nhttps://x.com/Academy',
    });
    expect(save({ x: 'two words' })).toEqual({
      ok: false,
      error: 'invalid',
      errors: [{ field: 'club.handles.x', error: 'invalid_handle' }],
    });
  });

  it('is for the club’s owner and managers and the group’s admins, not a roster’s manager', () => {
    const { db, clubId, by } = league();
    expect(updateClubDetails(db, by(BEN.id), clubId, DETAILS, NOW)).toEqual({
      ok: false,
      error: 'not_allowed',
    });
    expect(updateClubDetails(db, by(CLEO.id), clubId, DETAILS, NOW).ok).toBe(true);
    const admin = { playerId: by(ANA.id).playerId, staff: true };
    expect(updateClubDetails(db, admin, 9999, DETAILS, NOW)).toEqual({
      ok: false,
      error: 'club_not_found',
    });
  });

  it('refuses another club’s name, the creation page’s, and colours that are not 2 to 5', () => {
    const { db, clubId, by } = league();
    const other =
      db
        .select({ name: schema.club.name })
        .from(schema.club)
        .where(eq(schema.club.slug, 'charlie'))
        .get()?.name ?? 'Charlie';
    expect(
      updateClubDetails(
        db,
        by(ANA.id),
        clubId,
        { ...DETAILS, name: other, colors: ['#FF0000'] },
        NOW,
      ),
    ).toEqual({
      ok: false,
      error: 'invalid',
      errors: [
        { field: 'club.name', error: 'club_taken' },
        { field: 'colors', error: 'invalid_colors' },
      ],
    });
    expect(
      updateClubDetails(db, by(ANA.id), clubId, { ...DETAILS, name: 'New' }, NOW),
    ).toMatchObject({
      errors: [{ field: 'club.name', error: 'club_taken' }],
    });
  });
});

describe('setClubLogo', () => {
  it('keeps the logo by the club’s slug, for its rosters without one of their own', async () => {
    const { db, clubId, club, by } = league();
    const png = new Uint8Array(pngForTests({ width: 256, height: 256, colorType: 6 }));
    expect(await setClubLogo(db, fakeAssetStore(), by(ANA.id), clubId, png, NOW)).toEqual({
      ok: true,
    });
    expect(club()?.logoKey).toMatch(/^logos\/club-[a-z0-9-]+-[0-9a-f]{8}\.png$/);
    expect(await setClubLogo(db, fakeAssetStore(), by(BEN.id), clubId, png, NOW)).toEqual({
      ok: false,
      error: 'not_allowed',
    });
  });
});

describe('setClubDarkLogo (M-65)', () => {
  const png = () => new Uint8Array(pngForTests({ width: 256, height: 256, colorType: 6 }));

  it('keeps a version of the club’s logo for dark backgrounds, audited, and removes it', async () => {
    const { db, clubId, club, by } = league();
    await setClubLogo(db, fakeAssetStore(), by(ANA.id), clubId, png(), NOW);
    expect(await setClubDarkLogo(db, fakeAssetStore(), by(CLEO.id), clubId, png(), NOW)).toEqual({
      ok: true,
    });
    const dark = club()?.logoDarkKey ?? '';
    expect(dark).toMatch(/^logos\/club-[a-z0-9-]+-dark-[0-9a-f]{8}\.png$/);
    expect(darkLogoFor(db, club()?.logoKey ?? '')).toBe(dark);
    expect(
      db.select().from(schema.auditLog).where(eq(schema.auditLog.action, 'club.logo_dark')).all(),
    ).toHaveLength(1);
    expect(await setClubDarkLogo(db, fakeAssetStore(), by(ANA.id), clubId, null, NOW)).toEqual({
      ok: true,
    });
    expect(club()?.logoDarkKey).toBeNull();
  });

  it('needs a logo, refuses a roster’s manager, and goes when the logo changes', async () => {
    const { db, clubId, club, by } = league();
    expect(await setClubDarkLogo(db, fakeAssetStore(), by(ANA.id), clubId, png(), NOW)).toEqual({
      ok: false,
      error: 'no_own_logo',
    });
    await setClubLogo(db, fakeAssetStore(), by(ANA.id), clubId, png(), NOW);
    expect(await setClubDarkLogo(db, fakeAssetStore(), by(BEN.id), clubId, png(), NOW)).toEqual({
      ok: false,
      error: 'not_allowed',
    });
    await setClubDarkLogo(db, fakeAssetStore(), by(ANA.id), clubId, png(), NOW);
    // The same file again is the same logo: its dark version stays.
    await setClubLogo(db, fakeAssetStore(), by(ANA.id), clubId, png(), NOW);
    expect(club()?.logoDarkKey).not.toBeNull();
    const other = new Uint8Array(pngForTests({ width: 256, height: 128, colorType: 6 }));
    await setClubLogo(db, fakeAssetStore(), by(ANA.id), clubId, other, NOW);
    expect(club()?.logoDarkKey).toBeNull();
  });
});

describe('darkLogoFor', () => {
  it('finds nothing for a logo no team or club has a dark version of', () => {
    const { db } = league();
    expect(darkLogoFor(db, 'logos/nobody-00000000.png')).toBeNull();
  });
});
