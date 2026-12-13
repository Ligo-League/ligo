const SVG_NS = 'http://www.w3.org/2000/svg';

function random(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let value = state;
    value = Math.imul(value ^ (value >>> 15), value | 1);
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
  };
}

function makeField(width, height, step) {
  const rand = random(62);
  const gridSize = 64;
  const lattice = Array.from({ length: gridSize * gridSize }, () => rand());
  const fade = (value) => value * value * value * (value * (value * 6 - 15) + 10);
  const at = (x, y) =>
    lattice[
      (((y % gridSize) + gridSize) % gridSize) * gridSize + (((x % gridSize) + gridSize) % gridSize)
    ];
  const noise = (x, y) => {
    const xi = Math.floor(x);
    const yi = Math.floor(y);
    const u = fade(x - xi);
    const v = fade(y - yi);
    const a = at(xi, yi);
    const b = at(xi + 1, yi);
    const c = at(xi, yi + 1);
    const d = at(xi + 1, yi + 1);
    return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
  };
  const fractal = (x, y) => {
    let sum = 0;
    let amplitude = 0.5;
    let frequency = 1;
    for (let octave = 0; octave < 3; octave += 1) {
      sum += amplitude * noise(x * frequency, y * frequency);
      frequency *= 2.03;
      amplitude *= 0.5;
    }
    return sum;
  };
  const columns = Math.ceil(width / step) + 1;
  const rows = Math.ceil(height / step) + 1;
  const values = new Float64Array(columns * rows);
  let low = Infinity;
  let high = -Infinity;
  for (let row = 0; row < rows; row += 1) {
    for (let column = 0; column < columns; column += 1) {
      const px = column * step;
      const py = row * step;
      const x = px / 480;
      const y = py / 480;
      const value =
        fractal(x + fractal(x + 3.1, y + 7.7) * 1.1, y + fractal(x + 11.3, y + 2.9) * 1.1) +
        0.42 *
          Math.exp(
            -(
              ((px - width * 0.5) / (width * 0.22)) ** 2 +
              ((py - height * 0.45) / (height * 0.5)) ** 2
            ),
          );
      values[row * columns + column] = value;
      low = Math.min(low, value);
      high = Math.max(high, value);
    }
  }
  return { values, columns, rows, step, low, high };
}

function joinSegments(segments) {
  const pointKey = (point) => `${point[0].toFixed(2)},${point[1].toFixed(2)}`;
  const ends = new Map();
  segments.forEach((segment, index) => {
    for (const point of segment) {
      const key = pointKey(point);
      if (!ends.has(key)) ends.set(key, []);
      ends.get(key).push(index);
    }
  });
  const used = new Uint8Array(segments.length);
  const extend = (line, atEnd) => {
    for (;;) {
      const tip = atEnd ? line[line.length - 1] : line[0];
      const next = (ends.get(pointKey(tip)) ?? []).find((index) => !used[index]);
      if (next === undefined) return;
      used[next] = 1;
      const [first, second] = segments[next];
      const point = pointKey(first) === pointKey(tip) ? second : first;
      if (atEnd) line.push(point);
      else line.unshift(point);
    }
  };
  let path = '';
  segments.forEach((segment, index) => {
    if (used[index]) return;
    used[index] = 1;
    const line = [segment[0], segment[1]];
    extend(line, true);
    extend(line, false);
    if (line.length > 3)
      path += `M${line.map((point) => `${point[0].toFixed(1)} ${point[1].toFixed(1)}`).join('L')}`;
  });
  return path;
}

function contour(field, level) {
  const segments = [];
  const valueAt = (x, y) => field.values[y * field.columns + x];
  const ratio = (a, b) => (level - a) / (b - a);
  for (let row = 0; row < field.rows - 1; row += 1) {
    for (let column = 0; column < field.columns - 1; column += 1) {
      const topLeft = valueAt(column, row);
      const topRight = valueAt(column + 1, row);
      const bottomRight = valueAt(column + 1, row + 1);
      const bottomLeft = valueAt(column, row + 1);
      const code =
        (topLeft > level ? 8 : 0) |
        (topRight > level ? 4 : 0) |
        (bottomRight > level ? 2 : 0) |
        (bottomLeft > level ? 1 : 0);
      if (code === 0 || code === 15) continue;
      const x = column * field.step;
      const y = row * field.step;
      const top = [x + field.step * ratio(topLeft, topRight), y];
      const right = [x + field.step, y + field.step * ratio(topRight, bottomRight)];
      const bottom = [x + field.step * ratio(bottomLeft, bottomRight), y + field.step];
      const left = [x, y + field.step * ratio(topLeft, bottomLeft)];
      const middle = (topLeft + topRight + bottomRight + bottomLeft) / 4 > level;
      const lines = {
        1: [[left, bottom]],
        14: [[left, bottom]],
        2: [[bottom, right]],
        13: [[bottom, right]],
        3: [[left, right]],
        12: [[left, right]],
        4: [[top, right]],
        11: [[top, right]],
        6: [[top, bottom]],
        9: [[top, bottom]],
        7: [[left, top]],
        8: [[left, top]],
        5: middle
          ? [
              [left, top],
              [bottom, right],
            ]
          : [
              [left, bottom],
              [top, right],
            ],
        10: middle
          ? [
              [top, right],
              [left, bottom],
            ]
          : [
              [left, top],
              [bottom, right],
            ],
      }[code];
      if (lines) segments.push(...lines);
    }
  }
  return joinSegments(segments);
}

const element = (name, attributes = {}) => {
  const node = globalThis.document.createElementNS(SVG_NS, name);
  for (const [key, value] of Object.entries(attributes)) node.setAttribute(key, String(value));
  return node;
};

export function drawTopo(host) {
  const width = 1920;
  const height = 1080;
  const field = makeField(width + 120, height + 80, 8);
  let minor = '';
  let major = '';
  for (let index = 1; index < 26; index += 1) {
    const path = contour(field, field.low + ((field.high - field.low) * index) / 26);
    if (index % 5 === 0) major += path;
    else minor += path;
  }
  const svg = element('svg', {
    viewBox: `0 0 ${width} ${height}`,
    width,
    height,
    class: 'topo',
    'aria-hidden': 'true',
  });
  const defs = element('defs');
  const tint = element('linearGradient', {
    id: 'topo-tint',
    x1: 0,
    x2: width,
    y1: 0,
    y2: 0,
    gradientUnits: 'userSpaceOnUse',
  });
  for (const [offset, color] of [
    ['0', '#2f6fe0'],
    ['.38', '#9aa3ad'],
    ['.62', '#9aa3ad'],
    ['1', '#d3263a'],
  ])
    tint.append(element('stop', { offset, 'stop-color': color }));
  const background = element('radialGradient', {
    id: 'topo-bg',
    cx: width * 0.5,
    cy: height * 0.45,
    r: width * 0.75,
    gradientUnits: 'userSpaceOnUse',
  });
  background.append(
    element('stop', { offset: 0, 'stop-color': '#121416' }),
    element('stop', { offset: 0.75, 'stop-color': '#0b0c0d' }),
  );
  const fade = element('radialGradient', {
    id: 'topo-fade',
    cx: width * 0.5,
    cy: height * 0.45,
    r: width * 0.7,
    gradientUnits: 'userSpaceOnUse',
  });
  for (const [offset, opacity] of [
    [0, 0.55],
    [0.55, 1],
    [1, 0.7],
  ])
    fade.append(element('stop', { offset, 'stop-color': '#fff', 'stop-opacity': opacity }));
  const lineMask = element('mask', { id: 'topo-lines' });
  lineMask.append(
    element('rect', {
      x: -200,
      y: -200,
      width: width + 400,
      height: height + 400,
      fill: 'url(#topo-fade)',
    }),
  );
  const holes = element('mask', {
    id: 'topo-holes',
    maskUnits: 'userSpaceOnUse',
    x: 0,
    y: 0,
    width,
    height,
  });
  holes.append(element('rect', { width, height, fill: '#fff' }));
  defs.append(tint, background, fade, lineMask, holes);
  const all = element('g', { mask: 'url(#topo-holes)' });
  all.append(element('rect', { width, height, fill: 'url(#topo-bg)' }));
  const drift = element('g', { class: 'topo-drift' });
  const lines = element('g', {
    mask: 'url(#topo-lines)',
    fill: 'none',
    stroke: 'url(#topo-tint)',
    'stroke-linejoin': 'round',
    'stroke-linecap': 'round',
  });
  lines.append(
    element('path', { d: minor, 'stroke-width': 1, opacity: 0.16 }),
    element('path', { d: major, 'stroke-width': 1.6, opacity: 0.34 }),
  );
  drift.append(lines);
  all.append(drift);
  svg.append(defs, all);
  host.replaceChildren(svg);
  return svg;
}

export function setHoles(svg, rectangles, radius = 4) {
  const mask = svg.querySelector('#topo-holes');
  mask.querySelectorAll('.hole').forEach((hole) => hole.remove());
  for (const rectangle of rectangles)
    mask.append(
      element('rect', {
        class: 'hole',
        x: rectangle.x,
        y: rectangle.y,
        width: rectangle.width,
        height: rectangle.height,
        rx: radius,
        fill: '#000',
      }),
    );
}

const host = globalThis.document.querySelector('[data-topo]');
if (host && globalThis.document.querySelector('.overlay-stage')?.dataset.background === 'true') {
  const svg = drawTopo(host);
  const rectangles = [...globalThis.document.querySelectorAll('[data-camera-window]')].map(
    (window) => ({
      x: Number(window.dataset.x),
      y: Number(window.dataset.y),
      width: Number(window.dataset.width),
      height: Number(window.dataset.height),
    }),
  );
  setHoles(svg, rectangles);
}
