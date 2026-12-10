import { z } from 'zod';
import type { R2Settings } from '@ligo/storage';

const snowflake = z.string().regex(/^\d{17,20}$/);
// A variable left empty in .env is not set.
const optional = <T extends z.ZodType>(schema: T) =>
  z.preprocess((value) => (value === '' ? undefined : value), schema.optional());
const httpUrl = z.url({ protocol: /^https?$/ });

const envSchema = z
  .object({
    DISCORD_TOKEN: z.string().min(1),
    // The website login's application: the bot's own, or another one for the login only. The
    // bot's application is read from its token (discord/command-sync.ts).
    DISCORD_CLIENT_ID: snowflake,
    DISCORD_GUILD_ID: snowflake,
    // Where the server registers the slash commands when it starts (discord/command-sync.ts):
    // `guild` on each server the bot is in, for development; `global` in production.
    DISCORD_COMMANDS: optional(z.enum(['guild', 'global'])),
    DATABASE_PATH: z.string().min(1).default('./data/ligo.db'),
    ASSETS_DIR: z.string().min(1).default('./data/assets/render'),
    STORAGE_DIR: z.string().min(1).default('./data/storage'),
    // The R6 parser build (parsers/build-r6.sh): browsers must use its version to send replays.
    PARSERS_DIR: z.string().min(1).default('./parsers/dist'),
    // Ligo's patch notes, one file per version, which the bot posts.
    PATCH_NOTES_DIR: z.string().min(1).default('./patch-notes'),
    LOG_LEVEL: z
      .enum(['trace', 'debug', 'info', 'warn', 'error', 'fatal', 'silent'])
      .default('info'),
    // Localhost only until the VPS: a container sets 0.0.0.0 behind Caddy.
    HOST: z.string().min(1).default('127.0.0.1'),
    PORT: z.coerce.number().int().min(1).max(65535).default(3000),
    // Website login (phase 3b). Both secrets, or neither: without them the site has no login.
    DISCORD_CLIENT_SECRET: optional(z.string().min(16)),
    SESSION_SECRET: optional(z.string().min(32)),
    // The address people type; Discord sends them back to its /auth/callback.
    PUBLIC_URL: httpUrl.default('http://localhost:3000'),
    // Behind Caddy on the VPS: read the original scheme from X-Forwarded-Proto. Never set it when
    // the server is reachable without the proxy, since anyone could then send the header.
    TRUST_PROXY: optional(z.enum(['true', 'false'])),
    // Cloudflare R2 (phase 5): all four, or none, and files stay in STORAGE_DIR.
    R2_ACCOUNT_ID: optional(z.string().regex(/^[0-9a-zA-Z]+$/)),
    R2_ACCESS_KEY_ID: optional(z.string().min(1)),
    R2_SECRET_ACCESS_KEY: optional(z.string().min(1)),
    R2_BUCKET: optional(z.string().regex(/^[a-z0-9][a-z0-9-]{1,62}$/)),
    R2_ENDPOINT: optional(z.url({ protocol: /^https$/ })),
    // The Ligo admin (M-57): Discord user IDs, separated by commas. Empty: nobody.
    LIGO_ADMIN_DISCORD_USER_IDS: optional(
      z
        .string()
        .transform((text) => text.split(',').map((id) => id.trim()))
        .pipe(z.array(snowflake)),
    ),
  })
  .superRefine((env, context) => {
    const r2 = ['R2_ACCOUNT_ID', 'R2_ACCESS_KEY_ID', 'R2_SECRET_ACCESS_KEY', 'R2_BUCKET'] as const;
    const set = r2.filter((name) => env[name] !== undefined);
    if (set.length === 0 || set.length === r2.length) return;
    for (const name of r2.filter((name) => env[name] === undefined)) {
      context.addIssue({ code: 'custom', path: [name], message: 'needed for R2' });
    }
  })
  .superRefine((env, context) => {
    if ((env.DISCORD_CLIENT_SECRET === undefined) === (env.SESSION_SECRET === undefined)) return;
    const missing =
      env.DISCORD_CLIENT_SECRET === undefined ? 'DISCORD_CLIENT_SECRET' : 'SESSION_SECRET';
    context.addIssue({ code: 'custom', path: [missing], message: 'needed for login' });
  });

export interface Config {
  discordToken: string;
  discordClientId: string;
  /** The staging server: where `pnpm discord:register` writes, unless told `--global`. */
  discordGuildId: string;
  /** Where the server registers the slash commands when it starts and joins a server. */
  discordCommands: 'guild' | 'global';
  /** SQLite file, relative to the directory the server is started from. */
  databasePath: string;
  /** Prepared images such as team logos (`pnpm assets:logos`), until they move to R2. */
  assetsDir: string;
  /** Files the server keeps on disk without R2, and read until they are copied there. */
  storageDir: string;
  /** The parser build's folder (`pnpm parsers:build`); without one, replay uploads are off. */
  parsersDir: string;
  /** The patch notes' folder; without one, the bot posts none. */
  patchNotesDir: string;
  /** Where the server keeps files in production; null keeps them in `storageDir`. */
  r2: R2Settings | null;
  logLevel: z.infer<typeof envSchema>['LOG_LEVEL'];
  /** The Ligo admins' Discord user IDs (M-57); none by default. */
  ligoAdmins: string[];
  /** Where the website listens, and its login when both secrets are set. */
  web: {
    host: string;
    port: number;
    publicUrl: string;
    /** A reverse proxy forwards the original scheme (`TRUST_PROXY`). */
    trustProxy: boolean;
    login: { clientSecret: string; sessionSecret: string } | null;
  };
}

export type ConfigResult = { ok: true; config: Config } | { ok: false; errors: string[] };

/**
 * Reads the configuration from environment variables (see `.env.example`).
 * Errors name the variable and never repeat its value, so a mistyped token cannot end up in logs.
 */
export function loadConfig(env: Record<string, string | undefined>): ConfigResult {
  const parsed = envSchema.safeParse(env);
  if (!parsed.success) {
    const names = new Set(parsed.error.issues.map((issue) => String(issue.path[0])));
    const errors = [...names].map((name) =>
      env[name] === undefined || env[name] === '' ? `${name} is missing` : `${name} is not valid`,
    );
    return { ok: false, errors };
  }
  return {
    ok: true,
    config: {
      discordToken: parsed.data.DISCORD_TOKEN,
      discordClientId: parsed.data.DISCORD_CLIENT_ID,
      discordGuildId: parsed.data.DISCORD_GUILD_ID,
      discordCommands: parsed.data.DISCORD_COMMANDS ?? 'guild',
      databasePath: parsed.data.DATABASE_PATH,
      assetsDir: parsed.data.ASSETS_DIR,
      storageDir: parsed.data.STORAGE_DIR,
      parsersDir: parsed.data.PARSERS_DIR,
      patchNotesDir: parsed.data.PATCH_NOTES_DIR,
      r2:
        parsed.data.R2_ACCOUNT_ID &&
        parsed.data.R2_ACCESS_KEY_ID &&
        parsed.data.R2_SECRET_ACCESS_KEY &&
        parsed.data.R2_BUCKET
          ? {
              accountId: parsed.data.R2_ACCOUNT_ID,
              accessKeyId: parsed.data.R2_ACCESS_KEY_ID,
              secretAccessKey: parsed.data.R2_SECRET_ACCESS_KEY,
              bucket: parsed.data.R2_BUCKET,
              endpoint: parsed.data.R2_ENDPOINT ?? null,
            }
          : null,
      logLevel: parsed.data.LOG_LEVEL,
      ligoAdmins: parsed.data.LIGO_ADMIN_DISCORD_USER_IDS ?? [],
      web: {
        host: parsed.data.HOST,
        port: parsed.data.PORT,
        publicUrl: parsed.data.PUBLIC_URL,
        trustProxy: parsed.data.TRUST_PROXY === 'true',
        login:
          parsed.data.DISCORD_CLIENT_SECRET && parsed.data.SESSION_SECRET
            ? {
                clientSecret: parsed.data.DISCORD_CLIENT_SECRET,
                sessionSecret: parsed.data.SESSION_SECRET,
              }
            : null,
      },
    },
  };
}
