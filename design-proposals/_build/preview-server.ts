// The website alone, for looking at pages while the look is built (look phase, 1 December 2026):
// no bot, Discord faked, on a COPY of a database (never the real one: migrations run on it).
//
//   PREVIEW_DB=/path/to/copy.db OWNER=<discord user id> node _build/preview-server.ts
//
// Then `node _build/shoot-ligo.ts <out> <width> /path ...` screenshots pages, logged in as OWNER.
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO = dirname(dirname(dirname(fileURLToPath(import.meta.url))));
const from = (path: string) => import(join(REPO, path));
const { serve } = await from('apps/server/node_modules/@hono/node-server/dist/index.mjs');
const { applyMigrations, openDatabase } = await from('packages/db/src/index.ts');
const { fakeEvidenceStore } = await from('apps/server/src/assets/evidence-store.ts');
const { createLocalAssetStore } = await from('apps/server/src/assets/store.ts');
const { fakeGateway } = await from('apps/server/src/discord/testing.ts');
const { createWebApp, loadStaticFiles } = await from('apps/server/src/web/app.ts');
const { fakeDiscordOAuth } = await from('apps/server/src/web/oauth.ts');

const path = process.env.PREVIEW_DB;
if (!path) throw new Error('PREVIEW_DB: a copy of the database');
const db = openDatabase(path);
applyMigrations(db);
const origin = 'http://127.0.0.1:3999';
const app = createWebApp({
  db,
  assets: createLocalAssetStore(join(REPO, 'data/assets/render')),
  evidence: fakeEvidenceStore(),
  locale: 'fr',
  files: await loadStaticFiles(),
  logger: { error: (details: object, message: string) => console.error(message, details) },
  login: {
    oauth: fakeDiscordOAuth({ me: { id: process.env.OWNER ?? '', displayName: 'Preview' } }),
    secret: 'x'.repeat(40),
    publicUrl: new URL(origin),
  },
  roles: () => Promise.resolve([]),
  gateway: fakeGateway(),
  botInstallUrl: null,
  discordReady: () => true,
  now: () => Date.now(),
});
serve({ fetch: app.fetch, port: 3999 });
console.log(`preview on ${origin}`);
