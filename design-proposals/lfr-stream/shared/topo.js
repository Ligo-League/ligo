// The topographic height map of LFR's X banner (design-proposals/lfr-banner), for any size:
// warped value noise plus a summit, cut into contour lines by marching squares.

const SVG = 'http://www.w3.org/2000/svg';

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

function makeField({ width, height, seed, peak, scale, step }) {
  const rand = rng(seed);
  const G = 64;
  const lattice = Array.from({ length: G * G }, () => rand());
  const fade = (t) => t * t * t * (t * (t * 6 - 15) + 10);
  const at = (i, j) => lattice[(((j % G) + G) % G) * G + (((i % G) + G) % G)];
  const vnoise = (x, y) => {
    const xi = Math.floor(x), yi = Math.floor(y);
    const u = fade(x - xi), v = fade(y - yi);
    const a = at(xi, yi), b = at(xi + 1, yi), c = at(xi, yi + 1), d = at(xi + 1, yi + 1);
    return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
  };
  const fbm = (x, y) => {
    let sum = 0, amp = 0.5, f = 1;
    for (let o = 0; o < 3; o++) {
      sum += amp * vnoise(x * f, y * f);
      f *= 2.03;
      amp *= 0.5;
    }
    return sum;
  };
  const cols = Math.ceil(width / step) + 1;
  const rows = Math.ceil(height / step) + 1;
  const field = new Float64Array(cols * rows);
  let lo = Infinity, hi = -Infinity;
  for (let j = 0; j < rows; j++)
    for (let i = 0; i < cols; i++) {
      const px = i * step, py = j * step;
      const x = px / scale, y = py / scale;
      const n = fbm(x + fbm(x + 3.1, y + 7.7) * 1.1, y + fbm(x + 11.3, y + 2.9) * 1.1);
      let h = n;
      if (peak) {
        const dx = (px - peak.x) / peak.rx, dy = (py - peak.y) / peak.ry;
        h += (peak.amp ?? 0.42) * Math.exp(-(dx * dx + dy * dy));
      }
      field[j * cols + i] = h;
      lo = Math.min(lo, h);
      hi = Math.max(hi, h);
    }
  return { field, cols, rows, lo, hi, step };
}

function contour({ field, cols, rows, step }, level) {
  const segs = [];
  const f = (i, j) => field[j * cols + i];
  const t = (a, b) => (level - a) / (b - a);
  for (let j = 0; j < rows - 1; j++)
    for (let i = 0; i < cols - 1; i++) {
      const tl = f(i, j), tr = f(i + 1, j), br = f(i + 1, j + 1), bl = f(i, j + 1);
      const c = (tl > level ? 8 : 0) | (tr > level ? 4 : 0) | (br > level ? 2 : 0) | (bl > level ? 1 : 0);
      if (c === 0 || c === 15) continue;
      const x = i * step, y = j * step;
      const T = [x + step * t(tl, tr), y];
      const R = [x + step, y + step * t(tr, br)];
      const B = [x + step * t(bl, br), y + step];
      const L = [x, y + step * t(tl, bl)];
      const mid = (tl + tr + br + bl) / 4 > level;
      switch (c) {
        case 1: case 14: segs.push([L, B]); break;
        case 2: case 13: segs.push([B, R]); break;
        case 3: case 12: segs.push([L, R]); break;
        case 4: case 11: segs.push([T, R]); break;
        case 6: case 9: segs.push([T, B]); break;
        case 7: case 8: segs.push([L, T]); break;
        case 5: mid ? segs.push([L, T], [B, R]) : segs.push([L, B], [T, R]); break;
        case 10: mid ? segs.push([T, R], [L, B]) : segs.push([L, T], [B, R]); break;
      }
    }
  return join(segs);
}

// Chains segments into polylines so the strokes join cleanly.
function join(segs) {
  const key = (p) => `${p[0].toFixed(2)},${p[1].toFixed(2)}`;
  const ends = new Map();
  segs.forEach((s, i) => {
    for (const k of [key(s[0]), key(s[1])]) {
      if (!ends.has(k)) ends.set(k, []);
      ends.get(k).push(i);
    }
  });
  const used = new Uint8Array(segs.length);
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
  let d = '';
  segs.forEach((s, i) => {
    if (used[i]) return;
    used[i] = 1;
    const line = [s[0], s[1]];
    extend(line, true);
    extend(line, false);
    if (line.length > 3) d += 'M' + line.map((p) => `${p[0].toFixed(1)} ${p[1].toFixed(1)}`).join('L');
  });
  return d;
}

const el = (name, attrs = {}) => {
  const e = document.createElementNS(SVG, name);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, String(v));
  return e;
};

/**
 * Draws the background into `host`: the dark gradient and the contour lines, in one SVG whose
 * mask can cut transparent holes (for webcams under the page in OBS: see setHoles).
 */
export function drawTopo(host, opts = {}) {
  const width = opts.width ?? 1920;
  const height = opts.height ?? 1080;
  const peak = opts.peak ?? { x: width * 0.5, y: height * 0.45, rx: width * 0.22, ry: height * 0.5 };
  const data = makeField({
    width: width + 120, // drawn wider than the page, so the slow drift never shows an edge
    height: height + 80,
    seed: opts.seed ?? 62,
    peak,
    scale: opts.scale ?? Math.max(380, width / 4),
    step: opts.step ?? (width > 1600 ? 6 : 4),
  });
  const levels = opts.levels ?? 26;
  let minor = '', major = '';
  for (let k = 1; k < levels; k++) {
    const d = contour(data, data.lo + ((data.hi - data.lo) * k) / levels);
    if (k % 5 === 0) major += d;
    else minor += d;
  }

  const svg = el('svg', { viewBox: `0 0 ${width} ${height}`, width, height, class: 'topo', 'aria-hidden': 'true' });
  const defs = el('defs');
  const grad = el('linearGradient', { id: 'topo-tint', x1: 0, x2: width, y1: 0, y2: 0, gradientUnits: 'userSpaceOnUse' });
  [['0', '#2f6fe0'], ['.38', '#9aa3ad'], ['.62', '#9aa3ad'], ['1', '#d3263a']].forEach(([o, c]) =>
    grad.append(el('stop', { offset: o, 'stop-color': c })),
  );
  const bg = el('radialGradient', { id: 'topo-bg', cx: peak.x, cy: peak.y, r: width * 0.75, gradientUnits: 'userSpaceOnUse' });
  bg.append(el('stop', { offset: 0, 'stop-color': '#121416' }), el('stop', { offset: 0.75, 'stop-color': '#0b0c0d' }));
  const fade = el('radialGradient', { id: 'topo-fade', cx: peak.x, cy: peak.y, r: width * 0.7, gradientUnits: 'userSpaceOnUse' });
  [[0, 0.55], [0.55, 1], [1, 0.7]].forEach(([o, a]) =>
    fade.append(el('stop', { offset: o, 'stop-color': '#fff', 'stop-opacity': a })),
  );
  const lineMask = el('mask', { id: 'topo-lines' });
  lineMask.append(el('rect', { x: -200, y: -200, width: width + 400, height: height + 400, fill: 'url(#topo-fade)' }));
  // White shows the background; black rectangles (setHoles) make it transparent.
  const holes = el('mask', { id: 'topo-holes', maskUnits: 'userSpaceOnUse', x: 0, y: 0, width, height });
  holes.append(el('rect', { width, height, fill: '#fff' }));
  defs.append(grad, bg, fade, lineMask, holes);

  const all = el('g', { mask: 'url(#topo-holes)' });
  all.append(el('rect', { width, height, fill: 'url(#topo-bg)' }));
  const drift = el('g', { class: 'topo-drift' });
  const lines = el('g', { mask: 'url(#topo-lines)', fill: 'none', stroke: 'url(#topo-tint)', 'stroke-linejoin': 'round', 'stroke-linecap': 'round' });
  lines.append(
    el('path', { d: minor, 'stroke-width': 1, opacity: opts.minorOpacity ?? 0.16 }),
    el('path', { d: major, 'stroke-width': 1.6, opacity: opts.majorOpacity ?? 0.34 }),
  );
  drift.append(lines);
  all.append(drift);
  svg.append(defs, all);
  host.replaceChildren(svg);
  return svg;
}

/** Cuts transparent holes in the background, one per rectangle (page coordinates). */
export function setHoles(svg, rects, radius = 4) {
  const mask = svg.querySelector('#topo-holes');
  mask.querySelectorAll('.hole').forEach((h) => h.remove());
  for (const r of rects)
    mask.append(el('rect', { class: 'hole', x: r.x, y: r.y, width: r.width, height: r.height, rx: radius, fill: '#000' }));
}
