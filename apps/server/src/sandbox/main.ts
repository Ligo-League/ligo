import { execFileSync, spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from 'node:fs';
import { createServer } from 'node:https';
import { networkInterfaces } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { serve } from '@hono/node-server';
import { applyMigrations, openDatabase, schema } from '@ligo/db';
import { createDiskObjectStore } from '@ligo/storage';
import { createEvidenceStore } from '../assets/evidence-store.ts';
import { createLocalAssetStore } from '../assets/store.ts';
import { startClock } from '../discord/clock.ts';
import { fakeGateway } from '../discord/testing.ts';
import { DEFAULT_LOCALE } from '../i18n/index.ts';
import { createLogger } from '../logger.ts';
import { setLigoAdmins } from '../services/ligo-admin.ts';
import { SCREENSHOT_MAX_BYTES } from '../services/results.ts';
import { createWebApp, loadStaticFiles } from '../web/app.ts';
import { createRoleReader } from '../web/roles.ts';
import { buildUploader } from '../web/uploader-bundle.ts';
import { sandboxLogin, sandboxOAuth } from './login.ts';
import { SANDBOX_PATH, SANDBOX_USERS, seedSandbox } from './seed.ts';

// `pnpm sandbox`: a test league for the whole home network (maintainer, 11 December 2026), to try
// sending replays without touching the real league. The website, its clock and the job worker, on
// a database of its own under `data/sandbox/`; `pnpm sandbox --new` starts another, and nothing
// is ever deleted. No Discord, no R2, and no `.env`: none of its secrets is even read.
//
// HTTPS with a certificate made here: browsers offer SHA-256 (`crypto.subtle`), which the
// uploader needs, only on https or localhost.

const ROOT = resolve('data/sandbox');
const PARSERS = resolve('parsers/dist');
const PORT = Number(process.env.SANDBOX_PORT ?? 3443);
/**
 * OBS, on this computer, opens the overlays over plain HTTP: its browser refuses the sandbox's
 * own certificate. That listener serves the overlays and their pictures only, never a login.
 */
const OBS_PORT = Number(process.env.SANDBOX_OBS_PORT ?? 3444);
const OBS_PATHS = ['/overlay/', '/static/', '/logos/'];

/** This computer's address on the home network, not Docker's. */
function networkAddress(): string {
  for (const [name, addresses] of Object.entries(networkInterfaces())) {
    if (/^(docker|br-|veth|virbr|tun|wg)/.test(name)) continue;
    const found = addresses?.find((entry) => entry.family === 'IPv4' && !entry.internal);
    if (found) return found.address;
  }
  return '127.0.0.1';
}

/** A certificate for this address, kept so that each browser warns about it only once. */
function certificate(address: string): { key: Buffer; cert: Buffer } {
  const folder = join(ROOT, 'tls');
  const [key, cert] = [join(folder, `${address}.key`), join(folder, `${address}.crt`)];
  if (!existsSync(cert)) {
    mkdirSync(folder, { recursive: true });
    const request =
      'req -x509 -newkey ec -pkeyopt ec_paramgen_curve:prime256v1 -nodes -days 365 -subj /CN=ligo-sandbox';
    const names = `subjectAltName=IP:${address},IP:127.0.0.1,DNS:localhost`;
    execFileSync(
      'openssl',
      [...request.split(' '), '-addext', names, '-keyout', key, '-out', cert],
      { stdio: 'ignore' },
    );
    chmodSync(key, 0o600);
  }
  return { key: readFileSync(key), cert: readFileSync(cert) };
}

/** The latest sandbox's folder, or a new one, named after the time. */
function sandboxFolder(fresh: boolean): string {
  mkdirSync(ROOT, { recursive: true });
  const latest = readdirSync(ROOT)
    .filter((name) => existsSync(join(ROOT, name, 'ligo.db')))
    .sort()
    .at(-1);
  if (latest !== undefined && !fresh) return join(ROOT, latest);
  const folder = join(ROOT, new Date().toISOString().slice(0, 19).replaceAll(':', '-'));
  mkdirSync(folder);
  return folder;
}

const uploader = await buildUploader(PARSERS);
if (!uploader.ok) {
  console.error(`No R6 parser build (${uploader.error}): run pnpm parsers:build first.`);
  process.exit(1);
}

const folder = sandboxFolder(process.argv.includes('--new'));
const databasePath = join(folder, 'ligo.db');
const storageDir = join(folder, 'storage');
const db = openDatabase(databasePath);
applyMigrations(db);
if (!db.select().from(schema.org).get()) seedSandbox(db, Date.now());

const address = networkAddress();
const publicUrl = new URL(`https://${address}:${String(PORT)}`);
// Kept with its database, as the certificate is: logins and OBS addresses last across restarts.
const secretPath = join(folder, 'secret');
if (!existsSync(secretPath)) {
  writeFileSync(secretPath, randomBytes(32).toString('hex'), { mode: 0o600 });
}
const secret = readFileSync(secretPath, 'utf8').trim();
const logger = createLogger('warn');
const objects = createDiskObjectStore(storageDir, {
  upload: { secret, publicUrl: publicUrl.href },
  now: Date.now,
});
const assets = createLocalAssetStore(resolve('data/assets/render'));
const gateway = fakeGateway();
setLigoAdmins([SANDBOX_USERS.staff.id]);

const web = createWebApp({
  db,
  assets,
  evidence: createEvidenceStore(objects, SCREENSHOT_MAX_BYTES, logger),
  locale: DEFAULT_LOCALE,
  files: await loadStaticFiles(),
  logger,
  login: { oauth: sandboxOAuth, secret, publicUrl },
  overlayOrigin: new URL(`http://127.0.0.1:${String(OBS_PORT)}`),
  roles: createRoleReader(gateway),
  gateway,
  botInstallUrl: null,
  discordReady: () => true,
  uploads: { secret, store: objects },
  replays: { objects, parserVersion: uploader.files.version, uploadOrigin: null },
  uploader: uploader.files,
  now: () => Date.now(),
});
const login = sandboxLogin();
serve({
  fetch: (request, env) =>
    OBS_PATHS.some((path) => new URL(request.url).pathname.startsWith(path))
      ? web.fetch(request, env)
      : new Response('Not Found', { status: 404 }),
  hostname: '127.0.0.1',
  port: OBS_PORT,
});
const server = serve(
  {
    fetch: (request, env) =>
      new URL(request.url).pathname.startsWith('/sandbox/')
        ? login.fetch(request, env)
        : web.fetch(request, env),
    hostname: '0.0.0.0',
    port: PORT,
    createServer,
    serverOptions: certificate(address),
  },
  () => {
    console.log(`Test league, from any computer on this network:

  ${publicUrl.origin}${SANDBOX_PATH}

The browser warns about the certificate once: continue anyway. Ctrl+C stops it.
OBS scenes, on this computer: http://127.0.0.1:${String(OBS_PORT)}/overlay/... (addresses on a match's broadcast page).
Database: ${databasePath} (pnpm sandbox --new starts another).`);
  },
);
const stopClock = startClock(
  {
    db,
    gateway,
    logger,
    locale: DEFAULT_LOCALE,
    publicUrl,
    assets,
    objects,
    now: () => Date.now(),
  },
  60_000,
);
// The worker gets these variables and nothing else of this shell's environment.
const worker = spawn(
  process.execPath,
  [fileURLToPath(new URL('../../../worker/src/index.ts', import.meta.url))],
  {
    env: {
      PATH: process.env.PATH,
      DATABASE_PATH: databasePath,
      STORAGE_DIR: storageDir,
      PARSERS_DIR: PARSERS,
      LOG_LEVEL: 'warn',
    },
    stdio: 'inherit',
  },
);

const shutdown = () => {
  stopClock();
  worker.kill();
  server.close();
  db.$client.close();
  process.exit(0);
};
process.once('SIGINT', shutdown);
process.once('SIGTERM', shutdown);
