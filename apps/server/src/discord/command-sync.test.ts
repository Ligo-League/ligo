import { describe, expect, it } from 'vitest';
import {
  botApplicationId,
  parseRegisterArgs,
  registerOnJoin,
  syncCommands,
  type CommandApi,
  type CommandData,
} from './command-sync.ts';

const PING: CommandData = { name: 'ping', description: 'Pong' };
const HELP: CommandData = { name: 'help', description: 'Aide' };
const COMMANDS = [PING, HELP];

const GUILD_A = '111111111111111111';
const GUILD_B = '222222222222222222';

/** Discord's two kinds of command lists, in memory, with every write recorded. */
function fakeApi(start: { global?: string[]; guilds?: Record<string, string[]> } = {}) {
  const global = { names: start.global ?? [] };
  const guilds = new Map(Object.entries(start.guilds ?? {}));
  const writes: { target: string; names: string[] }[] = [];
  const failing = new Set<string>();
  const fail = (target: string) => {
    if (failing.has(target)) throw new Error(`Missing Access (${target})`);
  };
  const api: CommandApi = {
    listGlobal: () => {
      fail('global');
      return Promise.resolve(global.names);
    },
    setGlobal: (body) => {
      fail('global');
      global.names = body.map((command) => command.name);
      writes.push({ target: 'global', names: global.names });
      return Promise.resolve();
    },
    listGuild: (guildId) => {
      fail(guildId);
      return Promise.resolve(guilds.get(guildId) ?? []);
    },
    setGuild: (guildId, body) => {
      fail(guildId);
      const names = body.map((command) => command.name);
      guilds.set(guildId, names);
      writes.push({ target: guildId, names });
      return Promise.resolve();
    },
  };
  return { api, global, guilds, writes, failing };
}

describe('syncCommands, global', () => {
  it('registers the commands once for the whole application', async () => {
    const discord = fakeApi();
    const result = await syncCommands(discord.api, {
      scope: 'global',
      guildIds: [GUILD_A, GUILD_B],
      commands: COMMANDS,
    });
    expect(result).toEqual({ registered: ['global'], cleared: [], failed: [] });
    expect(discord.writes).toEqual([{ target: 'global', names: ['ping', 'help'] }]);
  });

  it('clears the guild copies a server still has, so Discord does not list each command twice', async () => {
    const discord = fakeApi({ guilds: { [GUILD_A]: ['ping', 'help'], [GUILD_B]: [] } });
    const result = await syncCommands(discord.api, {
      scope: 'global',
      guildIds: [GUILD_A, GUILD_B],
      commands: COMMANDS,
    });
    expect(result).toEqual({ registered: ['global'], cleared: [GUILD_A], failed: [] });
    // The server without copies is read, never written.
    expect(discord.writes).toEqual([
      { target: 'global', names: ['ping', 'help'] },
      { target: GUILD_A, names: [] },
    ]);
  });
});

describe('syncCommands, guild', () => {
  it('registers the commands on every server the bot is in', async () => {
    const discord = fakeApi();
    const result = await syncCommands(discord.api, {
      scope: 'guild',
      guildIds: [GUILD_A, GUILD_B],
      commands: COMMANDS,
    });
    expect(result).toEqual({ registered: [GUILD_A, GUILD_B], cleared: [], failed: [] });
    expect(discord.guilds.get(GUILD_A)).toEqual(['ping', 'help']);
    expect(discord.guilds.get(GUILD_B)).toEqual(['ping', 'help']);
  });

  it('clears the global commands, so Discord does not list each command twice', async () => {
    const discord = fakeApi({ global: ['ping'] });
    const result = await syncCommands(discord.api, {
      scope: 'guild',
      guildIds: [GUILD_A],
      commands: COMMANDS,
    });
    expect(result).toEqual({ registered: [GUILD_A], cleared: ['global'], failed: [] });
    expect(discord.global.names).toEqual([]);
  });

  it('replaces a server’s old list with the current one', async () => {
    const discord = fakeApi({ guilds: { [GUILD_A]: ['ping', 'old-command'] } });
    await syncCommands(discord.api, { scope: 'guild', guildIds: [GUILD_A], commands: COMMANDS });
    expect(discord.guilds.get(GUILD_A)).toEqual(['ping', 'help']);
  });
});

describe('syncCommands, failures', () => {
  it('goes on with the other servers when one refuses, and names it with Discord’s message', async () => {
    const discord = fakeApi();
    discord.failing.add(GUILD_A);
    const result = await syncCommands(discord.api, {
      scope: 'guild',
      guildIds: [GUILD_A, GUILD_B],
      commands: COMMANDS,
    });
    expect(result).toEqual({
      registered: [GUILD_B],
      cleared: [],
      failed: [{ target: GUILD_A, reason: `Missing Access (${GUILD_A})` }],
    });
  });

  it('reports a refused global registration without throwing', async () => {
    const discord = fakeApi();
    discord.failing.add('global');
    const result = await syncCommands(discord.api, {
      scope: 'global',
      guildIds: [],
      commands: COMMANDS,
    });
    expect(result).toEqual({
      registered: [],
      cleared: [],
      failed: [{ target: 'global', reason: 'Missing Access (global)' }],
    });
  });

  it('reports a server whose old copies could not be cleared, after registering globally', async () => {
    const discord = fakeApi({ guilds: { [GUILD_A]: ['ping'] } });
    discord.failing.add(GUILD_A);
    const result = await syncCommands(discord.api, {
      scope: 'global',
      guildIds: [GUILD_A],
      commands: COMMANDS,
    });
    expect(result).toEqual({
      registered: ['global'],
      cleared: [],
      failed: [{ target: GUILD_A, reason: `Missing Access (${GUILD_A})` }],
    });
  });
});

describe('registerOnJoin', () => {
  it('registers the commands on the server the bot was just added to, in guild mode', async () => {
    const discord = fakeApi({ guilds: { [GUILD_A]: ['ping', 'help'] } });
    const result = await registerOnJoin(discord.api, {
      scope: 'guild',
      guildId: GUILD_B,
      commands: COMMANDS,
    });
    expect(result).toEqual({ registered: [GUILD_B], cleared: [], failed: [] });
    // Only the new server: the others already have the list.
    expect(discord.writes).toEqual([{ target: GUILD_B, names: ['ping', 'help'] }]);
  });

  it('does nothing in global mode: Discord already shows global commands on every server', async () => {
    const discord = fakeApi();
    const result = await registerOnJoin(discord.api, {
      scope: 'global',
      guildId: GUILD_B,
      commands: COMMANDS,
    });
    expect(result).toBeNull();
    expect(discord.writes).toEqual([]);
  });

  it('reports a server that refuses without throwing', async () => {
    const discord = fakeApi();
    discord.failing.add(GUILD_B);
    const result = await registerOnJoin(discord.api, {
      scope: 'guild',
      guildId: GUILD_B,
      commands: COMMANDS,
    });
    expect(result).toEqual({
      registered: [],
      cleared: [],
      failed: [{ target: GUILD_B, reason: `Missing Access (${GUILD_B})` }],
    });
  });
});

describe('parseRegisterArgs', () => {
  it('registers on the staging server by default, and globally with --global', () => {
    expect(parseRegisterArgs([])).toEqual({ ok: true, scope: 'guild' });
    expect(parseRegisterArgs(['--global'])).toEqual({ ok: true, scope: 'global' });
  });

  it('refuses anything else, so a typo never registers in the wrong place', () => {
    for (const args of [['--globl'], ['global'], ['--global', '--global'], ['--guild', 'x']]) {
      expect(parseRegisterArgs(args), args.join(' ')).toEqual({ ok: false });
    }
  });
});

// The bot's application is read from its token (maintainer, 3 December 2026): the website's login
// may be another Discord application (DISCORD_CLIENT_ID), so the commands and the bot's install
// link cannot take its ID from there.
describe('botApplicationId', () => {
  const answer = (status: number, body: unknown) =>
    Promise.resolve(new Response(JSON.stringify(body), { status }));

  it('asks Discord once with the bot token, then keeps the answer', async () => {
    const calls: { url: string; auth: string | null }[] = [];
    const read = botApplicationId('bot-token', (url, init) => {
      const href = typeof url === 'string' ? url : url instanceof URL ? url.href : url.url;
      calls.push({ url: href, auth: new Headers(init?.headers).get('authorization') });
      return answer(200, { id: '1570507458731049172', name: 'Ligo Bot' });
    });
    expect(await read()).toBe('1570507458731049172');
    expect(await read()).toBe('1570507458731049172');
    expect(calls).toEqual([
      { url: 'https://discord.com/api/v10/applications/@me', auth: 'Bot bot-token' },
    ]);
  });

  it('asks again after a failure, rather than keeping it', async () => {
    let tries = 0;
    const read = botApplicationId('bot-token', () => {
      tries += 1;
      return tries === 1 ? answer(503, {}) : answer(200, { id: '1570507458731049172' });
    });
    await expect(read()).rejects.toThrow('503');
    expect(await read()).toBe('1570507458731049172');
    expect(tries).toBe(2);
  });
});
