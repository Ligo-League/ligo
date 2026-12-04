import { rulesetSchema } from '@ligo/core';
import { schema, type Db } from '@ligo/db';
import { and, eq, isNull } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { leagueDatabase, mercatoLineups, TEST_GUILD, TEST_STAFF_ROLE } from '../testing.ts';
import { competitionRules, updateCompetitionRules } from './admin-rules.ts';
import { saveGameProfile } from './game-profile.ts';
import { inviteToken } from './invites.ts';
import { setNationality, setStatsConsent } from './me.ts';
import type { Actor } from './permissions.ts';
import { ensurePlayer } from './players.ts';
import { joinRoster, removeFromRoster, rosterInviteFor, rosterJoinView } from './rosters.ts';
import { setTeamOwner } from './team-staff.ts';

// A league without mercato (maintainer, 4 December 2026): while a roster plays a season under
// way, its own list is its lineup. Alpha (team 1) has P1 to P5 starting, P1 captain, P6 a
// substitute, P7 and P8 on its list only, as `mercatoLineups` sets them; P9 plays for Bravo.

const SECRET = 'x'.repeat(40);
const NOW = 1_800_000_000_000;
const OWNER = { id: '700000000000000001', displayName: 'Owner' };
const STAFF: Actor = {
  guildId: TEST_GUILD,
  user: { id: '222222222222222222', displayName: 'Léa Staff' },
  memberRoleIds: [TEST_STAFF_ROLE],
};

function setMode(db: Db, mode: 'open' | 'windows' | 'none', minAge: number | null = null) {
  const row = db.select().from(schema.competition).get();
  if (!row) throw new Error('No competition in the test league');
  const ruleset = rulesetSchema.parse(row.rulesetJson);
  db.update(schema.competition)
    .set({
      rulesetJson: {
        ...ruleset,
        mercato: { ...ruleset.mercato, mode },
        registration: { ...ruleset.registration, min_age: minAge },
      },
    })
    .run();
}

function league(mode: 'open' | 'none' = 'none') {
  const db = leagueDatabase();
  const ids = mercatoLineups(db);
  setTeamOwner(db, STAFF, { teamId: 1, member: OWNER }, 1);
  const owner =
    db.select().from(schema.player).where(eq(schema.player.discordUserId, OWNER.id)).get()?.id ?? 0;
  setMode(db, mode);
  const seasonId =
    db.select().from(schema.season).where(eq(schema.season.status, 'active')).get()?.id ?? 0;
  const p = (n: number) => ids[n - 1] ?? 0;
  /** A new player with their own account and nationality, on no list. */
  const newcomer = (n: number) => {
    const id = ensurePlayer(
      db,
      { orgId: 1, discordUserId: `72000000000000000${String(n)}`.slice(-18), displayName: `N${n}` },
      1,
    ).id;
    saveGameProfile(db, id, { ubisoftName: `New${String(n)}`, profileId: null, rank: 'gold' }, 1);
    setNationality(db, id, 'FR', 1);
    setStatsConsent(db, id, true, 1);
    return id;
  };
  const invite = rosterInviteFor(db, { playerId: owner }, 1, { renew: false }, NOW);
  if (!invite.ok) throw new Error(invite.error);
  const link = {
    inviteId: invite.invite.id,
    token: inviteToken(SECRET, invite.invite, 'roster'),
    secret: SECRET,
  };
  /** The roster's lineup now: player, role and captain. */
  const lineup = (teamId = 1) =>
    db
      .select({
        playerId: schema.rosterEntry.playerId,
        role: schema.rosterEntry.role,
        captain: schema.rosterEntry.captain,
      })
      .from(schema.rosterEntry)
      .where(
        and(
          eq(schema.rosterEntry.seasonId, seasonId),
          eq(schema.rosterEntry.teamId, teamId),
          isNull(schema.rosterEntry.validTo),
        ),
      )
      .all();
  const listed = (teamId = 1) =>
    db
      .select({ playerId: schema.rosterPlayer.playerId })
      .from(schema.rosterPlayer)
      .where(and(eq(schema.rosterPlayer.teamId, teamId), isNull(schema.rosterPlayer.leftAt)))
      .all()
      .map((row) => row.playerId);
  const audits = (action: string) =>
    db.select().from(schema.auditLog).where(eq(schema.auditLog.action, action)).all();
  return { db, owner, p, newcomer, link, lineup, listed, audits };
}

describe('joining a roster, in a league without mercato', () => {
  it('brings the player into the season’s lineup as a substitute, at once, audited', () => {
    const { db, newcomer, link, lineup, audits } = league();
    const n1 = newcomer(1);
    expect(joinRoster(db, n1, link, NOW)).toMatchObject({ ok: true });
    expect(lineup()).toContainEqual({ playerId: n1, role: 'sub', captain: false });
    const entry = db
      .select()
      .from(schema.rosterEntry)
      .where(eq(schema.rosterEntry.playerId, n1))
      .get();
    expect(entry?.validFrom).toBe(NOW);
    expect(audits('lineup.join')).toHaveLength(1);
  });

  it('leaves the lineup alone where the league has a mercato', () => {
    const { db, newcomer, link, lineup } = league('open');
    const n1 = newcomer(1);
    expect(joinRoster(db, n1, link, NOW).ok).toBe(true);
    expect(lineup().map((row) => row.playerId)).not.toContain(n1);
  });

  it('refuses a player in another roster’s lineup of the season, who leaves it first', () => {
    const { db, p, link, listed } = league();
    // P9 plays for Bravo and was on Alpha's list: they leave Alpha's list, then try again.
    expect(removeFromRoster(db, { playerId: p(9) }, 1, p(9), NOW).ok).toBe(true);
    const view = rosterJoinView(db, p(9), link, NOW);
    expect(view).toMatchObject({ ok: true, verdict: { ok: false, error: 'in_other_lineup' } });
    expect(joinRoster(db, p(9), link, NOW)).toEqual({ ok: false, error: 'in_other_lineup' });
    expect(listed()).not.toContain(p(9));
  });

  it('asks for what the league asks of its players, such as a birth date', () => {
    const { db, newcomer, link } = league();
    setMode(db, 'none', 16);
    const view = rosterJoinView(db, newcomer(1), link, NOW);
    expect(view).toMatchObject({
      ok: true,
      verdict: { ok: false, error: 'incomplete_profile' },
      gaps: ['birth_date'],
    });
  });
});

describe('leaving a roster, in a league without mercato', () => {
  it('takes the player out of the lineup, whether they leave or a manager removes them', () => {
    const { db, owner, p, lineup, audits } = league();
    expect(removeFromRoster(db, { playerId: p(6) }, 1, p(6), NOW).ok).toBe(true);
    expect(removeFromRoster(db, { playerId: owner }, 1, p(2), NOW).ok).toBe(true);
    const left = lineup().map((row) => row.playerId);
    expect(left).not.toContain(p(6));
    expect(left).not.toContain(p(2));
    expect(audits('lineup.leave')).toHaveLength(2);
  });

  it('keeps the captain until the team names another', () => {
    const { db, owner, p, listed, lineup } = league();
    expect(removeFromRoster(db, { playerId: owner }, 1, p(1), NOW)).toEqual({
      ok: false,
      error: 'captain_leaving',
    });
    expect(listed()).toContain(p(1));
    expect(lineup()).toContainEqual({ playerId: p(1), role: 'player', captain: true });
  });
});

describe('turning the mercato off', () => {
  it('lines every roster’s list and lineup up, audited, and nobody loses their place', () => {
    const { db, p, lineup, listed, audits } = league('open');
    // A player staff put in Bravo's lineup, who never joined its list.
    const seasonId =
      db.select().from(schema.season).where(eq(schema.season.status, 'active')).get()?.id ?? 0;
    const added = ensurePlayer(
      db,
      { orgId: 1, discordUserId: '730000000000000001', displayName: 'Added' },
      1,
    ).id;
    db.insert(schema.rosterEntry)
      .values({ seasonId, teamId: 2, playerId: added, role: 'sub', captain: false, validFrom: 1 })
      .run();
    const owner = ensurePlayer(
      db,
      { orgId: 1, discordUserId: '994597181476569170', displayName: 'Org owner' },
      1,
    ).id;
    const user = { discordUserId: '994597181476569170', playerId: owner };
    const key = { orgSlug: 'mlb-group', compSlug: 'lfr', staffIds: [] as number[] };
    const view = competitionRules(db, user, key.orgSlug, key.compSlug, []);
    if (!view.ok) throw new Error(view.error);
    const form = { ...view.values, 'ruleset.mercato.mode': 'none' };
    expect(updateCompetitionRules(db, user, key, form, NOW)).toEqual({ ok: true });
    // Alpha's P7 and P8 were on its list only; P9 plays for Bravo and stays there.
    expect(lineup()).toEqual(
      expect.arrayContaining([
        { playerId: p(7), role: 'sub', captain: false },
        { playerId: p(8), role: 'sub', captain: false },
      ]),
    );
    expect(lineup().map((row) => row.playerId)).not.toContain(p(9));
    expect(listed(2)).toContain(added);
    expect(audits('lineup.align')).toHaveLength(2);
    // Saving again changes nothing more.
    expect(updateCompetitionRules(db, user, key, form, NOW + 1)).toEqual({ ok: true });
    expect(audits('lineup.align')).toHaveLength(2);
  });
});
