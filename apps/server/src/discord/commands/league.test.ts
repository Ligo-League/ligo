import { schema } from '@ligo/db';
import { describe, expect, it } from 'vitest';
import { leagueDatabase, TEST_GUILD, TEST_STAFF_ROLE } from '../../testing.ts';
import {
  fakeAutocomplete,
  fakeContext,
  fakeGateway,
  fakeInteraction,
  type FakeInput,
} from '../testing.ts';
import { leagueCommand } from './league.ts';

const STAFF: FakeInput = {
  guildId: TEST_GUILD,
  user: { id: '222222222222222222', displayName: 'Léa Staff' },
  memberRoleIds: [TEST_STAFF_ROLE],
};
const QUEUE = '800000000000000001';
const RESULTS = '800000000000000002';
const L1_RESULTS = '800000000000000003';
const channel = (kind: string, id: string, who: FakeInput = STAFF): FakeInput => ({
  ...who,
  subcommand: 'channel',
  options: { kind, channel: { channel: { id } } },
});
// In leagueDatabase(), division 1 is Ligue 1 and division 2 is Ligue 2.
const divisionChannel = (division: number, id?: string): FakeInput => ({
  ...STAFF,
  subcommand: 'channel',
  options: { kind: 'results', division, ...(id ? { channel: { channel: { id } } } : {}) },
});

const OTHER_SERVER_CHANNEL = '800000000000000009';

function session() {
  const gateway = fakeGateway();
  // The league's server and its text channels: a channel is checked against them.
  gateway.guilds.set(TEST_GUILD, {
    name: 'LFR Staging',
    roles: [],
    managers: [],
    channels: [QUEUE, RESULTS, L1_RESULTS].map((id) => ({ id, name: id, category: null })),
  });
  const context = fakeContext({ db: leagueDatabase(), gateway });
  const run = async (input: FakeInput) => {
    const interaction = fakeInteraction('league', input);
    await leagueCommand.execute(interaction, context);
    return interaction.replies;
  };
  const stored = () => context.db.select().from(schema.leagueGuild).get();
  const divisions = () =>
    context.db
      .select({ name: schema.division.name, channel: schema.division.resultsChannelId })
      .from(schema.division)
      .all();
  return { run, gateway, stored, divisions, db: context.db, context };
}

describe('/league channel', () => {
  it('stores the staff queue channel after posting a notice in it', async () => {
    const { run, gateway, stored } = session();
    expect(await run(channel('staff_queue', QUEUE))).toEqual([
      {
        content: `Salon enregistré : File de validation du staff dans <#${QUEUE}>.`,
        ephemeral: true,
      },
    ]);
    expect(gateway.posted).toMatchObject([
      {
        channelId: QUEUE,
        message: {
          content:
            'Les résultats signalés par les équipes arriveront ici pour être validés par le staff.',
        },
      },
    ]);
    expect(stored()).toMatchObject({ alertsChannelId: QUEUE, resultsChannelId: null });
  });

  it('stores the results channel separately, and a later choice replaces it', async () => {
    const { run, stored } = session();
    await run(channel('staff_queue', QUEUE));
    await run(channel('results', RESULTS));
    expect(stored()).toMatchObject({ alertsChannelId: QUEUE, resultsChannelId: RESULTS });
    await run(channel('results', QUEUE));
    expect(stored()).toMatchObject({ alertsChannelId: QUEUE, resultsChannelId: QUEUE });
  });

  it('takes away the patch notes’ channel, the only one a league can do without', async () => {
    const { run, stored } = session();
    await run(channel('patch_notes', RESULTS));
    expect(stored()?.patchNotesChannelId).toBe(RESULTS);
    const without = (kind: string) => run({ ...STAFF, subcommand: 'channel', options: { kind } });
    expect(await without('patch_notes')).toEqual([
      { content: 'Plus rien ne sera publié pour : Notes de version.', ephemeral: true },
    ]);
    expect(stored()?.patchNotesChannelId).toBeNull();
    expect((await without('results'))[0]?.content).toBe('Choisis le salon à utiliser.');
  });

  it('audits each change with the channel before and after', async () => {
    const { run, db } = session();
    await run(channel('results', RESULTS));
    await run(channel('results', QUEUE));
    const entries = db
      .select()
      .from(schema.auditLog)
      .all()
      .filter((row) => row.action === 'league.channel.set');
    expect(entries).toMatchObject([
      {
        actorKind: 'user',
        entity: 'league_guild',
        entityId: TEST_GUILD,
        beforeJson: { kind: 'results', channelId: null },
        afterJson: { kind: 'results', channelId: RESULTS },
      },
      { beforeJson: { channelId: RESULTS }, afterJson: { channelId: QUEUE } },
    ]);
  });

  it('stores nothing when the bot cannot write in the channel', async () => {
    const { run, gateway, stored } = session();
    gateway.failing = true;
    expect((await run(channel('staff_queue', QUEUE)))[0]).toEqual({
      content:
        'Je ne peux pas écrire dans ce salon. Donne-moi « Voir le salon » et « Envoyer des messages », puis réessaie.',
      ephemeral: true,
    });
    expect(stored()).toMatchObject({ alertsChannelId: null });
  });

  it("refuses a channel that is not one of the league's server, before posting", async () => {
    const { run, gateway, stored } = session();
    expect((await run(channel('results', OTHER_SERVER_CHANNEL)))[0]?.content).toBe(
      "Ce salon n'est pas un salon textuel du serveur de la ligue.",
    );
    expect(gateway.posted).toEqual([]);
    expect(stored()).toMatchObject({ resultsChannelId: null });
  });

  it('refuses a member who is not league staff before posting anything', async () => {
    const { run, gateway, stored } = session();
    expect(await run(channel('staff_queue', QUEUE, { ...STAFF, memberRoleIds: [] }))).toEqual([
      { content: 'Cette commande est réservée au staff de la ligue.', ephemeral: true },
    ]);
    expect(gateway.posted).toEqual([]);
    expect(stored()).toMatchObject({ alertsChannelId: null });
  });

  it('answers an unknown kind as an unknown command, and asks for a missing channel', async () => {
    const { run } = session();
    expect((await run(channel('announcements', QUEUE)))[0]?.content).toBe('Commande inconnue.');
    expect(
      (await run({ ...STAFF, subcommand: 'channel', options: { kind: 'results' } }))[0]?.content,
    ).toBe('Choisis le salon à utiliser.');
  });
});

describe('/league channel for one division', () => {
  it("gives a division its own results channel, leaving the league's and the others' alone", async () => {
    const { run, gateway, stored, divisions } = session();
    await run(channel('results', RESULTS));
    expect(await run(divisionChannel(1, L1_RESULTS))).toEqual([
      {
        content: `Salon enregistré : Résultats validés de Ligue 1 dans <#${L1_RESULTS}>.`,
        ephemeral: true,
      },
    ]);
    expect(gateway.posted.at(-1)).toMatchObject({
      channelId: L1_RESULTS,
      message: { content: 'Les résultats validés de Ligue 1 seront annoncés ici.' },
    });
    expect(stored()).toMatchObject({ resultsChannelId: RESULTS });
    expect(divisions()).toEqual([
      { name: 'Ligue 1', channel: L1_RESULTS },
      { name: 'Ligue 2', channel: null },
    ]);
  });

  it('lets two divisions share a channel', async () => {
    const { run, divisions } = session();
    await run(divisionChannel(1, L1_RESULTS));
    await run(divisionChannel(2, L1_RESULTS));
    expect(divisions().map((row) => row.channel)).toEqual([L1_RESULTS, L1_RESULTS]);
  });

  it("removes a division's channel when none is given, so the league's is used again", async () => {
    const { run, gateway, divisions, db } = session();
    await run(divisionChannel(1, L1_RESULTS));
    const posts = gateway.posted.length;
    expect(await run(divisionChannel(1))).toEqual([
      {
        content:
          "Ligue 1 n'a plus son propre salon : ses résultats seront annoncés dans celui de la ligue.",
        ephemeral: true,
      },
    ]);
    expect(gateway.posted).toHaveLength(posts);
    expect(divisions()[0]?.channel).toBeNull();
    const audit = db
      .select()
      .from(schema.auditLog)
      .all()
      .filter((row) => row.entity === 'division');
    expect(audit).toMatchObject([
      { entityId: '1', afterJson: { kind: 'results', channelId: L1_RESULTS } },
      { entityId: '1', beforeJson: { channelId: L1_RESULTS }, afterJson: { channelId: null } },
    ]);
  });

  it.each([
    [
      {
        ...divisionChannel(1, QUEUE),
        options: { kind: 'staff_queue', division: 1, channel: { channel: { id: QUEUE } } },
      },
      'Seul le salon des résultats peut être propre à une division : choisis celui-ci sans division.',
    ],
    [divisionChannel(99, L1_RESULTS), 'Division inconnue. Choisis-la dans la liste proposée.'],
  ])('refuses privately and stores nothing: %#', async (input, content) => {
    const { run, gateway, divisions } = session();
    expect(await run(input)).toEqual([{ content, ephemeral: true }]);
    expect(gateway.posted).toEqual([]);
    expect(divisions().every((row) => row.channel === null)).toBe(true);
  });

  it("suggests the current season's divisions to staff only", async () => {
    const { context } = session();
    const suggest = async (who: FakeInput, value = '') => {
      const interaction = fakeAutocomplete(
        'league',
        { name: 'division', value },
        { ...who, subcommand: 'channel' },
      );
      await leagueCommand.autocomplete?.(interaction, context);
      return interaction.responses[0];
    };
    expect(await suggest(STAFF)).toEqual([
      { name: 'Ligue 1 (L1)', value: 1 },
      { name: 'Ligue 2 (L2)', value: 2 },
    ]);
    expect(await suggest(STAFF, 'l2')).toEqual([{ name: 'Ligue 2 (L2)', value: 2 }]);
    expect(await suggest({ ...STAFF, memberRoleIds: [] })).toEqual([]);
  });
});

describe('/league channels', () => {
  it('shows every channel the bot uses, with what each division falls back to', async () => {
    const { run } = session();
    const list = async () =>
      (await run({ ...STAFF, subcommand: 'channels' }))[0]?.content.split('\n');
    expect(await list()).toEqual([
      '**Salons du bot**',
      'File de validation du staff : non choisi',
      'Planning des matchs : non choisi',
      'Mercato : non choisi',
      'Notes de version : non choisi',
      'Résultats validés : non choisi',
      '• Ligue 1 : celui de la ligue',
      '• Ligue 2 : celui de la ligue',
    ]);
    await run(channel('staff_queue', QUEUE));
    await run(channel('results', RESULTS));
    await run(divisionChannel(2, L1_RESULTS));
    expect(await list()).toEqual([
      '**Salons du bot**',
      `File de validation du staff : <#${QUEUE}>`,
      'Planning des matchs : non choisi',
      'Mercato : non choisi',
      'Notes de version : non choisi',
      `Résultats validés : <#${RESULTS}>`,
      '• Ligue 1 : celui de la ligue',
      `• Ligue 2 : <#${L1_RESULTS}>`,
    ]);
  });

  it('is for league staff only', async () => {
    const { run } = session();
    expect(await run({ ...STAFF, memberRoleIds: [], subcommand: 'channels' })).toEqual([
      { content: 'Cette commande est réservée au staff de la ligue.', ephemeral: true },
    ]);
  });
});

describe('/league sync', () => {
  const sync = (who: FakeInput = STAFF, dryRun?: boolean): FakeInput => ({
    ...who,
    subcommand: 'sync',
    options: dryRun === undefined ? {} : { dry_run: dryRun },
  });
  function managed(manage: boolean) {
    const setup = session();
    const row = setup.db.select().from(schema.competition).get();
    if (!row) throw new Error('set up');
    setup.db
      .update(schema.competition)
      .set({ rulesetJson: { ...row.rulesetJson, discord: { ...row.rulesetJson.discord, manage } } })
      .run();
    setup.gateway.snapshots.set(TEST_GUILD, {
      everyoneId: TEST_GUILD,
      roles: [],
      categories: [],
      channels: [],
      members: [],
    });
    return setup;
  }

  it('answers privately, after deferring: a dry run lists, a sync makes the roles and channels', async () => {
    const { context, gateway } = managed(true);
    const interaction = fakeInteraction('league', sync(STAFF, true));
    await leagueCommand.execute(interaction, context);
    expect(interaction.deferredEphemeral).toBe(true);
    expect(interaction.replies[0]).toMatchObject({ ephemeral: true });
    expect(interaction.replies[0]?.content).toContain('Rôles à créer : 10');
    expect(gateway.changes).toEqual([]);
    const applied = fakeInteraction('league', sync(STAFF));
    await leagueCommand.execute(applied, context);
    // Five team roles, five league roles (M-69), match 3's category and channel, then two team
    // categories and a channel per team (M-69).
    expect(applied.replies[0]?.content).toContain('Changements : 19 sur 19');
    const again = fakeInteraction('league', sync(STAFF, true));
    await leagueCommand.execute(again, context);
    expect(again.replies).toEqual([
      { content: 'Le serveur est à jour : rien à changer.', ephemeral: true },
    ]);
  });

  it('says when the league does not let Ligo manage its server', async () => {
    const { run } = managed(false);
    expect((await run(sync()))[0]?.content).toContain('Ligo ne gère pas encore le serveur');
  });

  it('is for league staff only, and touches nothing for anyone else', async () => {
    const { run, gateway } = managed(true);
    const replies = await run(sync({ ...STAFF, memberRoleIds: [] }));
    expect(replies[0]).toMatchObject({ ephemeral: true });
    expect(replies[0]?.content).not.toContain('Synchronisation');
    expect(gateway.changes).toEqual([]);
  });
});

describe('/league week', () => {
  const week = (n: number, who: FakeInput = STAFF): FakeInput => ({
    ...who,
    subcommand: 'week',
    options: { week: n },
  });

  it('opens a week’s channels now, once, audited', async () => {
    const { run, db } = session();
    expect((await run(week(3)))[0]).toEqual({
      content: 'Semaine 3 ouverte (Ligue 1) : ses salons de match arrivent dans la minute.',
      ephemeral: true,
    });
    expect((await run(week(3)))[0]?.content).toBe('La semaine 3 était déjà ouverte (Ligue 1).');
    const audits = db.select().from(schema.auditLog).all();
    expect(audits.filter((row) => row.action === 'schedule.open_week')).toHaveLength(1);
  });

  it('says when no match is published that week, and refuses who is not staff', async () => {
    const { run, db } = session();
    expect((await run(week(9)))[0]?.content).toBe('Aucun match publié pour cette semaine.');
    expect((await run(week(3, { ...STAFF, memberRoleIds: [] })))[0]?.content).toBe(
      'Cette commande est réservée au staff de la ligue.',
    );
    expect(
      db
        .select()
        .from(schema.auditLog)
        .all()
        .filter((row) => row.action === 'schedule.open_week'),
    ).toEqual([]);
  });
});
