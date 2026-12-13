// Renders banner.html to PNG at 1x (1500x500) and 2x (3000x1000).
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
process.env.PLAYWRIGHT_BROWSERS_PATH ??= join(here, '../_tools/browsers');
const require = createRequire(join(here, '../package.json'));
const { chromium } = require('playwright');

const browser = await chromium.launch();
for (const scale of [1, 2]) {
  const page = await browser.newPage({ viewport: { width: 1500, height: 500 }, deviceScaleFactor: scale });
  await page.goto('file://' + join(here, 'banner.html'));
  await page.evaluate(async () => { await document.fonts.ready; await window.ready; });
  const out = join(here, scale === 1 ? 'lfr-banner.png' : 'lfr-banner@2x.png');
  await page.locator('.banner').screenshot({ path: out });
  console.log(out);
}
await browser.close();
