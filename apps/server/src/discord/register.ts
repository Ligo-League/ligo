import { loadConfig } from '../config.ts';
import {
  botApplicationId,
  createCommandApi,
  parseRegisterArgs,
  syncCommands,
} from './command-sync.ts';
import { commands } from './commands/index.ts';
import { inviteUrl } from './permissions.ts';

// `pnpm discord:register [--global]`: writes the slash commands now, without starting the server
// (which does the same each time it starts, per DISCORD_COMMANDS). By default on the staging
// server (DISCORD_GUILD_ID) only; with --global for the whole application, clearing that
// server's own copies so Discord does not list each command twice.
const args = parseRegisterArgs(process.argv.slice(2));
if (!args.ok) {
  console.error('Usage: pnpm discord:register [--global]');
  process.exit(1);
}
const loaded = loadConfig(process.env);
if (!loaded.ok) {
  console.error(`Invalid configuration: ${loaded.errors.join('; ')}. See .env.example.`);
  process.exit(1);
}
const { discordToken, discordGuildId } = loaded.config;
// The bot's own application, from its token: DISCORD_CLIENT_ID may be the website login's.
const botApplication = botApplicationId(discordToken);

const result = await syncCommands(createCommandApi(discordToken, botApplication), {
  scope: args.scope,
  guildIds: [discordGuildId],
  commands: commands.map((command) => command.data),
});
const names = commands.map((command) => `/${command.data.name}`).join(', ');
for (const target of result.registered) {
  const where = target === 'global' ? 'globally' : `in guild ${target}`;
  console.log(`Registered ${String(commands.length)} command(s) ${where}: ${names}`);
}
for (const target of result.cleared) {
  const where = target === 'global' ? 'the global commands' : `the commands of guild ${target}`;
  console.log(`Cleared ${where}, so none is listed twice`);
}
// Only Discord's message: the error object can carry request details.
for (const { target, reason } of result.failed) {
  console.error(`Could not register commands (${target}): ${reason}`);
}
if (result.failed.length > 0) {
  console.error(
    'Check DISCORD_TOKEN and DISCORD_GUILD_ID, and that the bot was invited with the applications.commands scope (docs/setup.md).',
  );
  process.exit(1);
}
console.log(`Invite URL: ${inviteUrl(await botApplication())}`);
