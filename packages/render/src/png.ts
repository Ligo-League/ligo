import { readFileSync } from 'node:fs';
import { Resvg } from '@resvg/resvg-js';
import satori from 'satori';
import type { FrameSize } from './frames.ts';
import type { ImageNode } from './node.ts';
import { CONDENSED, FONT_FAMILY, resolveTheme, type ThemeOverrides } from './theme.ts';
import { topoBackdrop } from './topo.ts';

// The stream's family, IBM Plex Sans, with its condensed cut for titles (maintainer, 17 December
// 2026). Satori reads neither WOFF2 nor variable fonts: static TTF instances are bundled
// (fonts/IBMPlexSans-LICENSE.txt covers both). Templates use 400 and 600 of the first, 600 and 700
// of the second.
const font = (name: string, file: string, weight: 400 | 600 | 700) => ({
  name,
  data: readFileSync(new URL(`../fonts/${file}`, import.meta.url)),
  weight,
  style: 'normal' as const,
});
const FONTS = [
  font(FONT_FAMILY, 'IBMPlexSans-Regular.ttf', 400),
  font(FONT_FAMILY, 'IBMPlexSans-SemiBold.ttf', 600),
  font(CONDENSED, 'IBMPlexSansCondensed-SemiBold.ttf', 600),
  font(CONDENSED, 'IBMPlexSansCondensed-Bold.ttf', 700),
];

/** Lays the tree out at the size given, over the contour lines, and returns a PNG. */
export async function renderPng(
  node: ImageNode,
  { width, height }: FrameSize,
  theme?: ThemeOverrides,
): Promise<Uint8Array> {
  // Text becomes paths in the SVG, so resvg needs no font of its own.
  const svg = await satori(node, { width, height, fonts: FONTS });
  const backdrop = topoBackdrop(width, height, resolveTheme(theme));
  // A function: in a replacement string, "$" would be read as a pattern.
  const whole = svg.replace(/^<svg[^>]*>/, (open) => open + backdrop);
  return new Resvg(whole, { fitTo: { mode: 'width', value: width } }).render().asPng();
}
