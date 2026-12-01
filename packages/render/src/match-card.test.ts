import { describe, expect, it } from 'vitest';
import type { ImageChild, ImageNode } from './node.ts';
import { FRAME_NAMES, FRAMES } from './frames.ts';
import { renderMatchCardPng } from './match-card.ts';
import { matchCardImage, MATCH_CARD_SIZE, type MatchCardInput } from './templates/match-card.ts';

const INPUT: MatchCardInput = {
  eyebrow: 'LFR · Saison 3',
  title: 'Ligue 1 · Semaine 3',
  label: 'Match programmé',
  teams: [
    { name: 'Bravo', colors: ['#112233', '#FFFFFF'] },
    { name: 'Charlie Esport', colors: ['#AA0000'] },
  ],
  center: 'VS',
  winner: null,
  lines: ['jeudi 5 novembre', '21:00'],
};

function texts(node: ImageChild): string[] {
  if (typeof node !== 'object') return [String(node)];
  if (node.type === 'img') return [];
  return node.props.children.flatMap(texts);
}
function boxes(node: ImageChild): ImageNode[] {
  if (typeof node !== 'object' || node.type === 'img') return [];
  return [node, ...node.props.children.flatMap(boxes)];
}
function images(node: ImageChild): number {
  if (typeof node !== 'object') return 0;
  if (node.type === 'img') return 1;
  return node.props.children.reduce((sum: number, child) => sum + images(child), 0);
}
const opacities = (node: ImageNode) =>
  boxes(node).flatMap((child) =>
    child.type === 'div' && child.props.style.opacity !== undefined
      ? [child.props.style.opacity]
      : [],
  );

describe('matchCardImage', () => {
  it('shows the league, the match, both teams and the time, in reading order', () => {
    expect(texts(matchCardImage(INPUT))).toEqual([
      'LFR · Saison 3',
      'Ligue 1 · Semaine 3',
      'MATCH PROGRAMMÉ',
      'Bravo',
      'VS',
      'Charlie Esport',
      'jeudi 5 novembre',
      '21:00',
    ]);
  });

  it('dims the loser’s name only, never a logo, and nobody before a result', () => {
    expect(opacities(matchCardImage(INPUT))).toEqual([1, 1]);
    const logo = { type: 'image/png' as const, data: new Uint8Array([1]) };
    const result: MatchCardInput = {
      ...INPUT,
      center: '7 – 5',
      winner: 0,
      teams: [INPUT.teams[0], { ...INPUT.teams[1], logo }],
    };
    expect(opacities(matchCardImage(result))).toEqual([1, 0.45]);
    // The dimmed box holds the name alone: a dark logo stays as visible as the winner's.
    const dimmed = boxes(matchCardImage(result)).find(
      (node) => node.type === 'div' && node.props.style.opacity === 0.45,
    );
    expect(dimmed && texts(dimmed)).toEqual(['Charlie Esport']);
    expect(dimmed && images(dimmed)).toBe(0);
    expect(images(matchCardImage(result))).toBe(1);
  });

  it('shows each side’s scoreboard under a result that has stats', () => {
    const result: MatchCardInput = {
      ...INPUT,
      label: 'Résultat',
      center: '7 – 5',
      winner: 0,
      lines: ['Victoire de Bravo'],
      scoreboard: {
        columns: ['K', 'D', 'A'],
        sides: [
          [
            { name: 'Ana', values: ['12', '6', '3'] },
            { name: 'Bob', values: ['–', '–', '–'] },
          ],
          [{ name: 'Cleo', values: ['9', '8', '1'] }],
        ],
      },
    };
    const shown = texts(matchCardImage(result));
    expect(shown.slice(0, 6)).toEqual([
      'LFR · Saison 3',
      'Ligue 1 · Semaine 3',
      'RÉSULTAT',
      'Bravo',
      '7 – 5',
      'Charlie Esport',
    ]);
    expect(shown.slice(6)).toEqual([
      'Victoire de Bravo',
      'Bravo',
      'K',
      'D',
      'A',
      'Ana',
      '12',
      '6',
      '3',
      'Bob',
      '–',
      '–',
      '–',
      'Charlie Esport',
      'K',
      'D',
      'A',
      'Cleo',
      '9',
      '8',
      '1',
    ]);
  });

  it('gives every box an explicit flex display, which Satori requires', () => {
    for (const node of boxes(matchCardImage(INPUT))) {
      if (node.type === 'div') expect(node.props.style.display).toBe('flex');
    }
  });
});

describe('renderMatchCardPng', () => {
  it('renders a square PNG, 1080 px each way, and caches it', async () => {
    const png = await renderMatchCardPng(INPUT);
    const view = new DataView(png.buffer, png.byteOffset, png.byteLength);
    expect([view.getUint32(16), view.getUint32(20)]).toEqual([MATCH_CARD_SIZE, MATCH_CARD_SIZE]);
    expect(await renderMatchCardPng(structuredClone(INPUT))).toBe(png);
    expect(await renderMatchCardPng({ ...INPUT, lines: ['vendredi'] })).not.toBe(png);
    const board = { columns: ['K'], sides: [[{ name: 'Ana', values: ['12'] }], []] as const };
    const withBoard = await renderMatchCardPng({ ...INPUT, scoreboard: board });
    expect(withBoard).not.toBe(png);
    const sized = new DataView(withBoard.buffer, withBoard.byteOffset, withBoard.byteLength);
    expect(sized.getUint32(20)).toBe(MATCH_CARD_SIZE);
  });
});

describe('renderMatchCardPng in each frame', () => {
  it('draws the card at the size of every frame', async () => {
    for (const frame of FRAME_NAMES) {
      const png = await renderMatchCardPng(INPUT, frame);
      const view = new DataView(png.buffer, png.byteOffset, png.byteLength);
      expect([view.getUint32(16), view.getUint32(20)]).toEqual([
        FRAMES[frame].width,
        FRAMES[frame].height,
      ]);
    }
  });
});
