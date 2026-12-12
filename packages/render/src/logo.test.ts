import { Resvg } from '@resvg/resvg-js';
import { describe, expect, it } from 'vitest';
import { LOGO_TILE, squareLogo, tiledLogo } from './logo.ts';

// A 1 × 1 opaque PNG, and the same header with its picture data missing.
const DOT = Uint8Array.from(
  Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==',
    'base64',
  ),
);

const sideOf = (png: Uint8Array) => {
  const view = new DataView(png.buffer, png.byteOffset, png.byteLength);
  return [view.getUint32(16), view.getUint32(20)];
};

describe('squareLogo', () => {
  it('draws the logo into a square of the size asked', () => {
    const logo = squareLogo(DOT, 128);
    expect([...logo.slice(1, 4)].map((byte) => String.fromCharCode(byte)).join('')).toBe('PNG');
    expect(sideOf(logo)).toEqual([128, 128]);
  });

  it('refuses a file it cannot decode', () => {
    expect(() => squareLogo(DOT.slice(0, 33), 128)).toThrow(/could not be decoded/);
    expect(() => squareLogo(new Uint8Array([1, 2, 3]), 128)).toThrow(/could not be decoded/);
  });
});

/** The colour of one pixel of a PNG, as [r, g, b, a]. */
const pixelAt = (png: Uint8Array, x: number, y: number) => {
  const [width, height] = sideOf(png);
  const href = `data:image/png;base64,${Buffer.from(png).toString('base64')}`;
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" width="${String(width)}" height="${String(height)}">` +
    `<image href="${href}" width="${String(width)}" height="${String(height)}"/></svg>`;
  const { pixels } = new Resvg(svg).render();
  const at = (y * (width ?? 0) + x) * 4;
  return [...pixels.subarray(at, at + 4)];
};

const rgbOf = (hex: string) => [1, 3, 5].map((start) => parseInt(hex.slice(start, start + 2), 16));

describe('tiledLogo', () => {
  it('sets the logo on a light tile with round corners, at the size asked', () => {
    const tiled = tiledLogo(squareLogo(DOT, 128), 128);
    expect(sideOf(tiled)).toEqual([128, 128]);
    // A corner is outside the tile; the middle of an edge is the tile, the centre is the logo.
    expect(pixelAt(tiled, 0, 0)[3]).toBe(0);
    expect(pixelAt(tiled, 64, 3)).toEqual([...rgbOf(LOGO_TILE), 255]);
    expect(pixelAt(tiled, 64, 64)).not.toEqual([...rgbOf(LOGO_TILE), 255]);
  });
});
