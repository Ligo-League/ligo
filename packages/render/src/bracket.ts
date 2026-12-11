import { cachedPng, digest } from './cache.ts';
import { FRAMES, type FrameName } from './frames.ts';
import { renderPng } from './png.ts';
import {
  bracketImage,
  BRACKET_TEMPLATE_VERSION,
  roundImage,
  type BracketImageInput,
  type RoundImageInput,
} from './templates/bracket.ts';

/** The input as the cache's key: an embedded logo's bytes are replaced by their hash. */
const keyOf = (input: object): unknown =>
  JSON.parse(
    JSON.stringify(input, (_key, value: unknown) =>
      value instanceof Uint8Array ? digest(value) : value,
    ),
  );

/** A cup's bracket as a PNG in a frame. */
export async function renderBracketPng(
  input: BracketImageInput,
  frame: FrameName,
): Promise<Uint8Array> {
  const size = FRAMES[frame];
  return cachedPng(
    'bracket',
    BRACKET_TEMPLATE_VERSION,
    { ...(keyOf(input) as object), frame },
    () => renderPng(bracketImage(input, size), size.width, size.height),
  );
}

/** One round's matches as a PNG in a frame. */
export async function renderRoundPng(
  input: RoundImageInput,
  frame: FrameName,
): Promise<Uint8Array> {
  const size = FRAMES[frame];
  return cachedPng('round', BRACKET_TEMPLATE_VERSION, { ...(keyOf(input) as object), frame }, () =>
    renderPng(roundImage(input, size), size.width, size.height),
  );
}
