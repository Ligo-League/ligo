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
