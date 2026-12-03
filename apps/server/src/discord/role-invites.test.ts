import type { GuildSnapshot } from '@ligo/core';
import { schema } from '@ligo/db';
import { and, eq, isNull } from 'drizzle-orm';
import { describe, expect, it, vi } from 'vitest';
import { ensurePlayer } from '../services/players.ts';
import { linkTeamRole } from '../services/team-roles.ts';
import { leagueDatabase, TEST_GUILD, TEST_STAFF_ROLE } from '../testing.ts';
import { buttons } from './buttons/index.ts';
import { routeButton } from './router.ts';
import { fakeButton, fakeContext, fakeGateway } from './testing.ts';

// TEMPORARY, Season 3 only (M-52, maintainer, 1 December 2026): invitations for the holders of a
// linked team role. The bot no longer sends them a direct message (maintainer, 3 December 2026:
// about a hundred at once got it reported for spam); the buttons of those already sent still
// answer. Alpha's hand-made role is held by Nina, Noah and Zoé.

const NOW = 1_800_000_000_000;
const HAND_MADE = '800000000000000500';
const NINA = { id: '730000000000000001', displayName: 'Nina' };
const NOAH = { id: '730000000000000002', displayName: 'Noah' };
const ZOE = { id: '730000000000000003', displayName: 'Zoé' };
const logger = { error: vi.fn() };

async function linked() {
  const db = leagueDatabase();
  const gateway = fakeGateway();
  const server: GuildSnapshot = {
    everyoneId: TEST_GUILD,
    roles: [
      { id: TEST_GUILD, name: '@everyone', color: null, mentionable: false },
      { id: TEST_STAFF_ROLE, name: 'Staff', color: null, mentionable: false },
      { id: HAND_MADE, name: '⚔️ Alpha', color: null, mentionable: false },
    ],
    categories: [],
    channels: [],
    members: [NINA, NOAH, ZOE].map((who) => ({ ...who, bot: false, roleIds: [HAND_MADE] })),
  };
  gateway.snapshots.set(TEST_GUILD, server);
  const lea = ensurePlayer(
    db,
    { orgId: 1, discordUserId: '222222222222222222', displayName: 'Léa' },
    0,
  );
  const reply = await linkTeamRole(db, gateway, {
    competitionId: 1,
    teamId: 1,
    actorPlayerId: lea.id,
    now: NOW,
    roleId: HAND_MADE,
  });
  if (!reply.ok) throw new Error(reply.error);
  const context = fakeContext({ db, gateway, now: () => NOW + 1 });
  const inviteOf = (discordUserId: string) => {
    const found = db
      .select()
      .from(schema.roleInvite)
      .where(eq(schema.roleInvite.discordUserId, discordUserId))
      .get();
    if (!found) throw new Error('no invitation');
    return found;
  };
  const click = async (
    action: string,
    inviteId: number,
    who: { id: string; displayName: string },
  ) => {
    const interaction = fakeButton(`${action}:${String(inviteId)}:0`, { guildId: null, user: who });
    await routeButton(buttons, interaction, context, logger);
    return interaction;
  };
  return { db, gateway, context, inviteOf, click };
}

describe('the invitations', () => {
  it('are recorded for each holder, with no direct message sent', async () => {
    const { gateway, inviteOf } = await linked();
    for (const who of [NINA, NOAH, ZOE]) {
      expect(inviteOf(who.id)).toMatchObject({ status: 'pending', dmStatus: null });
    }
    expect(gateway.direct).toEqual([]);
  });
});

describe('the buttons under it', () => {
  it('Accept puts the clicker in the lineup and replaces the message', async () => {
    const { db, inviteOf, click } = await linked();
    const clicked = await click('role-invite-accept', inviteOf(NINA.id).id, NINA);
    expect(clicked.updates).toHaveLength(1);
    expect(clicked.updates[0]?.content).toContain('Tu as rejoint **Alpha Esport**');
    expect(clicked.updates[0]?.buttons ?? []).toEqual([]);
    const entry = db
      .select({ role: schema.rosterEntry.role })
      .from(schema.rosterEntry)
      .innerJoin(schema.player, eq(schema.rosterEntry.playerId, schema.player.id))
      .where(and(eq(schema.player.discordUserId, NINA.id), isNull(schema.rosterEntry.validTo)))
      .get();
    expect(entry).toEqual({ role: 'player' });
  });

  it('Decline answers for the clicker, and a click on someone else’s does nothing', async () => {
    const { inviteOf, click } = await linked();
    const stolen = await click('role-invite-accept', inviteOf(NINA.id).id, NOAH);
    expect(stolen.replies).toEqual([
      { content: "Cette invitation n'existe pas.", ephemeral: true },
    ]);
    expect(inviteOf(NINA.id).status).toBe('pending');
    const declined = await click('role-invite-decline', inviteOf(NOAH.id).id, NOAH);
    expect(declined.updates[0]?.content).toContain("Tu as refusé l'invitation de **Alpha Esport**");
    const again = await click('role-invite-accept', inviteOf(NOAH.id).id, NOAH);
    expect(again.replies[0]?.content).toBe('Cette invitation a déjà une réponse.');
  });
});
