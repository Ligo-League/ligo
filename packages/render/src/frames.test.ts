import { describe, expect, it } from 'vitest';
import { FRAMES, fitIntoFrame, isFrame } from './frames.ts';

// A social image is drawn once and rendered in several frames (design doc section 11, "Frames"):
// square for every network, portrait for Instagram and Facebook, landscape for X, Bluesky and
// Discord.

const pngSize = (png: Uint8Array) => {
  const view = new DataView(png.buffer, png.byteOffset, png.byteLength);
  // The IHDR chunk: width then height, big-endian, after the 8-byte signature and 8 bytes of header.
  return [view.getUint32(16), view.getUint32(20)];
};

describe('frames', () => {
  it('has the sizes of the design doc', () => {
    expect(FRAMES).toEqual({
      square: { width: 1080, height: 1080 },
      portrait: { width: 1080, height: 1350 },
      landscape: { width: 1600, height: 900 },
    });
    expect(isFrame('portrait')).toBe(true);
    expect(isFrame('story')).toBe(false);
  });

  it('fits a picture of any shape into the frame, centred, on the background', () => {
    const tall =
      '<svg width="1200" height="2400" viewBox="0 0 1200 2400" xmlns="http://www.w3.org/2000/svg"><rect width="1200" height="2400" fill="#ff0000"/></svg>';
    for (const name of ['square', 'portrait', 'landscape'] as const) {
      const png = fitIntoFrame(tall, FRAMES[name], '#000000');
      expect(pngSize(png)).toEqual([FRAMES[name].width, FRAMES[name].height]);
    }
  });
});
