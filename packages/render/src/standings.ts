import { cachedPng, digest } from './cache.ts';
import { fitIntoFrame, FRAMES, type FrameName } from './frames.ts';
import { renderPng, renderSvg } from './png.ts';
import { resolveTheme } from './theme.ts';
import {
  standingsImage,
  STANDINGS_IMAGE_WIDTH,
  STANDINGS_TEMPLATE_VERSION,
  type StandingsImageInput,
} from './templates/standings.ts';

/** The standings table of one division as a PNG, 1200 px wide. */
export async function renderStandingsPng(input: StandingsImageInput): Promise<Uint8Array> {
  const rows = input.rows.map((row) => ({ ...row, logo: row.logo && digest(row.logo.data) }));
  return cachedPng('standings', STANDINGS_TEMPLATE_VERSION, { ...input, rows }, () =>
    renderPng(standingsImage(input), STANDINGS_IMAGE_WIDTH),
  );
}

/**
 * The same table in a social frame (design doc section 11, "Frames"): a division's size is data,
 * so the table keeps its layout and is fitted, centred, into the frame.
 */
export async function renderStandingsFramePng(
  input: StandingsImageInput,
  frame: FrameName,
): Promise<Uint8Array> {
  const rows = input.rows.map((row) => ({ ...row, logo: row.logo && digest(row.logo.data) }));
  return cachedPng('standings', STANDINGS_TEMPLATE_VERSION, { ...input, rows, frame }, async () =>
    fitIntoFrame(
      await renderSvg(standingsImage(input), STANDINGS_IMAGE_WIDTH),
      FRAMES[frame],
      resolveTheme(input.theme, input.look).background,
    ),
  );
}
