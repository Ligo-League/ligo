import { Resvg } from '@resvg/resvg-js';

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

/** The tile behind a logo on a dark background: the website's light panel colour. */
export const LOGO_TILE = '#F6F7F7';

/**
 * A logo set on a light tile with round corners, for dark backgrounds when its team has no
 * version of its own for them (M-65): a dark logo would disappear there. `png` is a logo as
 * `squareLogo` makes it; the result is `size` × `size`, transparent outside the tile.
 */
export function tiledLogo(png: Uint8Array, size: number): Uint8Array {
  const inset = Math.round(size * 0.12);
  const inner = size - 2 * inset;
  const radius = Math.round(size * 0.2);
  const href = `data:image/png;base64,${Buffer.from(png).toString('base64')}`;
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" width="${String(size)}" height="${String(size)}">` +
    `<rect width="${String(size)}" height="${String(size)}" rx="${String(radius)}" fill="${LOGO_TILE}"/>` +
    `<image href="${href}" x="${String(inset)}" y="${String(inset)}" width="${String(inner)}" ` +
    `height="${String(inner)}" preserveAspectRatio="xMidYMid meet"/></svg>`;
  return new Resvg(svg).render().asPng();
}
