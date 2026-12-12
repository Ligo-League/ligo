import { rulesetSchema } from '@ligo/core';
import { schema, type Db } from '@ligo/db';
import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { leagueDatabase, TEST_GUILD, TEST_STAFF_ROLE } from '../testing.ts';
import type { Actor } from './permissions.ts';
import { ensurePlayer } from './players.ts';
import { fakeAssetStore } from '../assets/store.ts';
import { pngForTests } from './logo.ts';
import { aliasTarget, SLUG_ALIAS_DAYS } from './slug-alias.ts';
import { darkLogoFor } from './logo.ts';
import {
  setTeamDarkLogo,
  setTeamLogo,
  updateTeamIdentity,
  updateTeamProfile,
} from './team-identity.ts';
import { addTeamMember, setTeamOwner } from './team-staff.ts';

// A team changing its own name, tag and colours (maintainer, 3 December 2026): at once, in a
// competition too. Bravo (team 2) is owned by Ana; Ben manages it, Chloé coaches it.

const DAY = 24 * 60 * 60 * 1000;
const NOW = 1_800_000_000_000;
const QUEUE = '800000000000000001';
const ANA = { id: '700000000000000001', displayName: 'Ana' };
const BEN = { id: '700000000000000002', displayName: 'Ben' };
const CHLOE = { id: '700000000000000003', displayName: 'Chloé' };
const LEA = { id: '222222222222222222', displayName: 'Léa Staff' };
const STAFF: Actor = { guildId: TEST_GUILD, user: LEA, memberRoleIds: [TEST_STAFF_ROLE] };
const BRAVO = { name: 'Bravo', tag: 'BRV', colors: null };

const playerOf = (db: Db, discordUserId: string) =>
  db.select().from(schema.player).where(eq(schema.player.discordUserId, discordUserId)).get()?.id ??
  0;

function league() {
  const db = leagueDatabase();
  setTeamOwner(db, STAFF, { teamId: 2, member: ANA }, 100);
  addTeamMember(db, STAFF, { teamId: 2, member: BEN, role: 'manager' }, 100);
  addTeamMember(db, STAFF, { teamId: 2, member: CHLOE, role: 'coach' }, 100);
  db.update(schema.leagueGuild).set({ alertsChannelId: QUEUE }).run();
  const ana = { playerId: playerOf(db, ANA.id), staff: false };
  const lea = ensurePlayer(
    db,
    { orgId: 1, discordUserId: LEA.id, displayName: LEA.displayName },
    100,
  );
  // League staff, as the website finds them from their Discord roles.
  const staff = { playerId: lea.id, staff: true };
  const bravo = () => db.select().from(schema.team).where(eq(schema.team.id, 2)).get();
  return { db, ana, staff, bravo };
}

function cooldown(db: Db, days: number) {
  for (const row of db.select().from(schema.competition).all()) {
    const ruleset = rulesetSchema.parse(row.rulesetJson);
    db.update(schema.competition)
      .set({ rulesetJson: { ...ruleset, team_identity: { rename_cooldown_days: days } } })
      .where(eq(schema.competition.id, row.id))
      .run();
  }
}

describe('updateTeamIdentity', () => {
  it('renames the team at once, keeps its old address for a while, and audits it', () => {
    const { db, ana, bravo } = league();
    const reply = updateTeamIdentity(
      db,
      ana,
      2,
      { name: ' Bravo Academy', tag: 'bra', colors: ['#ff0000', '#000000'] },
      NOW,
    );
    expect(reply).toEqual({
      ok: true,
      changed: true,
      renamed: {
        before: { name: 'Bravo', tag: 'BRV', slug: 'bravo' },
        after: { name: 'Bravo Academy', tag: 'BRA', slug: 'bravo-academy' },
      },
      queueChannelIds: [QUEUE],
    });
    expect(bravo()).toMatchObject({
      name: 'Bravo Academy',
      tag: 'BRA',
      slug: 'bravo-academy',
      colorsJson: ['#FF0000', '#000000'],
      renamedAt: NOW,
    });
    expect(aliasTarget(db, 'team', 'bravo', NOW + 1)).toBe('bravo-academy');
    expect(aliasTarget(db, 'team', 'bravo', NOW + SLUG_ALIAS_DAYS * DAY)).toBeNull();
    const audit = db
      .select()
      .from(schema.auditLog)
      .where(eq(schema.auditLog.action, 'team.identity'))
      .all();
    expect(audit).toMatchObject([
      {
        actorPlayerId: ana.playerId,
        entity: 'team',
        entityId: '2',
        beforeJson: { name: 'Bravo', tag: 'BRV', slug: 'bravo' },
        afterJson: { name: 'Bravo Academy', tag: 'BRA', slug: 'bravo-academy' },
      },
    ]);
  });

  it('takes over the name of a role staff linked, and leaves the roles Ligo made as they were', () => {
    const { db, ana } = league();
    db.insert(schema.discordObject)
      .values([
        {
          guildId: TEST_GUILD,
          kind: 'team_role',
          key: 'team:2',
          discordId: '900000000000000002',
          createdByLigo: false,
          createdAt: 0,
        },
        {
          guildId: TEST_GUILD,
          kind: 'team_role',
          key: 'team:3',
          discordId: '900000000000000003',
          createdByLigo: false,
          createdAt: 0,
        },
      ])
      .run();
    const managed = () =>
      db
        .select({ key: schema.discordObject.key, nameManaged: schema.discordObject.nameManaged })
        .from(schema.discordObject)
        .all();
    // New colours are no rename: the role's name stays staff's.
    updateTeamIdentity(db, ana, 2, { ...BRAVO, colors: ['#123456', '#654321'] }, NOW);
    expect(managed()).toEqual([
      { key: 'team:2', nameManaged: false },
      { key: 'team:3', nameManaged: false },
    ]);
    updateTeamIdentity(db, ana, 2, { ...BRAVO, tag: 'BRA', colors: null }, NOW);
    expect(managed()).toEqual([
      { key: 'team:2', nameManaged: true },
      { key: 'team:3', nameManaged: false },
    ]);
  });

  it('changes the colours alone without a rename, and nothing at all when nothing changes', () => {
    const { db, ana, bravo } = league();
    const colors = updateTeamIdentity(
      db,
      ana,
      2,
      { ...BRAVO, colors: ['#123456', '#654321'] },
      NOW,
    );
    expect(colors).toMatchObject({ ok: true, changed: true, renamed: null });
    expect(bravo()).toMatchObject({ slug: 'bravo', renamedAt: null });
    expect(db.select().from(schema.slugAlias).all()).toEqual([]);
    const same = updateTeamIdentity(db, ana, 2, { ...BRAVO, colors: ['#123456', '#654321'] }, NOW);
    expect(same).toEqual({ ok: true, changed: false, renamed: null, queueChannelIds: [] });
    expect(
      db.select().from(schema.auditLog).where(eq(schema.auditLog.action, 'team.identity')).all(),
    ).toHaveLength(1);
  });

  it('is for the owner and managers, and league staff; not for a coach or a stranger', () => {
    const { db, staff } = league();
    const by = (discordUserId: string, staff = false) => ({
      playerId: playerOf(db, discordUserId),
      staff,
    });
    const change = { ...BRAVO, colors: ['#123456', '#654321'] };
    expect(updateTeamIdentity(db, by(CHLOE.id), 2, change, NOW)).toEqual({
      ok: false,
      error: 'not_allowed',
    });
    expect(updateTeamIdentity(db, { playerId: 0, staff: false }, 2, change, NOW)).toEqual({
      ok: false,
      error: 'not_allowed',
    });
    expect(updateTeamIdentity(db, by(BEN.id), 2, change, NOW).ok).toBe(true);
    expect(updateTeamIdentity(db, staff, 2, BRAVO, NOW).ok).toBe(true);
    expect(updateTeamIdentity(db, by(BEN.id), 99, change, NOW)).toEqual({
      ok: false,
      error: 'team_not_found',
    });
  });

  it('refuses a name or a tag another team of the group has, field by field', () => {
    const { db, ana } = league();
    expect(
      updateTeamIdentity(db, ana, 2, { ...BRAVO, name: 'Alpha Esport', tag: 'CHA' }, NOW),
    ).toEqual({
      ok: false,
      error: 'invalid',
      errors: [
        { field: 'name', error: 'name_taken' },
        { field: 'tag', error: 'tag_taken' },
      ],
    });
    // Its own name in other letters is still its own.
    expect(updateTeamIdentity(db, ana, 2, { ...BRAVO, name: 'BRAVO' }, NOW).ok).toBe(true);
  });

  it('lets another team take a slug that only redirects, which then stops redirecting', () => {
    const { db, ana, staff } = league();
    updateTeamIdentity(db, ana, 2, { ...BRAVO, name: 'Bravo Academy' }, NOW);
    const charlie = updateTeamIdentity(
      db,
      staff,
      3,
      { name: 'Bravo', tag: 'CHA', colors: null },
      NOW,
    );
    expect(charlie).toMatchObject({ ok: true, renamed: { after: { slug: 'bravo' } } });
    expect(
      db
        .select({ slug: schema.slugAlias.slug, entityId: schema.slugAlias.entityId })
        .from(schema.slugAlias)
        .all(),
    ).toEqual([{ slug: 'charlie', entityId: 3 }]);
  });

  it('holds a rename back during the league’s cooldown, but not new colours, nor staff', () => {
    const { db, ana, staff } = league();
    cooldown(db, 7);
    expect(updateTeamIdentity(db, ana, 2, { ...BRAVO, tag: 'BRA' }, NOW).ok).toBe(true);
    const again = updateTeamIdentity(db, ana, 2, { ...BRAVO, tag: 'BRB' }, NOW + DAY);
    expect(again).toEqual({
      ok: false,
      error: 'invalid',
      errors: [{ field: 'name', error: 'rename_cooldown' }],
      renameFrom: NOW + 7 * DAY,
    });
    const colors = { ...BRAVO, tag: 'BRA', colors: ['#123456', '#654321'] };
    expect(updateTeamIdentity(db, ana, 2, colors, NOW + DAY).ok).toBe(true);
    expect(updateTeamIdentity(db, staff, 2, { ...BRAVO, tag: 'BRB' }, NOW + DAY).ok).toBe(true);
    expect(updateTeamIdentity(db, ana, 2, { ...BRAVO, tag: 'BRC' }, NOW + 8 * DAY).ok).toBe(true);
  });

  it('counts no cooldown for a roster in no competition', () => {
    const { db, ana, bravo } = league();
    cooldown(db, 7);
    // Withdrawn: it holds no place any more.
    db.update(schema.slot).set({ status: 'withdrawn' }).where(eq(schema.slot.teamId, 2)).run();
    updateTeamIdentity(db, ana, 2, { ...BRAVO, tag: 'BRA' }, NOW);
    const again = updateTeamIdentity(db, ana, 2, { ...BRAVO, tag: 'BRB' }, NOW + 1);
    expect(again).toMatchObject({ ok: true, queueChannelIds: [] });
    expect(bravo()?.tag).toBe('BRB');
  });
});

describe('setTeamLogo', () => {
  const png = () => new Uint8Array(pngForTests({ width: 256, height: 256, colorType: 6 }));

  it('keeps the logo as a 128 px square by the team’s slug, and audits the change', async () => {
    const { db, ana, bravo } = league();
    const assets = fakeAssetStore();
    const reply = await setTeamLogo(db, assets, ana, 2, png(), NOW);
    expect(reply).toMatchObject({ ok: true });
    const key = bravo()?.logoKey ?? '';
    expect(key).toMatch(/^logos\/bravo-[0-9a-f]{8}\.png$/);
    expect(Object.keys(assets.files)).toEqual([key]);
    const audit = db
      .select()
      .from(schema.auditLog)
      .where(eq(schema.auditLog.action, 'team.logo'))
      .all();
    expect(audit).toMatchObject([{ beforeJson: { logoKey: null }, afterJson: { logoKey: key } }]);
  });

  it('goes back to the club’s logo', async () => {
    const { db, ana, bravo } = league();
    await setTeamLogo(db, fakeAssetStore(), ana, 2, png(), NOW);
    expect(await setTeamLogo(db, fakeAssetStore(), ana, 2, null, NOW)).toEqual({ ok: true });
    expect(bravo()?.logoKey).toBeNull();
  });

  it('refuses a file that is no transparent PNG, and a coach', async () => {
    const { db, ana, bravo } = league();
    const opaque = new Uint8Array(pngForTests({ width: 256, height: 256, colorType: 2 }));
    expect(await setTeamLogo(db, fakeAssetStore(), ana, 2, opaque, NOW)).toEqual({
      ok: false,
      error: 'logo_not_transparent',
    });
    const chloe = { playerId: playerOf(db, CHLOE.id), staff: false };
    expect(await setTeamLogo(db, fakeAssetStore(), chloe, 2, png(), NOW)).toEqual({
      ok: false,
      error: 'not_allowed',
    });
    expect(bravo()?.logoKey).toBeNull();
  });

  it('stores nothing when the storage fails', async () => {
    const { db, ana, bravo } = league();
    const broken = { write: () => Promise.reject(new Error('disk full')) };
    expect(await setTeamLogo(db, broken, ana, 2, png(), NOW)).toEqual({
      ok: false,
      error: 'logo_not_stored',
    });
    expect(bravo()?.logoKey).toBeNull();
  });
});

describe('setTeamDarkLogo (M-65)', () => {
  const png = () => new Uint8Array(pngForTests({ width: 256, height: 256, colorType: 6 }));

  it('keeps a version of the team’s own logo for dark backgrounds, and audits it', async () => {
    const { db, ana, bravo } = league();
    const assets = fakeAssetStore();
    await setTeamLogo(db, assets, ana, 2, png(), NOW);
    expect(await setTeamDarkLogo(db, assets, ana, 2, png(), NOW)).toEqual({ ok: true });
    const dark = bravo()?.logoDarkKey ?? '';
    expect(dark).toMatch(/^logos\/bravo-dark-[0-9a-f]{8}\.png$/);
    expect(assets.files[dark]).toBeDefined();
    expect(darkLogoFor(db, bravo()?.logoKey ?? '')).toBe(dark);
    const audit = db
      .select()
      .from(schema.auditLog)
      .where(eq(schema.auditLog.action, 'team.logo_dark'))
      .all();
    expect(audit).toMatchObject([
      { beforeJson: { logoDarkKey: null }, afterJson: { logoDarkKey: dark } },
    ]);
  });

  it('removes it', async () => {
    const { db, ana, bravo } = league();
    await setTeamLogo(db, fakeAssetStore(), ana, 2, png(), NOW);
    await setTeamDarkLogo(db, fakeAssetStore(), ana, 2, png(), NOW);
    expect(await setTeamDarkLogo(db, fakeAssetStore(), ana, 2, null, NOW)).toEqual({ ok: true });
    expect(bravo()?.logoDarkKey).toBeNull();
  });

  it('needs a logo of the team’s own: without one, it shows its club’s', async () => {
    const { db, ana, bravo } = league();
    expect(await setTeamDarkLogo(db, fakeAssetStore(), ana, 2, png(), NOW)).toEqual({
      ok: false,
      error: 'no_own_logo',
    });
    expect(bravo()?.logoDarkKey).toBeNull();
  });

  it('goes when the logo changes or goes back to the club’s: it was a version of the old one', async () => {
    const { db, ana, bravo } = league();
    await setTeamLogo(db, fakeAssetStore(), ana, 2, png(), NOW);
    await setTeamDarkLogo(db, fakeAssetStore(), ana, 2, png(), NOW);
    const other = new Uint8Array(pngForTests({ width: 256, height: 128, colorType: 6 }));
    await setTeamLogo(db, fakeAssetStore(), ana, 2, other, NOW);
    expect(bravo()?.logoDarkKey).toBeNull();
    await setTeamDarkLogo(db, fakeAssetStore(), ana, 2, png(), NOW);
    await setTeamLogo(db, fakeAssetStore(), ana, 2, null, NOW);
    expect(bravo()?.logoDarkKey).toBeNull();
  });

  it('refuses a coach, and a file that is no transparent PNG', async () => {
    const { db, ana, bravo } = league();
    await setTeamLogo(db, fakeAssetStore(), ana, 2, png(), NOW);
    const chloe = { playerId: playerOf(db, CHLOE.id), staff: false };
    expect(await setTeamDarkLogo(db, fakeAssetStore(), chloe, 2, png(), NOW)).toEqual({
      ok: false,
      error: 'not_allowed',
    });
    const opaque = new Uint8Array(pngForTests({ width: 256, height: 256, colorType: 2 }));
    expect(await setTeamDarkLogo(db, fakeAssetStore(), ana, 2, opaque, NOW)).toEqual({
      ok: false,
      error: 'logo_not_transparent',
    });
    expect(bravo()?.logoDarkKey).toBeNull();
  });
});

describe('updateTeamProfile', () => {
  it('keeps a few lines about the team and where it streams, and audits them', () => {
    const { db, ana, bravo } = league();
    const reply = updateTeamProfile(
      db,
      ana,
      2,
      {
        description: ' Fondée en 2024.\r\nBasée à Lyon. ',
        canStream: true,
        streamUrl: 'https://twitch.tv/bravo',
      },
      NOW,
    );
    expect(reply).toEqual({ ok: true });
    expect(bravo()).toMatchObject({
      description: 'Fondée en 2024.\nBasée à Lyon.',
      canStream: true,
      streamUrl: 'https://twitch.tv/bravo',
    });
    expect(
      db.select().from(schema.auditLog).where(eq(schema.auditLog.action, 'team.profile')).all(),
    ).toHaveLength(1);
    updateTeamProfile(db, ana, 2, { description: '  ', canStream: false, streamUrl: '' }, NOW);
    expect(bravo()).toMatchObject({ description: null, canStream: false, streamUrl: null });
  });

  it('keeps the team’s own accounts, which a form without them leaves alone', () => {
    const { db, ana, bravo } = league();
    const profile = { description: '', canStream: false, streamUrl: '' };
    const handles = { x: '@BravoR6', instagram: '', bluesky: '' };
    expect(updateTeamProfile(db, ana, 2, { ...profile, handles }, NOW)).toEqual({ ok: true });
    const links = [{ label: 'x.com', url: 'https://x.com/BravoR6' }];
    expect(bravo()?.socialsJson).toEqual(links);
    updateTeamProfile(db, ana, 2, profile, NOW);
    expect(bravo()?.socialsJson).toEqual(links);
    expect(
      updateTeamProfile(db, ana, 2, { ...profile, handles: { ...handles, x: 'a b' } }, NOW),
    ).toEqual({
      ok: false,
      error: 'invalid',
      errors: [{ field: 'handles.x', error: 'invalid_handle' }],
    });
    updateTeamProfile(db, ana, 2, { ...profile, handles: { ...handles, x: '' } }, NOW);
    expect(bravo()?.socialsJson).toEqual([]);
  });

  it('refuses a long text, a link that is not a web address, and a coach', () => {
    const { db, ana, bravo } = league();
    const reply = updateTeamProfile(
      db,
      ana,
      2,
      { description: 'x'.repeat(501), canStream: true, streamUrl: 'javascript:alert(1)' },
      NOW,
    );
    expect(reply).toEqual({
      ok: false,
      error: 'invalid',
      errors: [
        { field: 'description', error: 'description_too_long' },
        { field: 'streamUrl', error: 'invalid_stream_url' },
      ],
    });
    const chloe = { playerId: playerOf(db, CHLOE.id), staff: false };
    const profile = { description: 'Hi', canStream: false, streamUrl: '' };
    expect(updateTeamProfile(db, chloe, 2, profile, NOW)).toEqual({
      ok: false,
      error: 'not_allowed',
    });
    expect(bravo()?.description).toBeNull();
  });
});
