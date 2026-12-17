import type { ImageTheme } from './theme.ts';

// The contour lines behind every picture, as the stream overlays draw them: the same relief, seed
// and colours, with fewer and fainter lines, as `apps/server/src/web/static/topo.js`, which draws them in the browser. Kept
// apart, so that a change made for the pictures never reaches a scene on air.

type Point = readonly [number, number];
type Segment = readonly [Point, Point];
interface Field {
  values: Float64Array;
  columns: number;
  rows: number;
  low: number;
  high: number;
}

const STEP = 8;
/** Fewer than on the stream, and fainter: a picture is seen small, where lines close up. */
const LEVELS = 15;
const GRID = 64;

/** A small seeded generator (mulberry32): the same relief on every picture. */
function random(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let value = state;
    value = Math.imul(value ^ (value >>> 15), value | 1);
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
  };
}

function relief(width: number, height: number): Field {
  const next = random(62);
  const lattice = Float64Array.from({ length: GRID * GRID }, () => next());
  const at = (x: number, y: number) =>
    lattice[(((y % GRID) + GRID) % GRID) * GRID + (((x % GRID) + GRID) % GRID)] ?? 0;
  const fade = (value: number) => value * value * value * (value * (value * 6 - 15) + 10);
  const noise = (x: number, y: number) => {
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
  const fractal = (x: number, y: number) => {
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
  const columns = Math.ceil(width / STEP) + 1;
  const rows = Math.ceil(height / STEP) + 1;
  const values = new Float64Array(columns * rows);
  let low = Infinity;
  let high = -Infinity;
  for (let row = 0; row < rows; row += 1) {
    for (let column = 0; column < columns; column += 1) {
      const px = column * STEP;
      const py = row * STEP;
      const x = px / 620;
      const y = py / 620;
      const hill = Math.exp(
        -(
          ((px - width * 0.5) / (width * 0.22)) ** 2 +
          ((py - height * 0.45) / (height * 0.5)) ** 2
        ),
      );
      const value =
        fractal(x + fractal(x + 3.1, y + 7.7) * 1.1, y + fractal(x + 11.3, y + 2.9) * 1.1) +
        0.42 * hill;
      values[row * columns + column] = value;
      low = Math.min(low, value);
      high = Math.max(high, value);
    }
  }
  return { values, columns, rows, low, high };
}

/** The segments joined end to end, as one SVG path; specks are left out. */
function joined(segments: readonly Segment[]): string {
  const key = (point: Point) => `${point[0].toFixed(2)},${point[1].toFixed(2)}`;
  const ends = new Map<string, number[]>();
  segments.forEach((segment, index) => {
    for (const point of segment) {
      const known = ends.get(key(point));
      if (known) known.push(index);
      else ends.set(key(point), [index]);
    }
  });
  const used = new Set<number>();
  /** The line's points after `tip`, as far as segments follow one another. */
  const follow = (tip: Point): Point[] => {
    const line: Point[] = [];
    let last = tip;
    for (;;) {
      const next = ends.get(key(last))?.find((index) => !used.has(index));
      const segment = next === undefined ? undefined : segments[next];
      if (next === undefined || !segment) return line;
      used.add(next);
      last = key(segment[0]) === key(last) ? segment[1] : segment[0];
      line.push(last);
    }
  };
  let path = '';
  segments.forEach((segment, index) => {
    if (used.has(index)) return;
    used.add(index);
    const after = follow(segment[1]);
    const line = [...follow(segment[0]).reverse(), ...segment, ...after];
    if (line.length > 3)
      path += `M${line.map(([x, y]) => `${x.toFixed(1)} ${y.toFixed(1)}`).join('L')}`;
  });
  return path;
}

/** Marching squares: where the relief crosses `level`. */
function contour(field: Field, level: number): string {
  const segments: Segment[] = [];
  const at = (column: number, row: number) => field.values[row * field.columns + column] ?? 0;
  const ratio = (a: number, b: number) => (level - a) / (b - a);
  for (let row = 0; row < field.rows - 1; row += 1) {
    for (let column = 0; column < field.columns - 1; column += 1) {
      const a = at(column, row);
      const b = at(column + 1, row);
      const c = at(column + 1, row + 1);
      const d = at(column, row + 1);
      const x = column * STEP;
      const y = row * STEP;
      const crossings: Point[] = [];
      if (a > level !== b > level) crossings.push([x + STEP * ratio(a, b), y]);
      if (b > level !== c > level) crossings.push([x + STEP, y + STEP * ratio(b, c)]);
      if (d > level !== c > level) crossings.push([x + STEP * ratio(d, c), y + STEP]);
      if (a > level !== d > level) crossings.push([x, y + STEP * ratio(a, d)]);
      const [first, second, third, fourth] = crossings;
      if (first && second && third && fourth) {
        // A saddle, crossed on all four sides (top, right, bottom, left): its middle decides.
        if ((a + b + c + d) / 4 > level === a > level)
          segments.push([first, second], [third, fourth]);
        else segments.push([first, fourth], [second, third]);
      } else if (first && second) segments.push([first, second]);
    }
  }
  return joined(segments);
}

/** Lines already worked out, by size: the frames are few, and each takes about 0.1 s. */
const drawn = new Map<string, { minor: string; major: string }>();

function contours(width: number, height: number): { minor: string; major: string } {
  const key = `${String(width)}x${String(height)}`;
  const known = drawn.get(key);
  if (known) return known;
  const field = relief(width, height);
  const lines = { minor: '', major: '' };
  for (let index = 1; index < LEVELS; index += 1) {
    const path = contour(field, field.low + ((field.high - field.low) * index) / LEVELS);
    if (index % 5 === 0) lines.major += path;
    else lines.minor += path;
  }
  drawn.set(key, lines);
  return lines;
}

/** The background of a picture of this size, as the SVG elements to put before its content. */
export function topoBackdrop(
  width: number,
  height: number,
  theme: Pick<ImageTheme, 'background' | 'sides'>,
): string {
  const { minor, major } = contours(width, height);
  const centre = `cx="${String(width / 2)}" cy="${String(height * 0.45)}" gradientUnits="userSpaceOnUse"`;
  const radius = Math.max(width, height) * 0.75;
  const [left, right] = theme.sides;
  return (
    `<defs><linearGradient id="topo-tint" x1="0" y1="0" x2="${String(width)}" y2="0" gradientUnits="userSpaceOnUse">` +
    `<stop offset="0" stop-color="${left}"/><stop offset=".38" stop-color="#9aa3ad"/>` +
    `<stop offset=".62" stop-color="#9aa3ad"/><stop offset="1" stop-color="${right}"/></linearGradient>` +
    `<radialGradient id="topo-bg" ${centre} r="${String(radius)}"><stop offset="0" stop-color="#121416"/>` +
    `<stop offset=".75" stop-color="${theme.background}"/></radialGradient></defs>` +
    `<rect width="${String(width)}" height="${String(height)}" fill="url(#topo-bg)"/>` +
    `<g fill="none" stroke="url(#topo-tint)" stroke-linejoin="round" stroke-linecap="round">` +
    `<path d="${minor}" stroke-width="1" opacity=".11"/>` +
    `<path d="${major}" stroke-width="1.3" opacity=".2"/></g>`
  );
}
