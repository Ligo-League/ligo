import { Resvg } from '@resvg/resvg-js';

// The frames of a social image (design doc section 11, "Frames"; maintainer, 14 November 2026):
// one design, rendered at each network's best shape. `story` waits until a league wants it.

export const FRAMES = {
  square: { width: 1080, height: 1080 },
  portrait: { width: 1080, height: 1350 },
  landscape: { width: 1600, height: 900 },
} as const;

export type FrameName = keyof typeof FRAMES;
export interface FrameSize {
  width: number;
  height: number;
}

export const FRAME_NAMES = Object.keys(FRAMES) as FrameName[];

export const isFrame = (value: unknown): value is FrameName =>
  typeof value === 'string' && FRAME_NAMES.some((name) => name === value);

/** Around the picture, so that a network cropping the frame never cuts what it says. */
const MARGIN = 48;

/**
 * A picture whose height follows its content (a division's table) fitted into a frame: scaled
 * down or up to fit inside the margin, centred, on the background colour. Returns a PNG.
 */
export function fitIntoFrame(svg: string, frame: FrameSize, background: string): Uint8Array {
  const size = /<svg[^>]*\swidth="([\d.]+)"[^>]*\sheight="([\d.]+)"/.exec(svg);
  const width = Number(size?.[1] ?? frame.width);
  const height = Number(size?.[2] ?? frame.height);
  const scale = Math.min((frame.width - 2 * MARGIN) / width, (frame.height - 2 * MARGIN) / height);
  const shownWidth = width * scale;
  const shownHeight = height * scale;
  const x = (frame.width - shownWidth) / 2;
  const y = (frame.height - shownHeight) / 2;
  // The picture's own <svg> becomes a nested one, placed and scaled by its viewBox.
  const inner = svg.replace(
    /^<svg[^>]*?>/,
    `<svg x="${String(x)}" y="${String(y)}" width="${String(shownWidth)}" height="${String(shownHeight)}" viewBox="0 0 ${String(width)} ${String(height)}">`,
  );
  const framed =
    `<svg xmlns="http://www.w3.org/2000/svg" width="${String(frame.width)}" height="${String(frame.height)}">` +
    `<rect width="100%" height="100%" fill="${background}"/>${inner}</svg>`;
  return new Resvg(framed, { fitTo: { mode: 'width', value: frame.width } }).render().asPng();
}
