import { readFileSync } from 'node:fs';
import { Resvg } from '@resvg/resvg-js';
import satori from 'satori';
import type { ImageNode } from './node.ts';
import { FONT_FAMILY } from './theme.ts';

// The website's one family, IBM Plex Sans (look phase, 7 December 2026), so that images read like
// its pages. Satori reads neither WOFF2 nor variable fonts: two static TTF instances are bundled
// (fonts/IBMPlexSans-LICENSE.txt). Templates use 400 and 600 only.
const font = (file: string) => readFileSync(new URL(`../fonts/${file}`, import.meta.url));
const FONTS = [
  {
    name: FONT_FAMILY,
    data: font('IBMPlexSans-Regular.ttf'),
    weight: 400 as const,
    style: 'normal' as const,
  },
  {
    name: FONT_FAMILY,
    data: font('IBMPlexSans-SemiBold.ttf'),
    weight: 600 as const,
    style: 'normal' as const,
  },
];

/** Lays the tree out as an SVG at the given width, and height when given (else the content's). */
export async function renderSvg(node: ImageNode, width: number, height?: number): Promise<string> {
  // Text becomes paths in the SVG, so resvg needs no font of its own.
  return satori(node, { width, ...(height === undefined ? {} : { height }), fonts: FONTS });
}

/** Lays the tree out at the given width (the height follows the content) and returns a PNG. */
export async function renderPng(
  node: ImageNode,
  width: number,
  height?: number,
): Promise<Uint8Array> {
  const svg = await renderSvg(node, width, height);
  return new Resvg(svg, { fitTo: { mode: 'width', value: width } }).render().asPng();
}
