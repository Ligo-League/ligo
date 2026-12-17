import { Resvg } from '@resvg/resvg-js';
import type { ImageLook } from './theme.ts';

// Logos uploaded on the website are drawn into a square at the size images and pages use (design
// doc section 11), centred, transparent around. resvg decodes the PNG: no other image library.

/**
 * The logo drawn into a `size` × `size` PNG. Throws when the file cannot be decoded: resvg skips
 * an image it cannot read, which leaves nothing but transparency.
 */
export function squareLogo(png: Uint8Array, size: number): Uint8Array {
  const href = `data:image/png;base64,${Buffer.from(png).toString('base64')}`;
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" width="${String(size)}" height="${String(size)}">` +
    `<image href="${href}" width="${String(size)}" height="${String(size)}" ` +
    'preserveAspectRatio="xMidYMid meet"/></svg>';
  const rendered = new Resvg(svg).render();
  const { pixels } = rendered;
  let visible = false;
  // RGBA: every fourth byte is a pixel's alpha.
  for (let index = 3; index < pixels.length && !visible; index += 4) visible = pixels[index] !== 0;
  if (!visible) throw new Error('The logo could not be decoded, or shows nothing');
  return rendered.asPng();
}

/** The website's panels and text in each look; the pictures and the stream use the dark one. */
export const LOGO_LOOKS = {
  light: { surface: '#FFFFFF', text: '#1D2023' },
  dark: { surface: '#1A1D20', text: '#E6E8EA' },
} as const;

// Nothing is ever drawn behind a logo (maintainer, 15 December 2026): a light tile hid the white
// ones. Most logos read as they are on both looks (M-65). One that would mostly vanish (a black logo on the dark look, a white one on the light look) is adapted.
// The figures below were set on the 33 logos of LFR's and LFV's teams and leagues.

/** Below this contrast with the background, a pixel is lost. Light greys show sooner on white. */
const LOST_BELOW: Record<ImageLook, number> = { dark: 1.6, light: 1.35 };
/** A logo is adapted when this share of it is lost, */
const LOST_SHARE = 0.35;
/** and this share is lost more than `EDGE` pixels away from a part that shows. */
const LOST_FAR_SHARE = 0.1;
const EDGE = 3;
/** Above this share of its own rectangle, a logo is a picture with its own background. */
const FULL_PICTURE = 0.95;
/** A pixel less opaque than this is outside the logo. */
const SOLID = 0.35;
/** A pixel at least this opaque has the logo's own colour; below, it blends at an edge. */
const FULL = 0.95;
/** Flat: this share of the lost parts is grey, black or white, and within `FLAT_SPREAD`. */
const FLAT_SHARE = 0.85;
const FLAT_SPREAD = 40;
/** The room an outline needs around the logo, and its width, for a 128 px logo. */
const OUTLINE_INSET = 4;
const OUTLINE_WIDTH = 1.6;

const linear = (channel: number) => {
  const value = channel / 255;
  return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
};
const luminance = ([r, g, b]: Rgb) => 0.2126 * linear(r) + 0.7152 * linear(g) + 0.0722 * linear(b);
/** WCAG's contrast ratio between two luminances. */
const contrast = (a: number, b: number) => (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);

type Rgb = readonly [number, number, number];
const rgb = (hex: string): Rgb => [
  parseInt(hex.slice(1, 3), 16),
  parseInt(hex.slice(3, 5), 16),
  parseInt(hex.slice(5, 7), 16),
];

const SIDES = [
  [-1, 0],
  [1, 0],
  [0, -1],
  [0, 1],
] as const;

const OUTSIDE = 0;
const LOST = 1;
const SHOWN = 2;

interface Reading {
  /** Lost pixels on the logo's outline, not those enclosed in parts that show. */
  lost: Set<number>;
  vanishes: boolean;
  flat: boolean;
}

/** What a background hides of a logo; `pixels` is premultiplied RGBA, `size` × `size`. */
function readLogo(pixels: Uint8Array, size: number, look: ImageLook): Reading {
  const background = rgb(LOGO_LOOKS[look].surface);
  const behind = luminance(background);
  const at = (index: number) => pixels[index] ?? 0;
  const alphaOf = (pixel: number) => at(pixel * 4 + 3) / 255;
  const state = new Uint8Array(size * size);
  let solid = 0;
  let [left, right, top, bottom] = [size, -1, size, -1];
  for (let pixel = 0; pixel < state.length; pixel += 1) {
    const alpha = alphaOf(pixel);
    if (alpha < SOLID) continue;
    solid += 1;
    const x = pixel % size;
    const y = Math.floor(pixel / size);
    [left, right] = [Math.min(left, x), Math.max(right, x)];
    [top, bottom] = [Math.min(top, y), Math.max(bottom, y)];
    const seen = (channel: 0 | 1 | 2) =>
      at(pixel * 4 + channel) + background[channel] * (1 - alpha);
    const ratio = contrast(luminance([seen(0), seen(1), seen(2)]), behind);
    state[pixel] = ratio < LOST_BELOW[look] ? LOST : SHOWN;
  }
  const reading: Reading = { lost: new Set(), vanishes: false, flat: false };
  if (solid === 0 || solid / ((right - left + 1) * (bottom - top + 1)) > FULL_PICTURE) {
    return reading;
  }

  const stateAt = (x: number, y: number) =>
    x < 0 || y < 0 || x >= size || y >= size ? OUTSIDE : (state[y * size + x] ?? OUTSIDE);
  const blended = (x: number, y: number) => stateAt(x, y) === SHOWN && alphaOf(y * size + x) < FULL;
  const done = new Uint8Array(state.length);
  for (let start = 0; start < state.length; start += 1) {
    if (state[start] !== LOST || done[start]) continue;
    // One lost part: what touches it, the outside or the logo's parts that show?
    const part = [start];
    done[start] = 1;
    let outside = 0;
    let shown = 0;
    // `part` grows while it is read: a flood fill.
    for (const pixel of part) {
      const x = pixel % size;
      const y = Math.floor(pixel / size);
      for (const [dx, dy] of SIDES) {
        let [nx, ny] = [x + dx, y + dy];
        // A blended edge pixel may show on its own: what counts is what lies past it.
        for (let step = 0; step < EDGE && blended(nx, ny); step += 1) [nx, ny] = [nx + dx, ny + dy];
        const next = stateAt(nx, ny);
        if (next === OUTSIDE) outside += 1;
        else if (next === SHOWN) shown += 1;
        else if (!done[ny * size + nx]) {
          done[ny * size + nx] = 1;
          part.push(ny * size + nx);
        }
      }
    }
    // Enclosed, such as the white between the blue and the red of a flag: it reads as it is.
    if (outside >= shown) for (const pixel of part) reading.lost.add(pixel);
  }

  let far = 0;
  for (const pixel of reading.lost) {
    const x = pixel % size;
    const y = Math.floor(pixel / size);
    let near = false;
    for (let dy = -EDGE; dy <= EDGE && !near; dy += 1) {
      for (let dx = -EDGE; dx <= EDGE && !near; dx += 1) near = stateAt(x + dx, y + dy) === SHOWN;
    }
    if (!near) far += 1;
  }
  reading.vanishes = reading.lost.size / solid >= LOST_SHARE && far / solid >= LOST_FAR_SHARE;
  if (!reading.vanishes) return reading;

  // Edge pixels blend with their neighbours: only full ones say what colour the parts are.
  const colours = [...reading.lost]
    .filter((pixel) => alphaOf(pixel) >= FULL)
    .map((pixel): Rgb => [at(pixel * 4), at(pixel * 4 + 1), at(pixel * 4 + 2)]);
  const levels = colours.map((colour) => Math.max(...colour)).sort((a, b) => a - b);
  const middle = levels[Math.floor(levels.length / 2)] ?? 0;
  const plain = colours.filter(
    (colour) =>
      Math.max(...colour) - Math.min(...colour) <= FLAT_SPREAD &&
      Math.abs(Math.max(...colour) - middle) <= FLAT_SPREAD,
  );
  reading.flat = colours.length > 0 && plain.length / colours.length >= FLAT_SHARE;
  return reading;
}

/** These pixels as an SVG path, one rectangle per run. */
function pathOf(pixels: ReadonlySet<number>, size: number): string {
  let path = '';
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const from = x;
      while (x < size && pixels.has(y * size + x)) x += 1;
      if (x > from) path += `M${String(from)} ${String(y)}h${String(x - from)}v1H${String(from)}z`;
    }
  }
  return path;
}

/**
 * A logo that reads on a look's background (M-65), with nothing behind it. `png` is a logo as
 * `squareLogo` makes it, `size` × `size`, and so is the result.
 *
 * Most logos come back untouched. When most of one would vanish, its lost parts take the
 * opposite tone if they are one flat black, grey or white (the one-colour version a brand has for
 * such backgrounds); otherwise they keep their colours and get a thin outline.
 */
export function logoOn(look: ImageLook, png: Uint8Array, size: number): Uint8Array {
  const draw = (inset: number, before = '', after = '') => {
    const inner = String(size - 2 * inset);
    const href = `data:image/png;base64,${Buffer.from(png).toString('base64')}`;
    const image = (attributes = '') =>
      `<image href="${href}" x="${String(inset)}" y="${String(inset)}" width="${inner}" ` +
      `height="${inner}" preserveAspectRatio="xMidYMid meet" ${attributes}/>`;
    const svg =
      `<svg xmlns="http://www.w3.org/2000/svg" width="${String(size)}" height="${String(size)}">` +
      `${before}${image()}${after && `${after}${image('filter="url(#tone)"')}</g>`}</svg>`;
    return new Resvg(svg, { font: { loadSystemFonts: false } }).render();
  };
  const whole = `x="0" y="0" width="${String(size)}" height="${String(size)}" filterUnits="userSpaceOnUse" color-interpolation-filters="sRGB"`;
  const tone = LOGO_LOOKS[look].text;

  const pixels = draw(0).pixels;
  const reading = readLogo(pixels, size, look);
  if (!reading.vanishes) return png;

  if (reading.flat) {
    // With the blended pixels around them, or the old tone would stay as a fringe.
    const parts = new Set(reading.lost);
    for (const pixel of reading.lost) {
      const x = pixel % size;
      const y = Math.floor(pixel / size);
      for (let ny = Math.max(0, y - 2); ny <= Math.min(size - 1, y + 2); ny += 1) {
        for (let nx = Math.max(0, x - 2); nx <= Math.min(size - 1, x + 2); nx += 1) {
          const near = ny * size + nx;
          if ((pixels[near * 4 + 3] ?? 0) / 255 < FULL) parts.add(near);
        }
      }
    }
    return draw(
      0,
      `<filter id="tone" ${whole}><feFlood flood-color="${tone}"/>` +
        '<feComposite in2="SourceAlpha" operator="in"/></filter>' +
        `<clipPath id="parts"><path d="${pathOf(parts, size)}"/></clipPath>`,
      '<g clip-path="url(#parts)">',
    ).asPng();
  }

  const scale = size / 128;
  const inset = Math.ceil(OUTLINE_INSET * scale);
  const { lost } = readLogo(draw(inset).pixels, size, look);
  return draw(
    inset,
    `<filter id="outline" ${whole}>` +
      `<feMorphology operator="dilate" radius="${String(OUTLINE_WIDTH * scale)}"/>` +
      `<feGaussianBlur stdDeviation="${String(0.6 * scale)}"/></filter>` +
      `<path d="${pathOf(lost, size)}" fill="${tone}" filter="url(#outline)"/>`,
  ).asPng();
}
