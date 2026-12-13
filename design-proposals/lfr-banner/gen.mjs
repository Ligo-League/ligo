// LFR's X banner (maintainer, 13 December 2026): the direction for LFR's images (M-17).
// Run: node gen.mjs && node shot.mjs. Logos come from data/assets/brand (not in git).
// Builds banner.html: a 1500x500 Twitter header for LFR on Ligo's dark look,
// over a topographic heightmap drawn with marching squares.
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const repo = join(here, '../..');
const W = 1500;
const H = 500;

// ---------- heightfield ----------
function rng(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const SEED = Number(process.env.SEED ?? 62);
const rand = rng(SEED);
const G = 64;
const lattice = Array.from({ length: G * G }, () => rand());
const fade = (t) => t * t * t * (t * (t * 6 - 15) + 10);
function vnoise(x, y) {
  const xi = Math.floor(x), yi = Math.floor(y);
  const xf = x - xi, yf = y - yi;
  const at = (i, j) => lattice[(((j % G) + G) % G) * G + (((i % G) + G) % G)];
  const u = fade(xf), v = fade(yf);
  const a = at(xi, yi), b = at(xi + 1, yi), c = at(xi, yi + 1), d = at(xi + 1, yi + 1);
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
}
function fbm(x, y) {
  let sum = 0, amp = 0.5, f = 1;
  for (let o = 0; o < 3; o++) {
    sum += amp * vnoise(x * f, y * f);
    f *= 2.03;
    amp *= 0.5;
  }
  return sum;
}
// A summit behind the LFR logo, so the rings close around it.
const PEAK = { x: 560, y: 250 };
function height(px, py) {
  const x = px / 380, y = py / 380;
  const wx = fbm(x + 3.1, y + 7.7) * 1.1;
  const wy = fbm(x + 11.3, y + 2.9) * 1.1;
  const n = fbm(x + wx, y + wy);
  const dx = (px - PEAK.x) / 330, dy = (py - PEAK.y) / 260;
  const peak = 0.42 * Math.exp(-(dx * dx + dy * dy));
  return n + peak;
}

const STEP = 4;
const cols = Math.ceil(W / STEP) + 1;
const rows = Math.ceil(H / STEP) + 1;
const field = new Float64Array(cols * rows);
let lo = Infinity, hi = -Infinity;
for (let j = 0; j < rows; j++)
  for (let i = 0; i < cols; i++) {
    const v = height(i * STEP, j * STEP);
    field[j * cols + i] = v;
    lo = Math.min(lo, v);
    hi = Math.max(hi, v);
  }

// ---------- marching squares ----------
function contour(level) {
  const segs = [];
  const f = (i, j) => field[j * cols + i];
  const lerp = (a, b) => (level - a) / (b - a);
  for (let j = 0; j < rows - 1; j++)
    for (let i = 0; i < cols - 1; i++) {
      const tl = f(i, j), tr = f(i + 1, j), br = f(i + 1, j + 1), bl = f(i, j + 1);
      const c = (tl > level ? 8 : 0) | (tr > level ? 4 : 0) | (br > level ? 2 : 0) | (bl > level ? 1 : 0);
      if (c === 0 || c === 15) continue;
      const x = i * STEP, y = j * STEP;
      const T = [x + STEP * lerp(tl, tr), y];
      const R = [x + STEP, y + STEP * lerp(tr, br)];
      const B = [x + STEP * lerp(bl, br), y + STEP];
      const L = [x, y + STEP * lerp(tl, bl)];
      const centre = (tl + tr + br + bl) / 4 > level;
      switch (c) {
        case 1: case 14: segs.push([L, B]); break;
        case 2: case 13: segs.push([B, R]); break;
        case 3: case 12: segs.push([L, R]); break;
        case 4: case 11: segs.push([T, R]); break;
        case 6: case 9: segs.push([T, B]); break;
        case 7: case 8: segs.push([L, T]); break;
        case 5: centre ? segs.push([L, T], [B, R]) : segs.push([L, B], [T, R]); break;
        case 10: centre ? segs.push([T, R], [L, B]) : segs.push([L, T], [B, R]); break;
      }
    }
  return joinSegments(segs);
}

// Chain segments into polylines so strokes join cleanly.
function joinSegments(segs) {
  const key = (p) => `${p[0].toFixed(2)},${p[1].toFixed(2)}`;
  const ends = new Map();
  segs.forEach((s, idx) => {
    for (const k of [key(s[0]), key(s[1])]) {
      if (!ends.has(k)) ends.set(k, []);
      ends.get(k).push(idx);
    }
  });
  const used = new Uint8Array(segs.length);
  const lines = [];
  const extend = (line, atEnd) => {
    for (;;) {
      const tip = atEnd ? line[line.length - 1] : line[0];
      const next = (ends.get(key(tip)) ?? []).find((n) => !used[n]);
      if (next === undefined) return;
      used[next] = 1;
      const [a, b] = segs[next];
      const p = key(a) === key(tip) ? b : a;
      atEnd ? line.push(p) : line.unshift(p);
    }
  };
  segs.forEach((s, idx) => {
    if (used[idx]) return;
    used[idx] = 1;
    const line = [s[0], s[1]];
    extend(line, true);
    extend(line, false);
    lines.push(line);
  });
  return lines
    .filter((l) => l.length > 3)
    .map((l) => 'M' + l.map((p) => `${p[0].toFixed(1)} ${p[1].toFixed(1)}`).join('L'))
    .join('');
}

const LEVELS = 26;
let minor = '', major = '';
for (let k = 1; k < LEVELS; k++) {
  const level = lo + ((hi - lo) * k) / LEVELS;
  const d = contour(level);
  if (k % 5 === 0) major += d;
  else minor += d;
}

// ---------- assets ----------
const dataUri = (path, mime) => `data:${mime};base64,${readFileSync(path).toString('base64')}`;
const assets = join(repo, 'data/assets/brand');
const lfr = dataUri(join(assets, 'lfr.png'), 'image/png');
const cup = dataUri(join(assets, 'coupe-de-france.png'), 'image/png');
const MIME = { png: 'image/png', svg: 'image/svg+xml', webp: 'image/webp', jpg: 'image/jpeg', jpeg: 'image/jpeg', avif: 'image/avif' };
const mlbPath = Object.keys(MIME).map((ext) => join(assets, `mlb-group.${ext}`)).find(existsSync);
const mlb = mlbPath
  ? `<img class="mlb-logo knockout" src="${dataUri(mlbPath, MIME[mlbPath.split('.').pop()])}" alt="MLB Group">`
  : `<span class="mlb-word">MLB&nbsp;GROUP</span>`;
const fonts = `${repo}/apps/server/src/web/static/fonts`;

const html = `<!doctype html>
<html lang="fr">
<head>
<meta charset="utf-8">
<title>LFR banner</title>
<style>
@font-face { font-family: 'IBM Plex Sans'; src: url('file://${fonts}/IBMPlexSans-wdth-wght.ttf') format('truetype'); font-weight: 100 700; font-stretch: 75% 100%; }
@font-face { font-family: 'IBM Plex Mono'; src: url('file://${fonts}/IBMPlexMono-Regular.ttf') format('truetype'); }
:root {
  /* Ligo's dark look (apps/server/src/web/static/site.css) */
  --bar: #0b0c0d; --page: #121416; --panel: #1a1d20; --line: #33373b; --line-strong: #464b50;
  --text: #e6e8ea; --muted: #a3a9af; --faint: #858b91;
  /* LFR's theme */
  --primary: #14306b; --secondary: #d3263a; --accent: #2f6fe0;
}
html, body { margin: 0; background: var(--bar); }
.banner {
  position: relative; width: ${W}px; height: ${H}px; overflow: hidden;
  background: radial-gradient(120% 140% at 37% 50%, var(--page) 0%, var(--bar) 75%);
  font-family: 'IBM Plex Sans', sans-serif; color: var(--text);
}
svg.topo { position: absolute; inset: 0; }
.content { position: absolute; inset: 0; }

/* LFR mark and name */
.lfr { position: absolute; left: 440px; top: 125px; width: 250px; height: 250px;
  filter: drop-shadow(0 10px 30px rgba(0,0,0,.6)); }
.title { position: absolute; left: 730px; top: 150px; }
.title h1 { margin: 0; font-size: 156px; line-height: .82; font-weight: 700; font-stretch: 75%;
  letter-spacing: -0.01em; }
.title .game { margin-top: 18px; font-size: 23px; font-weight: 600; font-stretch: 88%;
  letter-spacing: .26em; text-transform: uppercase; color: var(--muted); }
.title .flag { display: flex; width: 132px; height: 4px; margin-top: 18px; }
.title .flag i { flex: 1; }
.title .divs { margin-top: 14px; font-size: 17px; font-weight: 500; font-stretch: 88%;
  letter-spacing: .14em; text-transform: uppercase; color: var(--faint); }
.title .divs b { color: var(--line-strong); font-weight: 400; margin: 0 .5em; }

/* Right: the cup, then the organiser */
.rule { position: absolute; left: 1195px; top: 120px; width: 1px; height: 260px;
  background: linear-gradient(transparent, var(--line-strong) 20%, var(--line-strong) 80%, transparent); }
.cup { position: absolute; left: 1240px; top: 108px; width: 200px; text-align: center; }
.cup img { width: 150px; height: 150px; filter: drop-shadow(0 8px 22px rgba(0,0,0,.65)); }
.cup span { display: block; margin-top: 4px; font-size: 14px; font-weight: 600; font-stretch: 88%;
  letter-spacing: .22em; text-transform: uppercase; color: var(--muted); }
.org { position: absolute; left: 1240px; top: 318px; width: 200px; text-align: center; }
.org small { display: block; font-size: 11px; font-stretch: 88%; letter-spacing: .24em;
  text-transform: uppercase; color: var(--faint); margin-bottom: 8px; }
.mlb-logo { max-width: 150px; max-height: 52px; }
.mlb-word { font-size: 24px; font-weight: 700; font-stretch: 80%; letter-spacing: .12em; }

/* Ligo's accent strip, in LFR's colours */
.strip { position: absolute; left: 0; right: 0; bottom: 0; height: 5px; display: flex; }
.strip i { flex: 1; }
</style>
</head>
<body>
<div class="banner">
  <svg class="topo" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" aria-hidden="true">
    <defs>
      <linearGradient id="tint" x1="0" x2="${W}" y1="0" y2="0" gradientUnits="userSpaceOnUse">
        <stop offset="0" stop-color="#2f6fe0"/>
        <stop offset=".38" stop-color="#9aa3ad"/>
        <stop offset=".62" stop-color="#9aa3ad"/>
        <stop offset="1" stop-color="#d3263a"/>
      </linearGradient>
      <radialGradient id="fade" cx="${PEAK.x}" cy="${PEAK.y}" r="${W * 0.7}" gradientUnits="userSpaceOnUse">
        <stop offset="0" stop-color="#fff" stop-opacity=".55"/>
        <stop offset=".55" stop-color="#fff" stop-opacity="1"/>
        <stop offset="1" stop-color="#fff" stop-opacity=".7"/>
      </radialGradient>
      <mask id="m"><rect width="${W}" height="${H}" fill="url(#fade)"/></mask>
    </defs>
    <g mask="url(#m)" fill="none" stroke="url(#tint)" stroke-linejoin="round" stroke-linecap="round">
      <path d="${minor}" stroke-width="1" opacity=".16"/>
      <path d="${major}" stroke-width="1.6" opacity=".34"/>
    </g>
  </svg>
  <div class="content">
    <img class="lfr" src="${lfr}" alt="LFR">
    <div class="title">
      <h1>LFR</h1>
      <div class="game">Rainbow Six Siege</div>
      <div class="flag"><i style="background:#2f6fe0"></i><i style="background:#e6e8ea"></i><i style="background:#d3263a"></i></div>
      <div class="divs">Ligue 1<b>·</b>Ligue 2</div>
    </div>
    <div class="rule"></div>
    <div class="cup"><img src="${cup}" alt=""><span>Coupe de France</span></div>
    <div class="org"><small>Organisé par</small>${mlb}</div>
  </div>
  <div class="strip"><i style="background:#14306b"></i><i style="background:#e6e8ea"></i><i style="background:#d3263a"></i></div>
</div>
<script>
// Removes a black background ("colour to alpha" against black, as GIMP does): each pixel's
// alpha becomes its brightest channel and its colour is divided back up, so anti-aliased
// edges and glows keep their shape instead of leaving a dark fringe. Only runs when the
// image's corners are opaque and near black, so a logo already on transparency is left alone.
async function knockout(img) {
  await img.decode();
  const c = document.createElement('canvas');
  c.width = img.naturalWidth; c.height = img.naturalHeight;
  const ctx = c.getContext('2d');
  ctx.drawImage(img, 0, 0);
  const data = ctx.getImageData(0, 0, c.width, c.height);
  const px = data.data;
  const at = (x, y) => (y * c.width + x) * 4;
  const corners = [at(0, 0), at(c.width - 1, 0), at(0, c.height - 1), at(c.width - 1, c.height - 1)];
  const blackBg = corners.every((i) => px[i + 3] > 250 && Math.max(px[i], px[i + 1], px[i + 2]) < 40);
  if (!blackBg) return;
  const floor = 24; // the background's noise: anything this dark becomes fully transparent
  for (let i = 0; i < px.length; i += 4) {
    const m = Math.max(px[i], px[i + 1], px[i + 2]);
    const a = Math.max(0, (m - floor) / (255 - floor));
    if (a === 0) { px[i + 3] = 0; continue; }
    for (let k = 0; k < 3; k++) px[i + k] = Math.min(255, px[i + k] / (m / 255));
    px[i + 3] = Math.round(a * px[i + 3]);
  }
  ctx.putImageData(data, 0, 0);
  img.src = c.toDataURL('image/png');
  await img.decode();
}
window.ready = Promise.all([...document.querySelectorAll('img.knockout')].map(knockout));
</script>
</body>
</html>`;
writeFileSync(join(here, 'banner.html'), html);
console.log(`banner.html written (${(html.length / 1024).toFixed(0)} KB, mlb: ${mlbPath ? 'logo' : 'text'})`);
