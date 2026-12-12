import { openTestDatabase } from '@ligo/db/testing';
import { FRAMES } from '@ligo/render';
import { describe, expect, it } from 'vitest';
import { fakeAssetStore } from '../assets/store.ts';
import { seedSandbox } from '../sandbox/seed.ts';
import { cupMatchDatabase, LFR_KEY } from '../testing.ts';
import { cupImageLabel, cupImages, drawCupImage } from './cup-images.ts';
import { cupPage } from './cup-page.ts';

// A cup's pictures (maintainer, 11 December 2026): the bracket from any round to the final, and
// each round's matches, all of them or those left to play.

/** The sandbox's cup: 32 teams, in their round of 16, four matches of it left to play. */
function sandboxCup() {
  const db = openTestDatabase();
  seedSandbox(db, Date.parse('2026-12-11T18:00:00Z'));
  const page = cupPage(db, { org: 'ligo-test', competition: 'test' }, 'saison-test');
  if (!page.ok) throw new Error(page.error);
  return page;
}

/** Five teams: a preliminary match (4 v 5), the semi-finals, the final. */
function smallCup() {
  const page = cupPage(cupMatchDatabase().db, LFR_KEY, 'saison-3');
  if (!page.ok) throw new Error(page.error);
  return page;
}

const CONTEXT = { db: openTestDatabase(), assets: fakeAssetStore(), locale: 'fr' } as const;
const LEAGUE = { theme: {}, logoKey: null };

describe('cupImages', () => {
  it('offers the round under way first, then the next ones, then those before', () => {
    const page = sandboxCup();
    expect(cupImages(page).map((image) => cupImageLabel('fr', page, image))).toEqual([
      // From the round under way to the final: what is left to play, with the results so far.
      'Huitièmes de finale et suite',
      'Quarts de finale et suite',
      'Demi-finales et suite',
      "L'arbre complet",
      'Huitièmes de finale : matchs restants',
      'Huitièmes de finale',
      // The semi-finals and the final know no team yet.
      'Quarts de finale',
      'Seizièmes de finale',
    ]);
  });

  it('has no separate list of matches left while none of the round is played', () => {
    const page = smallCup();
    expect(cupImages(page).map((image) => cupImageLabel('fr', page, image))).toEqual([
      "L'arbre complet",
      'Demi-finales et suite',
      'Tour préliminaire',
      'Demi-finales',
    ]);
  });

  it('leaves out a bracket with too many matches to read', () => {
    const page = sandboxCup();
    const huge = {
      ...page,
      rounds: page.rounds.map((round) => ({ ...round, fromEnd: round.fromEnd + 1 })),
    };
    expect(cupImages(huge).some((image) => image.kind === 'bracket' && image.round === 1)).toBe(
      false,
    );
  });
});

describe('a cup page', () => {
  it('knows the row of each match in the drawn bracket, byes left empty', () => {
    const rows = smallCup().matches.map((match) => [match.round, match.row]);
    // Seed 1's bye leaves the first of the preliminary round's rows empty.
    expect(rows).toEqual([
      [1, 2],
      [2, 1],
      [2, 2],
      [3, 1],
    ]);
  });
});

describe('drawCupImage', () => {
  it('draws every picture offered, and no other', async () => {
    const page = smallCup();
    for (const image of cupImages(page)) {
      const png = await drawCupImage(CONTEXT, page, LEAGUE, image, 'landscape');
      const view = new DataView(png?.buffer ?? new ArrayBuffer(0), png?.byteOffset);
      expect(view.getUint32(16)).toBe(FRAMES.landscape.width);
    }
    for (const image of [
      { kind: 'left', round: 1 },
      { kind: 'bracket', round: 3 },
      { kind: 'round', round: 9 },
    ] as const) {
      expect(await drawCupImage(CONTEXT, page, LEAGUE, image, 'square')).toBeNull();
    }
  });

  it('draws the dark look when asked (M-65)', async () => {
    const page = smallCup();
    const [image] = cupImages(page);
    if (!image) throw new Error('no cup image');
    const light = await drawCupImage(CONTEXT, page, LEAGUE, image, 'square');
    const dark = await drawCupImage(CONTEXT, page, LEAGUE, image, 'square', 'dark');
    expect(dark).not.toBeNull();
    expect(dark).not.toEqual(light);
  });
});
