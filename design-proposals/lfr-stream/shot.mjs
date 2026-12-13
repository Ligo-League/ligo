// Exports the stream pack's still images into export/ (not in git):
//   twitch/    offline screen, profile banner, panels: upload these to Twitch
//   frames/    each scene with no match data, transparent where a webcam goes: for a PC
//              without serve.mjs (put the PNG over the cams in OBS)
//   preview/   every scene with a made-up match (?demo), to review the design
// Run: node shot.mjs   (starts its own server on a free port)
import { createRequire } from 'node:module';
import { mkdir } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { start } from './serve.mjs';

const here = dirname(fileURLToPath(import.meta.url));
process.env.PLAYWRIGHT_BROWSERS_PATH ??= join(here, '../_tools/browsers');
const require = createRequire(join(here, '../package.json'));
const { chromium } = require('playwright');

const server = await start(0);
const base = `http://localhost:${server.address().port}`;
const out = join(here, 'export');

const jobs = [
  // [file, scene, query, width, height, scale]
  ['twitch/offline.png', 'offline', 'blank', 1920, 1080, 1],
  ['twitch/profile-banner.png', 'profile', 'blank', 1200, 480, 1],
  ...['starting', 'pause', 'ending', 'casters-1', 'casters-2', 'casters-3', 'interview-0', 'interview-1', 'interview-2', 'interview-3'].map((f) => {
    const [scene, n] = f.split('-');
    const q = n === undefined ? 'blank' : `blank&${scene === 'casters' ? 'casters' : 'hosts'}=${n}`;
    return [`frames/${f}.png`, scene, q, 1920, 1080, 1];
  }),
  ...['starting', 'pause', 'ending', 'matchup', 'casters', 'interview'].map((s) => [`preview/${s}.png`, s, 'demo', 1920, 1080, 1]),
  ['preview/ending-won.png', 'ending', 'demo&won', 1920, 1080, 1],
  ...[1, 3, 5].flatMap((bo) => [
    [`preview/veto-bo${bo}.png`, 'veto', `demo&bo=${bo}`, 1920, 1080, 1],
    [`preview/maps-bo${bo}.png`, 'maps', `demo&bo=${bo}`, 1920, 1080, 1],
    [`preview/ingame-bo${bo}.png`, 'ingame', `demo&bo=${bo}`, 1920, 1080, 1],
  ]),
  ['preview/ingame-cams.png', 'ingame', 'demo&cams', 1920, 1080, 1],
  ['preview/casters-3.png', 'casters', 'demo&casters=3', 1920, 1080, 1],
  ['preview/interview-3.png', 'interview', 'demo&hosts=3', 1920, 1080, 1],
];
// Twitch's panels: a header image each, the text under it is typed on Twitch.
const PANELS = ['À propos', 'Discord', 'Règlement', 'Classements', 'Planning', 'MLB Group'];
PANELS.forEach((p) => {
  const slug = p.normalize('NFD').replace(/[^\w ]/g, '').trim().toLowerCase().replace(/ +/g, '-');
  jobs.push([`twitch/panel-${slug}.png`, 'panel', `blank&text=${encodeURIComponent(p)}`, 320, 80, 2]);
});

const browser = await chromium.launch();
for (const [file, scene, q, width, height, scale] of jobs) {
  const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: scale });
  await page.goto(`${base}/scene/${scene}?still&${q}`);
  await page.waitForSelector('body[data-ready]');
  await page.evaluate(async () => {
    await document.fonts.ready;
    await Promise.all([...document.images].map((i) => i.decode().catch(() => {})));
  });
  const path = join(out, file);
  await mkdir(dirname(path), { recursive: true });
  await page.locator('#stage').screenshot({ path, omitBackground: true });
  await page.close();
  console.log(file);
}
await browser.close();
server.close();
