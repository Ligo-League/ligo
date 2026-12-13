// LFR's stream overlays (maintainer, 13 December 2026): a local server for OBS and Streamlabs.
// One match state, edited on /control, pushed live to every scene (/scene/<name>) by
// server-sent events. Node built-ins only. Listens on 127.0.0.1: nothing leaves the PC.
//
//   node serve.mjs            then open http://localhost:4646/
//   PORT=5000 node serve.mjs  another port
import http from 'node:http';
import { readFile, writeFile, stat } from 'node:fs/promises';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, join, normalize, extname, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const repo = join(here, '../..');
const STATE_FILE = join(here, 'state.json');

// URL prefix → folder. Logos stay outside git (data/assets), as for the bot's images.
const MOUNTS = {
  '/shared/': join(here, 'shared'),
  '/brand/': join(repo, 'data/assets/brand'),
  '/logos/': join(repo, 'data/assets/logos'),
  '/maps/': join(repo, 'apps/server/src/web/static/maps'),
  '/fonts/': join(repo, 'apps/server/src/web/static/fonts'),
};
const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.webp': 'image/webp',
  '.avif': 'image/avif',
  '.svg': 'image/svg+xml',
  '.ttf': 'font/ttf',
};

/** The choices the control page offers: R6's maps and LFR's Season 3 teams with their logos. */
function loadOptions() {
  const mapsTs = readFileSync(join(repo, 'packages/titles/src/r6/maps.ts'), 'utf8');
  const list = mapsTs.slice(mapsTs.indexOf('['), mapsTs.indexOf(']'));
  const maps = [...list.matchAll(/'([^']+)'/g)].map(([, name]) => ({
    key: name.toLowerCase().replace(/[^a-z0-9]/g, ''),
    name,
  }));
  const logoDir = MOUNTS['/logos/'];
  const logoFiles = existsSync(logoDir)
    ? readdirSync(logoDir)
        .filter((f) => /\.(png|webp|jpg|avif|svg)$/i.test(f))
        .sort()
    : [];
  const logoFor = (base) => logoFiles.find((f) => f.replace(/\.[^.]+$/, '') === base);
  const csv = readFileSync(join(repo, 'fixtures/lfr-s3-teams.csv'), 'utf8').trim().split('\n');
  const head = csv[0].split(',');
  const teams = csv.slice(1).map((line) => {
    const row = Object.fromEntries(line.split(',').map((v, i) => [head[i], v]));
    const file = logoFor(row.logo);
    return { name: row.name, tag: row.tag, logo: file ? `/logos/${file}` : '' };
  });
  return { maps, teams, logos: logoFiles.map((f) => `/logos/${f}`) };
}
let state = {};
try {
  state = JSON.parse(await readFile(STATE_FILE, 'utf8'));
} catch {
  state = {}; // the pages fill in their defaults
}
const clients = new Set();
function broadcast() {
  const data = `data: ${JSON.stringify(state)}\n\n`;
  for (const res of clients) res.write(data);
}

async function serveFile(res, file) {
  try {
    const s = await stat(file);
    if (!s.isFile()) throw new Error('not a file');
    res.writeHead(200, {
      'content-type': TYPES[extname(file).toLowerCase()] ?? 'application/octet-stream',
      'cache-control': 'no-cache',
    });
    res.end(await readFile(file));
  } catch {
    res.writeHead(404).end('Not found');
  }
}

/** A path under a mount, refusing anything that climbs out of it. */
function resolveMount(pathname) {
  for (const [prefix, dir] of Object.entries(MOUNTS)) {
    if (!pathname.startsWith(prefix)) continue;
    const rel = decodeURIComponent(pathname.slice(prefix.length));
    const file = normalize(join(dir, rel));
    return file.startsWith(dir + sep) ? file : null;
  }
  return undefined;
}

export function start(port = Number(process.env.PORT ?? 4646)) {
  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url ?? '/', `http://localhost:${port}`);
    const p = url.pathname;

    if (p === '/api/state' && req.method === 'GET') {
      res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' });
      return res.end(JSON.stringify(state));
    }
    if (p === '/api/state' && req.method === 'POST') {
      // Only the control page, served from here, may change the state: a website open in
      // another tab cannot, since it sends its own Origin, nor one reaching this port under
      // another name (DNS rebinding), since the Host must be local.
      const host = String(req.headers.host ?? '');
      const origin = req.headers.origin;
      if (!/^(localhost|127\.0\.0\.1):\d+$/.test(host) || (origin && origin !== `http://${host}`))
        return res.writeHead(403).end('Forbidden');
      if (!String(req.headers['content-type']).startsWith('application/json'))
        return res.writeHead(415).end('JSON only');
      let body = '';
      for await (const chunk of req) {
        body += chunk;
        if (body.length > 256 * 1024) return res.writeHead(413).end('Too large');
      }
      let next;
      try {
        next = JSON.parse(body);
      } catch {
        return res.writeHead(400).end('Bad JSON');
      }
      if (!next || typeof next !== 'object' || Array.isArray(next))
        return res.writeHead(400).end('Object expected');
      state = next;
      broadcast();
      await writeFile(STATE_FILE, JSON.stringify(state, null, 2));
      return res.writeHead(204).end();
    }
    if (p === '/api/events') {
      res.writeHead(200, {
        'content-type': 'text/event-stream',
        'cache-control': 'no-store',
        connection: 'keep-alive',
      });
      res.write(`retry: 2000\ndata: ${JSON.stringify(state)}\n\n`);
      clients.add(res);
      req.on('close', () => clients.delete(res));
      return;
    }
    if (p === '/api/options') {
      res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' });
      return res.end(JSON.stringify(loadOptions()));
    }
    if (p === '/') return serveFile(res, join(here, 'index.html'));
    if (p === '/control') return serveFile(res, join(here, 'control.html'));
    if (/^\/scene\/[a-z-]+$/.test(p)) return serveFile(res, join(here, 'scene.html'));

    const file = resolveMount(p);
    if (file === null) return res.writeHead(403).end('Forbidden');
    if (file) return serveFile(res, file);
    res.writeHead(404).end('Not found');
  });
  // Keeps the live pages connected through proxies and sleeping tabs.
  const beat = setInterval(() => {
    for (const res of clients) res.write(': beat\n\n');
  }, 20000);
  server.on('close', () => clearInterval(beat));
  return new Promise((resolve) => server.listen(port, '127.0.0.1', () => resolve(server)));
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const server = await start();
  const { port } = server.address();
  console.log(`LFR stream overlays: http://localhost:${port}/  (control: /control)`);
}
