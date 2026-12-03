import { REST, Routes, type RESTPostAPIChatInputApplicationCommandsJSONBody } from 'discord.js';
import { z } from 'zod';

// Where the slash commands live. `guild`: on each server the bot is in, written one by one; a
// change shows at once, which suits development. `global`: once for the whole application, and
// Discord shows them on every server, including ones the bot joins later (production).
// A command registered both ways is listed twice, so each mode clears the other's copies.

export type CommandScope = 'guild' | 'global';
export type CommandData = RESTPostAPIChatInputApplicationCommandsJSONBody;

/** Discord's two kinds of command lists. Writing a list replaces it whole. */
export interface CommandApi {
  /** The names of the commands registered for the whole application. */
  listGlobal(): Promise<readonly string[]>;
  setGlobal(commands: readonly CommandData[]): Promise<void>;
  /** The names of the commands registered on one server. */
  listGuild(guildId: string): Promise<readonly string[]>;
  setGuild(guildId: string, commands: readonly CommandData[]): Promise<void>;
}

/** What was written: `global` or a server's ID per target, and Discord's reason per failure. */
export interface SyncResult {
  registered: string[];
  cleared: string[];
  failed: { target: string; reason: string }[];
}

const GLOBAL = 'global';

const reasonOf = (error: unknown) => (error instanceof Error ? error.message : 'unknown error');

/**
 * Writes the command list where `scope` says, and clears the other kind of copies: the global
 * ones in `guild` mode, those of each server in `guildIds` in `global` mode. A target Discord
 * refuses is reported, and the others still go ahead.
 */
export async function syncCommands(
  api: CommandApi,
  options: { scope: CommandScope; guildIds: readonly string[]; commands: readonly CommandData[] },
): Promise<SyncResult> {
  const { scope, guildIds, commands } = options;
  const result: SyncResult = { registered: [], cleared: [], failed: [] };
  const attempt = async (target: string, step: () => Promise<void>) => {
    try {
      await step();
    } catch (error) {
      result.failed.push({ target, reason: reasonOf(error) });
    }
  };

  if (scope === 'global') {
    await attempt(GLOBAL, async () => {
      await api.setGlobal(commands);
      result.registered.push(GLOBAL);
    });
    for (const guildId of guildIds) {
      await attempt(guildId, async () => {
        // Read first: most servers have no copies, and writing an empty list would be wasted.
        if ((await api.listGuild(guildId)).length === 0) return;
        await api.setGuild(guildId, []);
        result.cleared.push(guildId);
      });
    }
    return result;
  }

  for (const guildId of guildIds) {
    await attempt(guildId, async () => {
      await api.setGuild(guildId, commands);
      result.registered.push(guildId);
    });
  }
  await attempt(GLOBAL, async () => {
    if ((await api.listGlobal()).length === 0) return;
    await api.setGlobal([]);
    result.cleared.push(GLOBAL);
  });
  return result;
}

/**
 * The bot was just added to a server. In `guild` mode it registers the commands there; in
 * `global` mode Discord already shows them, so there is nothing to do (null).
 */
export async function registerOnJoin(
  api: CommandApi,
  options: { scope: CommandScope; guildId: string; commands: readonly CommandData[] },
): Promise<SyncResult | null> {
  if (options.scope === 'global') return null;
  const result: SyncResult = { registered: [], cleared: [], failed: [] };
  try {
    await api.setGuild(options.guildId, options.commands);
    result.registered.push(options.guildId);
  } catch (error) {
    result.failed.push({ target: options.guildId, reason: reasonOf(error) });
  }
  return result;
}

/** `pnpm discord:register [--global]`: anything else is refused rather than guessed. */
export function parseRegisterArgs(
  args: readonly string[],
): { ok: true; scope: CommandScope } | { ok: false } {
  if (args.length === 0) return { ok: true, scope: 'guild' };
  if (args.length === 1 && args[0] === '--global') return { ok: true, scope: 'global' };
  return { ok: false };
}

// Discord's answer to a list request: only the names are read.
const registeredList = z.array(z.object({ name: z.string() }));
const namesOf = (body: unknown) => registeredList.parse(body).map((command) => command.name);

const applicationSchema = z.object({ id: z.string().regex(/^\d{17,20}$/) });

/**
 * The bot's own application ID, read from Discord with its token, once (maintainer, 3 December
 * 2026): the website's login may be another application (`DISCORD_CLIENT_ID`), so the commands
 * and the bot's install link cannot take their ID from there. A failure is not kept: the next
 * call asks again.
 */
export function botApplicationId(
  token: string,
  fetcher: typeof fetch = fetch,
): () => Promise<string> {
  let known: Promise<string> | null = null;
  return () => {
    known ??= (async () => {
      const response = await fetcher('https://discord.com/api/v10/applications/@me', {
        headers: { Authorization: `Bot ${token}` },
        signal: AbortSignal.timeout(10_000),
      });
      if (!response.ok) {
        throw new Error(`Discord answered ${String(response.status)} for the bot's application`);
      }
      return applicationSchema.parse(await response.json()).id;
    })().catch((error: unknown) => {
      known = null;
      throw error;
    });
    return known;
  };
}

/** The real Discord API, through discord.js's REST client (no gateway connection needed). */
export function createCommandApi(token: string, applicationId: () => Promise<string>): CommandApi {
  const rest = new REST().setToken(token);
  return {
    listGlobal: async () =>
      namesOf(await rest.get(Routes.applicationCommands(await applicationId()))),
    setGlobal: async (commands) => {
      await rest.put(Routes.applicationCommands(await applicationId()), { body: commands });
    },
    listGuild: async (guildId) =>
      namesOf(await rest.get(Routes.applicationGuildCommands(await applicationId(), guildId))),
    setGuild: async (guildId, commands) => {
      await rest.put(Routes.applicationGuildCommands(await applicationId(), guildId), {
        body: commands,
      });
    },
  };
}
