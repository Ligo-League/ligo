import { cachedPng, digest } from './cache.ts';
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
  const teams = input.teams.map((team) => ({ ...team, logo: team.logo && digest(team.logo.data) }));
  const size = FRAMES[frame];
  // The square's key is the one it always had, so the pictures already drawn stay cached.
  const key = frame === 'square' ? { ...input, teams } : { ...input, teams, frame };
  return cachedPng('match-card', MATCH_CARD_TEMPLATE_VERSION, key, () =>
    renderPng(matchCardImage(input, size), size.width, size.height),
  );
}
