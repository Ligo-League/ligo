import { describe, expect, it } from 'vitest';
import { leagueDatabase, TEST_GUILD, TEST_STAFF_ROLE } from '../../testing.ts';
import { fakeAutocomplete, fakeContext, fakeInteraction } from '../testing.ts';
import { handoverCommand, rosterAddCommand, rosterRemoveCommand } from './handover.ts';

// The temporary commands of Season 3's handover (maintainer, 1 December 2026): staff give a team
// and its club to its owner, who then adds the team's players. Removed for Season 4.

const STAFF = {
  guildId: TEST_GUILD,
  user: { id: '222222222222222222', displayName: 'Léa Staff' },
  memberRoleIds: [TEST_STAFF_ROLE],
};
const ANA = { id: '700000000000000001', displayName: 'Ana' };

describe('/handover and /roster-add', () => {
  it('lets staff hand a team over, then its owner add a player', async () => {
    const db = leagueDatabase();
    const context = fakeContext({ db });
    const handover = fakeInteraction('handover', {
      ...STAFF,
      options: { team: 1, owner: { user: ANA } },
    });
    await handoverCommand.execute(handover, context);
    expect(handover.replies).toEqual([
      {
        content: 'Ana est maintenant propriétaire de Alpha Esport et de son club.',
        ephemeral: true,
      },
    ]);

    const add = fakeInteraction('roster-add', {
      guildId: TEST_GUILD,
      user: ANA,
      options: {
        team: 1,
        player: { user: { id: '710000000000000001', displayName: 'P1' } },
        role: 'player',
      },
    });
    await rosterAddCommand.execute(add, context);
    expect(add.replies).toEqual([
      { content: "P1 est ajouté à l'effectif de Alpha Esport (titulaire).", ephemeral: true },
    ]);
  });

  it('lets staff take back a player added by mistake with /roster-remove', async () => {
    const db = leagueDatabase();
    const context = fakeContext({ db });
    const P1 = { id: '710000000000000001', displayName: 'P1' };
    await rosterAddCommand.execute(
      fakeInteraction('roster-add', {
        ...STAFF,
        options: { team: 1, player: { user: P1 }, role: 'player' },
      }),
      context,
    );
    const remove = () =>
      fakeInteraction('roster-remove', { ...STAFF, options: { team: 1, player: { user: P1 } } });
    const first = remove();
    await rosterRemoveCommand.execute(first, context);
    expect(first.replies).toEqual([
      {
        content: "P1 est retiré de l'effectif de Alpha Esport pour la saison et de ses joueurs.",
        ephemeral: true,
      },
    ]);
    const again = remove();
    await rosterRemoveCommand.execute(again, context);
    expect(again.replies[0]?.content).toBe("Ce joueur n'est pas dans l'effectif de cette équipe.");
  });

  it('refuses /handover to who is not staff, and /roster-add to who is not an official', async () => {
    const db = leagueDatabase();
    const context = fakeContext({ db });
    const handover = fakeInteraction('handover', {
      guildId: TEST_GUILD,
      user: ANA,
      options: { team: 1, owner: { user: ANA } },
    });
    await handoverCommand.execute(handover, context);
    expect(handover.replies[0]?.content).toBe('Cette commande est réservée au staff de la ligue.');
    const add = fakeInteraction('roster-add', {
      guildId: TEST_GUILD,
      user: ANA,
      options: { team: 1, player: { user: ANA }, role: 'sub' },
    });
    await rosterAddCommand.execute(add, context);
    expect(add.replies[0]?.content).toContain('Seuls les responsables');
  });

  it('suggests every team to staff, and only their own to an owner', async () => {
    const db = leagueDatabase();
    const context = fakeContext({ db });
    const staff = fakeAutocomplete('handover', { name: 'team', value: '' }, STAFF);
    await handoverCommand.autocomplete?.(staff, context);
    expect(staff.responses[0]?.length).toBeGreaterThan(1);
    const owner = fakeAutocomplete(
      'roster-add',
      { name: 'team', value: '' },
      {
        guildId: TEST_GUILD,
        user: ANA,
      },
    );
    await rosterAddCommand.autocomplete?.(owner, context);
    expect(owner.responses[0]).toEqual([]);
  });
});
