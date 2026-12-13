import { discordSettingsSchema, type GuildSnapshot } from '@ligo/core';
import { schema, type Db } from '@ligo/db';
import { and, eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { fakeGateway } from '../discord/testing.ts';
import {
  cupMatchDatabase,
  leagueDatabase,
  mercatoLineups,
  rosterPlayerForTests,
  TEST_GUILD,
  TEST_STAFF_ROLE,
} from '../testing.ts';
import { desiredLeagueRoles, leagueRoleHolders, roleSeasonOf } from './league-roles.ts';
import { ensurePlayer } from './players.ts';
import { syncLeague } from './reconciler.ts';
import { linkTeamRole, teamRoleChoices } from './team-roles.ts';

// League roles (M-69, maintainer, 12 December 2026): a role per division, the cup's, the
// captains', the owners' and the team staff's, held by the people of the current season's teams.
// Ligue 1: Alpha (P1 to P6, P1 captain), Bravo (P9, captain), Charlie; Ligue 2: Xray, Yankee.

const NOW = 1_800_000_000_000;
const settings = discordSettingsSchema.parse({ manage: true });
/** P n's Discord ID, as `rosterPlayerForTests` makes it. */
const discordOf = (n: number) => `71000000000000000${String(n)}`.slice(-18);
const ALPHA = [1, 2, 3, 4, 5, 6].map(discordOf);
const CASTER_ID = '720000000000000099';
const CASTER_ROLE_ID = '800000000000000077';

const teamOf = (db: Db, tag: string) =>
  db.select().from(schema.team).where(eq(schema.team.tag, tag)).get() ?? { id: 0, clubId: 0 };

function setUp(db: Db = leagueDatabase()) {
  mercatoLineups(db);
  const roles = () => desiredLeagueRoles(db, 1, settings, NOW);
  const membersOf = (key: string) => roles().find((role) => role.key === key)?.members;
  const official = (name: string, discordUserId: string) =>
    ensurePlayer(db, { orgId: 1, discordUserId, displayName: name }, 0).id;
  return { db, roles, membersOf, official };
}

describe('desiredLeagueRoles', () => {
  it('uses active commentator accreditations for the caster holders', () => {
    const { db } = setUp();
    const caster = ensurePlayer(
      db,
      { orgId: 1, discordUserId: CASTER_ID, displayName: 'Caster' },
      0,
    );
    const grantor = ensurePlayer(
      db,
      { orgId: 1, discordUserId: '720000000000000098', displayName: 'Staff' },
      0,
    );
    db.insert(schema.accreditation)
      .values({
        competitionId: 1,
        playerId: caster.id,
        kind: 'commentator',
        grantedBy: grantor.id,
        grantedAt: NOW,
      })
      .run();
    expect(leagueRoleHolders(db, 1, NOW).caster).toEqual([CASTER_ID]);

    db.update(schema.accreditation)
      .set({ revokedAt: NOW + 1 })
      .where(eq(schema.accreditation.playerId, caster.id))
      .run();
    expect(leagueRoleHolders(db, 1, NOW + 1).caster).toEqual([]);
  });

  it('wants LFR’s roles, the divisions’ named after them, held by the season’s people', () => {
    const { roles } = setUp();
    expect(roles()).toEqual([
      {
        kind: 'league_role',
        key: 'division:1',
        name: 'Équipes Ligue 1',
        color: 0x3498db,
        mentionable: true,
        members: [...ALPHA, discordOf(9)].sort(),
      },
      {
        kind: 'league_role',
        key: 'division:2',
        name: 'Équipes Ligue 2',
        color: 0x607d8b,
        mentionable: true,
        members: [],
      },
      // No cup in this season: no cup role.
      {
        kind: 'league_role',
        key: 'captain',
        name: 'Capitaines',
        color: 0x1abc9c,
        mentionable: true,
        members: [discordOf(1), discordOf(9)],
      },
      {
        kind: 'league_role',
        key: 'owner',
        name: 'Propriétaires',
        color: 0x9b59b6,
        mentionable: true,
        members: [],
      },
      {
        kind: 'league_role',
        key: 'team_staff',
        name: 'Staff Équipe',
        color: 0xffffff,
        mentionable: true,
        members: [],
      },
    ]);
  });

  it('gives owners theirs, every official the team staff’s, and both their division’s', () => {
    const { db, membersOf, official } = setUp();
    const charlie = teamOf(db, 'CHA');
    const owner = official('Olga', '720000000000000002');
    const clubManager = official('Marc', '720000000000000004');
    const coach = official('Corentin', '720000000000000005');
    const gone = official('Gaston', '720000000000000006');
    db.insert(schema.clubStaff)
      .values([
        { clubId: charlie.clubId, playerId: owner, role: 'owner', since: 0 },
        { clubId: charlie.clubId, playerId: clubManager, role: 'manager', since: 0 },
        { clubId: charlie.clubId, playerId: gone, role: 'owner', since: 0, until: 5 },
      ])
      .run();
    db.insert(schema.teamStaff)
      .values({ teamId: charlie.id, playerId: coach, role: 'coach', since: 0 })
      .run();
    expect(membersOf('owner')).toEqual(['720000000000000002']);
    expect(membersOf('team_staff')).toEqual([
      '720000000000000002',
      '720000000000000004',
      '720000000000000005',
    ]);
    expect(membersOf('division:1')).toEqual(
      [
        ...ALPHA,
        discordOf(9),
        '720000000000000002',
        '720000000000000004',
        '720000000000000005',
      ].sort(),
    );
    expect(membersOf('captain')).toEqual([discordOf(1), discordOf(9)]);
  });

  it('takes them from a team that left the season, and from a player who left the lineup', () => {
    const { db, membersOf } = setUp();
    db.update(schema.slot)
      .set({ status: 'withdrawn' })
      .where(eq(schema.slot.teamId, teamOf(db, 'BRV').id))
      .run();
    const p1 = db
      .select()
      .from(schema.player)
      .where(eq(schema.player.discordUserId, discordOf(1)))
      .get();
    db.update(schema.rosterEntry)
      .set({ validTo: NOW - 1 })
      .where(eq(schema.rosterEntry.playerId, p1?.id ?? 0))
      .run();
    expect(membersOf('division:1')).toEqual(ALPHA.slice(1));
    expect(membersOf('captain')).toEqual([]);
  });

  it('gives the cup’s to its teams, an invited one included, and empties it once the cup is over', () => {
    const { db, id } = cupMatchDatabase();
    const { membersOf } = setUp(db);
    // Yankee leaves the season, and is invited to the cup in its seed: its roster plays for it.
    const yankee = teamOf(db, 'YAN');
    db.update(schema.slot)
      .set({ status: 'withdrawn' })
      .where(eq(schema.slot.teamId, yankee.id))
      .run();
    const stageId =
      db.select().from(schema.match).where(eq(schema.match.id, id)).get()?.stageId ?? 0;
    const entry = db
      .select({ id: schema.stageEntry.id })
      .from(schema.stageEntry)
      .innerJoin(schema.slot, eq(schema.stageEntry.slotId, schema.slot.id))
      .where(and(eq(schema.slot.teamId, yankee.id), eq(schema.stageEntry.stageId, stageId)))
      .get();
    db.update(schema.stageEntry)
      .set({ slotId: null, teamId: yankee.id })
      .where(eq(schema.stageEntry.id, entry?.id ?? 0))
      .run();
    rosterPlayerForTests(db, yankee.id, 7);
    expect(membersOf('cup')).toEqual([...ALPHA, discordOf(7), discordOf(9)].sort());
    expect(membersOf('division:2')).toEqual([]);

    db.update(schema.match)
      .set({ status: 'validated' })
      .where(eq(schema.match.stageId, stageId))
      .run();
    expect(membersOf('cup')).toEqual([]);
  });

  it('follows the season that has left registration, then the next once it is closed', () => {
    const { db, membersOf } = setUp();
    const first = db.select().from(schema.season).get();
    if (!first) throw new Error('set up');
    const next = db
      .insert(schema.season)
      .values({
        competitionId: 1,
        name: 'Saison 4',
        startsOn: '2027-01-11',
        endsOn: '2027-03-21',
        status: 'registration',
        settingsJson: first.settingsJson,
      })
      .returning()
      .get();
    expect(roleSeasonOf(db, 1)?.name).not.toBe('Saison 4');
    expect(membersOf('captain')).toEqual([discordOf(1), discordOf(9)]);
    db.update(schema.season).set({ status: 'closed' }).where(eq(schema.season.id, 1)).run();
    expect(roleSeasonOf(db, 1)?.id).toBe(next.id);
    expect(membersOf('captain')).toEqual([]);
    expect(membersOf('division:1')).toBeUndefined();
  });

  it('leaves out the roles the league turns off', () => {
    const { db } = setUp();
    const off = discordSettingsSchema.parse({
      manage: true,
      league_roles: { division: { on: false }, captain: { on: false } },
    });
    expect(desiredLeagueRoles(db, 1, off, NOW).map((role) => role.key)).toEqual([
      'owner',
      'team_staff',
    ]);
  });
});

describe('league roles on the server', () => {
  function server() {
    const db = leagueDatabase();
    mercatoLineups(db);
    const row = db.select().from(schema.competition).get();
    if (!row) throw new Error('set up');
    db.update(schema.competition)
      .set({ rulesetJson: { ...row.rulesetJson, discord: settings } })
      .run();
    const gateway = fakeGateway();
    const snapshot: GuildSnapshot = {
      everyoneId: TEST_GUILD,
      roles: [
        { id: TEST_GUILD, name: '@everyone', color: null, mentionable: false },
        { id: TEST_STAFF_ROLE, name: 'Staff', color: null, mentionable: false },
      ],
      categories: [],
      channels: [],
      members: [1, 9].map((n) => ({
        id: discordOf(n),
        displayName: `P${String(n)}`,
        bot: false,
        roleIds: [],
      })),
    };
    gateway.snapshots.set(TEST_GUILD, snapshot);
    return { db, gateway };
  }
  const sync = (db: Db, gateway: ReturnType<typeof fakeGateway>) =>
    syncLeague(db, gateway, 1, { dryRun: false, now: NOW, actorPlayerId: null });

  it('are made by the sync with the team roles, and stored under their own kind', async () => {
    const { db, gateway } = server();
    const reply = await sync(db, gateway);
    if (!reply.ok) throw new Error(reply.error);
    expect(reply.failures).toEqual([]);
    const stored = db
      .select({ kind: schema.discordObject.kind, key: schema.discordObject.key })
      .from(schema.discordObject)
      .where(eq(schema.discordObject.kind, 'league_role'))
      .all()
      .map((row) => row.key)
      .sort();
    expect(stored).toEqual(['captain', 'division:1', 'division:2', 'owner', 'team_staff']);
    const again = await sync(db, gateway);
    expect(again.ok && again.operations).toEqual([]);
  });

  it('syncs the caster role from active accreditations without touching other member roles', async () => {
    const { db, gateway } = server();
    const row = db.select().from(schema.competition).get();
    if (!row) throw new Error('set up');
    const casterSettings = discordSettingsSchema.parse({
      manage: true,
      team_roles_remove_members: false,
      league_roles: { caster: { on: true, name: 'Castors LFR', color: null } },
    });
    db.update(schema.competition)
      .set({ rulesetJson: { ...row.rulesetJson, discord: casterSettings } })
      .run();
    const caster = ensurePlayer(
      db,
      { orgId: 1, discordUserId: CASTER_ID, displayName: 'Caster' },
      0,
    );
    const grantor = ensurePlayer(
      db,
      { orgId: 1, discordUserId: '720000000000000098', displayName: 'Staff' },
      0,
    );
    db.insert(schema.accreditation)
      .values({
        competitionId: 1,
        playerId: caster.id,
        kind: 'commentator',
        grantedBy: grantor.id,
        grantedAt: NOW,
      })
      .run();
    const guild = gateway.snapshots.get(TEST_GUILD);
    if (!guild) throw new Error('missing test guild');
    guild.roles.push({ id: CASTER_ROLE_ID, name: 'Manual role', color: null, mentionable: false });
    guild.members.push({
      id: CASTER_ID,
      displayName: 'Caster',
      bot: false,
      roleIds: [CASTER_ROLE_ID],
    });

    const first = await sync(db, gateway);
    if (!first.ok) throw new Error(first.error);
    const stored = db
      .select()
      .from(schema.discordObject)
      .where(
        and(eq(schema.discordObject.kind, 'league_role'), eq(schema.discordObject.key, 'caster')),
      )
      .get();
    if (!stored) throw new Error('caster role was not stored');
    let updated = gateway.snapshots
      .get(TEST_GUILD)
      ?.members.find((member) => member.id === CASTER_ID);
    expect(updated?.roleIds).toContain(stored.discordId);
    expect(updated?.roleIds).toContain(CASTER_ROLE_ID);

    db.update(schema.accreditation)
      .set({ revokedAt: NOW + 1 })
      .where(eq(schema.accreditation.id, db.select().from(schema.accreditation).get()?.id ?? 0))
      .run();
    const second = await syncLeague(db, gateway, 1, {
      dryRun: false,
      now: NOW + 1,
      actorPlayerId: null,
    });
    if (!second.ok) throw new Error(second.error);
    updated = gateway.snapshots.get(TEST_GUILD)?.members.find((member) => member.id === CASTER_ID);
    expect(updated?.roleIds).not.toContain(stored.discordId);
    expect(updated?.roleIds).toContain(CASTER_ROLE_ID);
  });

  it('can never be linked to a team', async () => {
    const { db, gateway } = server();
    await sync(db, gateway);
    const captains =
      db.select().from(schema.discordObject).where(eq(schema.discordObject.key, 'captain')).get()
        ?.discordId ?? '';
    const choices = await teamRoleChoices(db, gateway, 1);
    expect(choices.ok && choices.linkable.map((role) => role.id)).not.toContain(captains);
    expect(
      await linkTeamRole(db, gateway, {
        competitionId: 1,
        teamId: teamOf(db, 'CHA').id,
        roleId: captains,
        actorPlayerId: 1,
        now: NOW,
      }),
    ).toEqual({ ok: false, error: 'reserved_role' });
  });
});
