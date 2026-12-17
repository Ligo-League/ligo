import { cachedPng, keyOf } from './cache.ts';
import { FRAMES, type FrameName } from './frames.ts';
import { renderPng } from './png.ts';
import {
  matchCardImage,
  MATCH_CARD_TEMPLATE_VERSION,
  type MatchCardInput,
} from './templates/match-card.ts';

/** One match as a PNG in a frame, square (1080 × 1080) by default: its agreed time, or its result. */
export async function renderMatchCardPng(
  input: MatchCardInput,
  frame: FrameName = 'square',
): Promise<Uint8Array> {
  const size = FRAMES[frame];
  return cachedPng('match-card', MATCH_CARD_TEMPLATE_VERSION, { ...keyOf(input), frame }, () =>
    renderPng(matchCardImage(input, size), size, input.theme),
  );
}
