import { Resvg } from '@resvg/resvg-js';
import { describe, expect, it } from 'vitest';
import { logoOn, squareLogo } from './logo.ts';
import { DARK_THEME, DEFAULT_THEME } from './theme.ts';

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

describe('logoOn', () => {
  const draw = (shapes: string) =>
    new Resvg(`<svg xmlns="http://www.w3.org/2000/svg" width="128" height="128">${shapes}</svg>`)
      .render()
      .asPng();
  const DARK_TONE = [...rgbOf(DEFAULT_THEME.text), 255];
  const LIGHT_TONE = [...rgbOf(DARK_THEME.text), 255];
  const CLEAR = [0, 0, 0, 0];

  it('leaves a logo that reads alone, with nothing behind it', () => {
    const red = draw('<circle cx="64" cy="64" r="50" fill="#e02020"/>');
    expect(logoOn('dark', red, 128)).toBe(red);
    expect(logoOn('light', red, 128)).toBe(red);
    // White vanishes on the light look only, black on the dark one only.
    const white = draw('<circle cx="64" cy="64" r="50" fill="#fff"/>');
    expect(logoOn('dark', white, 128)).toBe(white);
    const black = draw('<circle cx="64" cy="64" r="50" fill="#000"/>');
    expect(logoOn('light', black, 128)).toBe(black);
  });

  it('gives a flat black or white logo the opposite tone, and keeps its colours', () => {
    const shapes = (tone: string) =>
      draw(
        `<circle cx="50" cy="64" r="40" fill="${tone}"/>` +
          '<rect x="100" y="50" width="20" height="30" fill="#7a3cff"/>',
      );
    for (const [look, tone, expected] of [
      ['light', '#fff', DARK_TONE],
      ['dark', '#000', LIGHT_TONE],
    ] as const) {
      const readable = logoOn(look, shapes(tone), 128);
      expect(sideOf(readable)).toEqual([128, 128]);
      expect(pixelAt(readable, 50, 64), look).toEqual(expected);
      expect(pixelAt(readable, 110, 64), look).toEqual([0x7a, 0x3c, 0xff, 255]);
      // No tile, and no fringe left in the old tone at the edge.
      expect(pixelAt(readable, 1, 1), look).toEqual(CLEAR);
      expect(pixelAt(readable, 64, 126), look).toEqual(CLEAR);
    }
  });

  it('keeps the white inside a logo, such as a flag’s middle band', () => {
    // A white ring of leaves around a flag: the ring turns dark, the band stays white.
    const flag = draw(
      '<circle cx="64" cy="64" r="54" fill="none" stroke="#fff" stroke-width="14"/>' +
        '<rect x="44" y="40" width="14" height="48" fill="#0020a0"/>' +
        '<rect x="58" y="40" width="10" height="48" fill="#fff"/>' +
        '<rect x="68" y="40" width="14" height="48" fill="#a01000"/>',
    );
    const readable = logoOn('light', flag, 128);
    expect(pixelAt(readable, 64, 10)).toEqual(DARK_TONE);
    expect(pixelAt(readable, 63, 64)).toEqual([255, 255, 255, 255]);
    expect(pixelAt(readable, 50, 64)).toEqual([0x00, 0x20, 0xa0, 255]);
  });

  it('outlines a dark logo of several tones, which keeps its colours', () => {
    const navy = draw(
      '<defs><linearGradient id="g"><stop offset="0" stop-color="#04102a"/>' +
        '<stop offset="1" stop-color="#0a2a70"/></linearGradient></defs>' +
        '<rect x="4" y="30" width="120" height="68" rx="30" fill="url(#g)"/>',
    );
    const readable = logoOn('dark', navy, 128);
    const [r = 0, g = 0, b = 0, a] = pixelAt(readable, 90, 64);
    expect(a).toBe(255);
    expect(b).toBeGreaterThan(r + 40);
    expect(b).toBeGreaterThan(g + 30);
    // Above the logo: a light line, then nothing.
    const above = Array.from({ length: 12 }, (_, step) => pixelAt(readable, 64, 22 + step));
    expect(above.some(([red = 0, , , alpha = 0]) => red > 150 && alpha > 150)).toBe(true);
    expect(pixelAt(readable, 64, 20)).toEqual(CLEAR);
  });

  it('leaves a picture with its own background alone', () => {
    const picture = draw(
      '<rect width="128" height="128" fill="#000"/><circle cx="64" cy="64" r="20" fill="#f00"/>',
    );
    expect(logoOn('dark', picture, 128)).toBe(picture);
  });
});
