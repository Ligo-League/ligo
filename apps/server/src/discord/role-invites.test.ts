import type { GuildSnapshot } from '@ligo/core';
import { schema } from '@ligo/db';
import { and, eq, isNull } from 'drizzle-orm';
import { describe, expect, it, vi } from 'vitest';
import { ensurePlayer } from '../services/players.ts';
import { linkTeamRole } from '../services/team-roles.ts';
import { leagueDatabase, TEST_GUILD, TEST_STAFF_ROLE } from '../testing.ts';
import { buttons } from './buttons/index.ts';
import { sendRoleInvites } from './role-invite-posts.ts';
import { routeButton } from './router.ts';
import { fakeButton, fakeContext, fakeGateway } from './testing.ts';

// TEMPORARY, Season 3 only (M-52, maintainer, 1 December 2026): the bot's direct message to each
// holder of a linked team role, with Accept and Decline. Alpha's hand-made role is held by Nina,
// Noah and Zoé; Zoé's direct messages are closed.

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
  gateway.closedDms.add(ZOE.id);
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
  const waits: number[] = [];
  const send = () =>
    sendRoleInvites({ ...context, logger }, (ms) => {
      waits.push(ms);
      return Promise.resolve();
    });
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
  return { db, gateway, context, send, waits, inviteOf, click };
}

describe('the invitations’ direct messages', () => {
  it('go to each invited, a pause apart, with Accept and Decline', async () => {
    const { gateway, send, waits, inviteOf } = await linked();
    expect(await send()).toEqual({ sent: 2, failed: 1 });
    expect(gateway.direct.map((dm) => dm.userId)).toEqual([NINA.id, NOAH.id]);
    expect(waits).toEqual([1_000, 1_000]);
    const nina = gateway.direct[0]?.message;
    expect(nina?.content).toContain(
      "**Alpha Esport** t'invite dans son effectif de la saison comme titulaire",
    );
    expect(nina?.content).toContain('<http://localhost:3000/me#invites>');
    expect(nina?.buttons?.map((button) => button.customId)).toEqual([
      `role-invite-accept:${String(inviteOf(NINA.id).id)}:0`,
      `role-invite-decline:${String(inviteOf(NINA.id).id)}:0`,
    ]);
    expect(inviteOf(NINA.id).dmStatus).toBe('sent');
    // Zoé's are closed: recorded, so the team's page says to tell her.
    expect(inviteOf(ZOE.id).dmStatus).toBe('failed');
  });

  it('are sent once: a second run, even at the same time, sends nothing again', async () => {
    const { gateway, send } = await linked();
    const [first, second] = await Promise.all([send(), send()]);
    expect(first).toEqual({ sent: 2, failed: 1 });
    expect(second).toEqual({ sent: 0, failed: 0 });
    expect(await send()).toEqual({ sent: 0, failed: 0 });
    expect(gateway.direct).toHaveLength(2);
  });

  it('skip an invitation answered while waiting its turn', async () => {
    const { db, gateway, context, inviteOf } = await linked();
    // Noah declines on /me during the pause after Nina's message.
    const reply = await sendRoleInvites({ ...context, logger }, () => {
      db.update(schema.roleInvite)
        .set({ status: 'declined' })
        .where(eq(schema.roleInvite.id, inviteOf(NOAH.id).id))
        .run();
      return Promise.resolve();
    });
    expect(gateway.direct.map((dm) => dm.userId)).toEqual([NINA.id]);
    expect(reply).toEqual({ sent: 1, failed: 1 });
  });

  it('skip an invitation answered or cancelled before its turn', async () => {
    const { db, gateway, send, inviteOf } = await linked();
    db.update(schema.roleInvite)
      .set({ status: 'cancelled' })
      .where(eq(schema.roleInvite.id, inviteOf(NOAH.id).id))
      .run();
    await send();
    expect(gateway.direct.map((dm) => dm.userId)).toEqual([NINA.id]);
  });
});

describe('the buttons under it', () => {
  it('Accept puts the clicker in the lineup and replaces the message', async () => {
    const { db, send, inviteOf, click } = await linked();
    await send();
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
    const { send, inviteOf, click } = await linked();
    await send();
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
