import { cachedPng, keyOf } from './cache.ts';
import { FRAMES, type FrameName } from './frames.ts';
import { renderPng } from './png.ts';
import {
  bracketImage,
  BRACKET_TEMPLATE_VERSION,
  roundImage,
  type BracketImageInput,
  type RoundImageInput,
} from './templates/bracket.ts';

/** A cup's bracket as a PNG in a frame. */
export async function renderBracketPng(
  input: BracketImageInput,
  frame: FrameName,
): Promise<Uint8Array> {
  const size = FRAMES[frame];
  return cachedPng('bracket', BRACKET_TEMPLATE_VERSION, { ...keyOf(input), frame }, () =>
    renderPng(bracketImage(input, size), size, input.theme),
  );
}

/** One round's matches as a PNG in a frame. */
export async function renderRoundPng(
  input: RoundImageInput,
  frame: FrameName,
): Promise<Uint8Array> {
  const size = FRAMES[frame];
  return cachedPng('round', BRACKET_TEMPLATE_VERSION, { ...keyOf(input), frame }, () =>
    renderPng(roundImage(input, size), size, input.theme),
  );
}
