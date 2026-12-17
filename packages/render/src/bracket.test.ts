import { describe, expect, it } from 'vitest';
import { renderBracketPng, renderRoundPng } from './bracket.ts';
import { FRAME_NAMES, FRAMES } from './frames.ts';
import type { ImageChild } from './node.ts';
import {
  bracketImage,
  bracketLayout,
  roundImage,
  type BracketImageColumn,
  type BracketImageInput,
  type RoundImageInput,
} from './templates/bracket.ts';
import { frameBody } from './templates/frame.ts';

const texts = (node: ImageChild): string[] => {
  if (typeof node !== 'object') return [String(node)];
  return node.type === 'img' ? [] : node.props.children.flatMap(texts);
};
const team = (name: string) => ({ name, tag: name.slice(0, 4).toUpperCase(), colors: ['#112233'] });
const FRAMED = {
  league: { name: 'LFR' },
  title: 'Coupe',
  subtitle: 'LFR · Saison 3',
  label: 'Arbre',
  brand: 'Ligo',
};

/** A bracket whose first round has `first` matches, all decided. */
function bracket(first: number): BracketImageInput {
  const columns: BracketImageColumn[] = [];
  for (let rows = first; rows >= 1; rows /= 2) {
    columns.push({
      name: `Tour ${String(rows)}`,
      format: 'BO3',
      days: '7–10 déc.',
      rows,
      matches: Array.from({ length: rows }, (_, index) => ({
        row: index + 1,
        teams: [team('Alpha'), team('Bravo')],
        scores: ['2', '1'],
        winner: 0,
      })),
    });
  }
  return { ...FRAMED, columns };
}

const LIST: RoundImageInput = {
  ...FRAMED,
  head: { left: 'Quarts de finale', right: 'BO3 · 11–13 déc.' },
  matches: [
    { teams: [team('Alpha'), team('Bravo')], winner: 1, center: '1–2' },
    { teams: [team('Charlie'), null], winner: null, center: 'ven. 11 déc. · 21:00 CET' },
  ],
  unknown: 'À déterminer',
};

describe('bracketLayout', () => {
  it.each(FRAME_NAMES)('keeps every box inside a %s frame, and no two on each other', (name) => {
    const area = frameBody(FRAMES[name]);
    for (const first of [2, 4, 8, 16]) {
      const rows = Array.from({ length: Math.log2(first) + 1 }, (_, index) => first / 2 ** index);
      const layout = bracketLayout(rows, area);
      const places = rows.flatMap((count, column) =>
        Array.from({ length: count }, (_, index) => layout.at(column, index + 1)),
      );
      for (const { x, y } of places) {
        expect(x).toBeGreaterThanOrEqual(-0.01);
        expect(x + layout.width).toBeLessThanOrEqual(area.width + 0.01);
        expect(y).toBeGreaterThanOrEqual(-0.01);
        expect(y + layout.height).toBeLessThanOrEqual(area.height + 0.01);
      }
      for (const [index, one] of places.entries())
        for (const other of places.slice(index + 1)) {
          const apart =
            Math.abs(one.x - other.x) >= layout.width - 0.01 ||
            Math.abs(one.y - other.y) >= layout.height;
          expect(apart).toBe(true);
        }
    }
  });

  it('converges on the final from both sides when the frame is wide for its matches', () => {
    const rows = [8, 4, 2, 1];
    expect(bracketLayout(rows, frameBody(FRAMES.landscape)).twoSided).toBe(true);
    expect(bracketLayout(rows, frameBody(FRAMES.square)).twoSided).toBe(false);
    expect(bracketLayout([4, 2, 1], frameBody(FRAMES.landscape)).twoSided).toBe(false);
    const layout = bracketLayout(rows, frameBody(FRAMES.landscape));
    // The first round's halves face each other; the final stands between them.
    expect(layout.at(0, 1).y).toBe(layout.at(0, 5).y);
    expect(layout.at(0, 5).x).toBeGreaterThan(layout.at(3, 1).x);
    expect(layout.columns(0)).toHaveLength(2);
    expect(layout.columns(3)).toHaveLength(1);
  });

  it('places a match between the two that lead to it', () => {
    const layout = bracketLayout([4, 2, 1], { width: 900, height: 800 });
    expect(layout.at(1, 1).y).toBe((layout.at(0, 1).y + layout.at(0, 2).y) / 2);
  });
});

describe('bracketImage', () => {
  it('shows the rounds, the teams and the scores, and the champion over the final', () => {
    const input = { ...bracket(2), champion: { label: 'Vainqueur', team: team('Zulu') } };
    const shown = texts(bracketImage(input, FRAMES.square));
    expect(shown).toEqual(expect.arrayContaining(['Tour 2', 'BO3 · 7–10 déc.', 'Alpha', '2', '1']));
    expect(shown).toEqual(expect.arrayContaining(['VAINQUEUR', 'Zulu']));
  });

  it('shows the tags where the columns are narrow, and nothing for a team not known yet', () => {
    const shown = texts(bracketImage(bracket(16), FRAMES.square));
    expect(shown).toContain('ALPH');
    expect(shown).not.toContain('Alpha');
    const waiting = bracket(2);
    const [first] = waiting.columns;
    const open = { row: 1, teams: [null, null] as const, scores: ['', ''] as const, winner: null };
    const columns = [{ ...(first as BracketImageColumn), matches: [open] }];
    expect(texts(bracketImage({ ...waiting, columns }, FRAMES.square))).not.toContain('Alpha');
  });

  it.each(FRAME_NAMES)('is drawn in the %s frame', async (frame) => {
    for (const first of [2, 16]) {
      const png = await renderBracketPng(bracket(first), frame);
      const view = new DataView(png.buffer, png.byteOffset, png.byteLength);
      expect([view.getUint32(16), view.getUint32(20)]).toEqual([
        FRAMES[frame].width,
        FRAMES[frame].height,
      ]);
    }
  });
});

describe('roundImage', () => {
  it('lists the matches with what stands between their teams', () => {
    const shown = texts(roundImage(LIST, FRAMES.square));
    expect(shown).toEqual(
      expect.arrayContaining([
        'Coupe · Quarts de finale',
        'BO3 · 11–13 déc.',
        'Alpha',
        '1–2',
        'Bravo',
      ]),
    );
    expect(shown).toEqual(expect.arrayContaining(['ven. 11 déc. · 21:00 CET', 'À déterminer']));
  });

  it('keeps every match, however many, and is drawn in each frame', async () => {
    const many = {
      ...LIST,
      matches: Array.from({ length: 15 }, () => LIST.matches)
        .flat()
        .slice(0, 15),
    };
    for (const frame of FRAME_NAMES) {
      const shown = texts(roundImage(many, FRAMES[frame]));
      expect(shown.filter((one) => one === 'Alpha' || one === 'Charlie')).toHaveLength(15);
      expect((await renderRoundPng(many, frame)).byteLength).toBeGreaterThan(1000);
    }
  });
});
