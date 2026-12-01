// Screenshots of the preview server (_build/preview-server.ts, port 3999), logged in as its owner.
//   node _build/shoot-ligo.ts <outdir> <width> /path1 /path2 ...
import { mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
process.env.PLAYWRIGHT_BROWSERS_PATH ??= join(ROOT, '_tools', 'browsers');
const { chromium } = await import('playwright');
const [out = 'shots', width = '1440', ...paths] = process.argv.slice(2);
mkdirSync(out, { recursive: true });
const BASE = 'http://127.0.0.1:3999';
const browser = await chromium.launch();
const context = await browser.newContext({ viewport: { width: Number(width), height: 900 } });
const page = await context.newPage();
// Log in through the fake OAuth: its address carries the state; come back with code "me".
const jar: string[] = [];
const keep = (response: Response) => {
  for (const cookie of response.headers.getSetCookie()) jar.push(cookie.split(';')[0] ?? '');
};
const start = await fetch(`${BASE}/auth/login?next=/me`, { redirect: 'manual' });
keep(start);
const state = new URL(start.headers.get('location') ?? '').searchParams.get('state') ?? '';
const back = await fetch(`${BASE}/auth/callback?code=me&state=${encodeURIComponent(state)}`, {
  redirect: 'manual',
  headers: { cookie: jar.join('; ') },
});
keep(back);
await context.addCookies(
  jar.filter((pair) => pair.includes('=')).map((pair) => {
    const at = pair.indexOf('=');
    return { name: pair.slice(0, at), value: pair.slice(at + 1), url: BASE };
  }),
);
for (const path of paths) {
  await page.goto(BASE + path, { waitUntil: 'networkidle' });
  const name = path.replace(/[^a-z0-9]+/gi, '_').replace(/^_|_$/g, '') || 'home';
  await page.screenshot({ path: join(out, `${name}-${width}.png`), fullPage: true });
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  console.log(path, overflow > 0 ? `OVERFLOW ${overflow}px` : 'ok');
}
await browser.close();
