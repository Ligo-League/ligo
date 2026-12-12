import { describe, expect, it } from 'vitest';
import type { ImageChild, ImageNode } from './node.ts';
import { FRAME_NAMES, FRAMES } from './frames.ts';
import { renderMatchCardPng } from './match-card.ts';
import { matchCardImage, MATCH_CARD_SIZE, type MatchCardInput } from './templates/match-card.ts';
import { DARK_THEME, resolveTheme } from './theme.ts';

const INPUT: MatchCardInput = {
  league: { name: 'LFR' },
  title: 'Ligue 1',
  subtitle: 'LFR · Saison 3',
  label: 'Match programmé',
  head: { left: 'Semaine 3' },
  teams: [
    { name: 'Bravo', colors: ['#112233', '#FFFFFF'] },
    { name: 'Charlie Esport', colors: ['#AA0000'] },
  ],
  center: 'VS',
  winner: null,
  lines: ['jeudi 5 novembre · 21:00 CET'],
  brand: 'Ligo',
};
const LOGO = { type: 'image/png' as const, data: new Uint8Array([1]) };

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
/** The colour of the box that holds exactly this text. */
function colorOf(node: ImageNode, content: string): unknown {
  const found = boxes(node).find(
    (child) =>
      child.type === 'div' &&
      child.props.children.length === 1 &&
      child.props.children[0] === content,
  );
  return found?.type === 'div' ? found.props.style.color : undefined;
}

describe('matchCardImage', () => {
  it('shows the league, the match, both teams and the time, in reading order', () => {
    expect(texts(matchCardImage(INPUT))).toEqual([
      'LFR',
      'Ligue 1',
      'LFR · Saison 3',
      'MATCH PROGRAMMÉ',
      'SEMAINE 3',
      '',
      'Bravo',
      'VS',
      'Charlie Esport',
      'jeudi 5 novembre · 21:00 CET',
      'Ligo',
    ]);
  });

  it('draws the dark look, with Ligo’s mark as a white square as on the website (M-65)', () => {
    const node = matchCardImage({ ...INPUT, look: 'dark' });
    expect(node.props.style.backgroundColor).toBe(DARK_THEME.background);
    const colours = boxes(node).map((box) => box.props.style.backgroundColor);
    // The white square and the charcoal L.
    expect(colours).toEqual(expect.arrayContaining([DARK_THEME.markBox, DARK_THEME.markInk]));
    expect(DARK_THEME.markBox).toBe('#FFFFFF');
  });

  it("shows the league's logo instead of its name when it has one", () => {
    const node = matchCardImage({ ...INPUT, league: { name: 'LFR', logo: LOGO } });
    expect(texts(node)[0]).toBe('Ligue 1');
    expect(images(node)).toBe(1);
  });

  it("greys the loser's name and score, never a logo, and nobody before a result", () => {
    const theme = resolveTheme();
    expect(colorOf(matchCardImage(INPUT), 'Charlie Esport')).toBe(theme.text);
    const result = matchCardImage({
      ...INPUT,
      label: 'Résultat',
      center: { a: '2', b: '1' },
      winner: 0,
      teams: [INPUT.teams[0], { ...INPUT.teams[1], logo: LOGO }],
      lines: [],
    });
    expect(colorOf(result, 'Bravo')).toBe(theme.text);
    expect(colorOf(result, 'Charlie Esport')).toBe(theme.muted);
    expect(colorOf(result, '2')).toBe(theme.text);
    expect(colorOf(result, '1')).toBe(theme.faint);
    expect(images(result)).toBe(1);
    expect(
      boxes(result).some((node) => node.type === 'div' && node.props.style.opacity !== undefined),
    ).toBe(false);
  });

  it("shows a team's note under its name, and a series' maps under the teams", () => {
    const shown = texts(
      matchCardImage({
        ...INPUT,
        label: 'Résultat',
        head: { left: 'Huitièmes de finale · BO3', right: 'mar. 8 déc. · 21:00 CET' },
        teams: [
          { ...INPUT.teams[0], note: 'Tête de série 2' },
          { ...INPUT.teams[1], note: 'Tête de série 15' },
        ],
        center: { a: '2', b: '1' },
        winner: 0,
        lines: [],
        maps: [
          { name: 'Clubhouse', a: 7, b: 5 },
          { name: 'Bank', a: 4, b: 7 },
          { name: 'Chalet', a: 8, b: 6, note: 'prolongation' },
        ],
      }),
    );
    expect(shown.slice(4)).toEqual([
      'HUITIÈMES DE FINALE · BO3',
      'mar. 8 déc. · 21:00 CET',
      'Bravo',
      'Tête de série 2',
      '2',
      '–',
      '1',
      'Charlie Esport',
      'Tête de série 15',
      '7',
      'Clubhouse',
      '5',
      '4',
      'Bank',
      '7',
      '8',
      'Chalet',
      'prolongation',
      '6',
      'Ligo',
    ]);
  });

  it('shows each side’s scoreboard under a result that has stats', () => {
    const result: MatchCardInput = {
      ...INPUT,
      label: 'Résultat',
      center: { a: '7', b: '5' },
      winner: 0,
      lines: ['Clubhouse'],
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
    expect(shown.slice(shown.indexOf('Clubhouse'))).toEqual([
      'Clubhouse',
      'BRAVO',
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
      'CHARLIE ESPORT',
      'K',
      'D',
      'A',
      'Cleo',
      '9',
      '8',
      '1',
      'Ligo',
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
