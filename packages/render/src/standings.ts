import { cachedPng, keyOf } from './cache.ts';
import { FRAMES, type FrameName, type FrameSize } from './frames.ts';
import { renderPng } from './png.ts';
import {
  standingsImage,
  standingsSize,
  STANDINGS_TEMPLATE_VERSION,
  type StandingsImageInput,
} from './templates/standings.ts';

function render(input: StandingsImageInput, size: FrameSize): Promise<Uint8Array> {
  return cachedPng('standings', STANDINGS_TEMPLATE_VERSION, { ...keyOf(input), size }, () =>
    renderPng(standingsImage(input, size), size, input.theme),
  );
}

/** The standings table of one division as a PNG, 1200 px wide and as high as its rows need. */
export const renderStandingsPng = (input: StandingsImageInput): Promise<Uint8Array> =>
  render(input, standingsSize(input));

/**
 * The same table in a social frame (design doc section 11, "Frames"): a division's size is data,
 * so the rows share the height the frame leaves them.
 */
export const renderStandingsFramePng = (
  input: StandingsImageInput,
  frame: FrameName,
): Promise<Uint8Array> => render(input, FRAMES[frame]);
