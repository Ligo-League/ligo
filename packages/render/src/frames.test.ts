import { describe, expect, it } from 'vitest';
import { FRAMES, isFrame } from './frames.ts';

// A social image is drawn once and rendered in several frames (design doc section 11, "Frames"):
// square for every network, portrait for Instagram and Facebook, landscape for X, Bluesky and
// Discord.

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
});
