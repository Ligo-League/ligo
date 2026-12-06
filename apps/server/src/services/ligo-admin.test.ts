import { afterEach, describe, expect, it } from 'vitest';
import { leagueDatabase } from '../testing.ts';
import {
  isLigoAdmin,
  isLigoAdminPlayer,
  ligoAdminPlayerIds,
  ownsOrg,
  setLigoAdmins,
} from './ligo-admin.ts';
import { ensurePlayer } from './players.ts';

// The Ligo admin (M-57): read from the server's configuration only.

const ADMIN = '900000000000000001';
const OWNER = '900000000000000002';
const SOMEONE = '900000000000000003';

afterEach(() => {
  setLigoAdmins([]);
});

describe('the Ligo admin', () => {
  it('is nobody until the server names someone', () => {
    expect(isLigoAdmin(ADMIN)).toBe(false);
    setLigoAdmins([ADMIN]);
    expect(isLigoAdmin(ADMIN)).toBe(true);
    expect(isLigoAdmin(SOMEONE)).toBe(false);
    expect(isLigoAdmin(null)).toBe(false);
  });

  it('owns every organisation, as its stored owner does', () => {
    const org = { ownerDiscordUserId: OWNER };
    setLigoAdmins([ADMIN]);
    expect(ownsOrg(org, OWNER)).toBe(true);
    expect(ownsOrg(org, ADMIN)).toBe(true);
    expect(ownsOrg(org, SOMEONE)).toBe(false);
    expect(ownsOrg({ ownerDiscordUserId: null }, null)).toBe(false);
  });

  it('is found by player, for the team checks and the audit log', () => {
    const db = leagueDatabase();
    const admin = ensurePlayer(db, { orgId: 1, discordUserId: ADMIN, displayName: 'Admin' }, 1);
    const other = ensurePlayer(db, { orgId: 1, discordUserId: SOMEONE, displayName: 'P' }, 1);
    expect(isLigoAdminPlayer(db, admin.id)).toBe(false);
    expect(ligoAdminPlayerIds(db)).toEqual([]);
    setLigoAdmins([ADMIN]);
    expect(isLigoAdminPlayer(db, admin.id)).toBe(true);
    expect(isLigoAdminPlayer(db, other.id)).toBe(false);
    expect(ligoAdminPlayerIds(db)).toEqual([admin.id]);
  });
});
