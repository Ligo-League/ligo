import { describe, expect, it } from 'vitest';
import type { ImageChild, ImageNode } from './node.ts';
import { FRAME_NAMES, FRAMES } from './frames.ts';
import { renderMatchCardPng } from './match-card.ts';
import { matchCardImage, MATCH_CARD_SIZE, type MatchCardInput } from './templates/match-card.ts';
import { resolveTheme } from './theme.ts';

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
  center: { versus: 'VS', time: '21:00', date: 'jeudi 5 novembre', zone: 'CET' },
  winner: null,
  lines: [],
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
      'LFR · SAISON 3',
      'Ligue 1 · Semaine 3',
      'MATCH PROGRAMMÉ',
      'Bravo',
      'VS',
      '21:00',
      'JEUDI 5 NOVEMBRE',
      'CET',
      'Charlie Esport',
      'Ligo',
    ]);
  });

  it("shows the league's logo instead of its name when it has one", () => {
    const node = matchCardImage({ ...INPUT, league: { name: 'LFR', logo: LOGO } });
    expect(texts(node)[0]).toBe('LFR · SAISON 3');
    expect(images(node)).toBe(1);
  });

  it("shows a team's tag where it has no logo", () => {
    const [first, second] = INPUT.teams;
    const shown = texts(matchCardImage({ ...INPUT, teams: [{ ...first, tag: 'BRV' }, second] }));
    expect(shown.filter((one) => one === 'BRV')).toHaveLength(1);
  });

  it('dims the loser and the lower score, and nobody before a result', () => {
    const theme = resolveTheme();
    const dimmed = (node: ImageNode) =>
      boxes(node).filter((child) => child.props.style.opacity !== undefined);
    expect(dimmed(matchCardImage(INPUT))).toHaveLength(0);
    const result = matchCardImage({
      ...INPUT,
      label: 'Résultat',
      center: { a: '2', b: '1' },
      winner: 0,
      teams: [INPUT.teams[0], { ...INPUT.teams[1], logo: LOGO }],
    });
    expect(dimmed(result).flatMap(texts)).toEqual(['Charlie Esport']);
    expect(colorOf(result, '2')).toBe(theme.text);
    expect(colorOf(result, '1')).toBe(theme.faint);
    expect(images(result)).toBe(1);
  });

  it("colours the strip and the teams' sides with the league's three colours", () => {
    const colours = (node: ImageNode) =>
      boxes(node).map((child) => child.props.style.backgroundColor);
    expect(colours(matchCardImage(INPUT)).slice(-3)).toEqual(['#14306B', '#E6E8EA', '#D3263A']);
    const theme = { strip_left: '#f2a900', strip_middle: '#16181d', strip_right: '#00a3ad' };
    const own = colours(matchCardImage({ ...INPUT, theme }));
    expect(own.slice(-3)).toEqual(Object.values(theme));
    // Under each team's name, then at each end of the strip.
    expect(own.filter((colour) => colour === '#f2a900')).toHaveLength(2);
    expect(own.filter((colour) => colour === '#00a3ad')).toHaveLength(2);
  });

  it('keeps the light blue of the sides when a league saved the default strip', () => {
    expect(resolveTheme({ strip_left: '#14306b' }).sides).toEqual(resolveTheme().sides);
  });

  it('shows the one map of a match on a banner, with its picture when there is one', () => {
    const banner = { label: 'Carte jouée', name: 'Villa', note: 'prolongation' };
    const node = matchCardImage({ ...INPUT, center: { a: '8', b: '7' }, winner: 0, banner });
    expect(texts(node)).toEqual(expect.arrayContaining(['CARTE JOUÉE', 'Villa', 'prolongation']));
    expect(images(node)).toBe(0);
    const pictured = { ...banner, picture: { type: 'image/jpeg' as const, data: LOGO.data } };
    expect(images(matchCardImage({ ...INPUT, banner: pictured }))).toBe(1);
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
          { label: 'Carte 1', name: 'Clubhouse', a: 7, b: 5 },
          { label: 'Carte 2', name: 'Bank', a: 4, b: 7 },
          { label: 'Carte 3', name: 'Chalet', a: 8, b: 6, note: 'prolongation' },
        ],
      }),
    );
    expect(shown.slice(2)).toEqual([
      'Ligue 1 · Huitièmes de finale · BO3',
      'RÉSULTAT',
      ...['Bravo', 'Tête de série 2'],
      ...['2', '–', '1'],
      ...['Charlie Esport', 'Tête de série 15'],
      ...['CARTE 1', '7', '–', '5', 'Clubhouse'],
      ...['CARTE 2', '4', '–', '7', 'Bank'],
      ...['CARTE 3', '8', '–', '6', 'prolongation', 'Chalet'],
      'Ligo',
      'mar. 8 déc. · 21:00 CET',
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
    expect(await renderMatchCardPng({ ...INPUT, lines: ['Forfait'] })).not.toBe(png);
    const board = { columns: ['K'], sides: [[{ name: 'Ana', values: ['12'] }], []] as const };
    const withBoard = await renderMatchCardPng({ ...INPUT, scoreboard: board });
    expect(withBoard).not.toBe(png);
    const sized = new DataView(withBoard.buffer, withBoard.byteOffset, withBoard.byteLength);
    expect(sized.getUint32(20)).toBe(MATCH_CARD_SIZE);
  });
});

describe('renderMatchCardPng in each frame', () => {
  it('holds a whole series with both teams’ figures, above the platform’s mark', () => {
    const rows = Array.from({ length: 6 }, (_, i) => ({
      name: `P${String(i)}`,
      values: ['1', '2', '3'],
    }));
    const maps = Array.from({ length: 5 }, () => ({ name: 'Kafe Dostoyevsky', a: 7, b: 5 }));
    for (const frame of FRAME_NAMES) {
      const node = matchCardImage(
        {
          ...INPUT,
          center: { a: '5', b: '0' },
          winner: 0,
          maps,
          scoreboard: { columns: ['K', 'D', 'A'], sides: [rows, rows] },
        },
        FRAMES[frame],
      );
      const slants = boxes(node).filter((child) => child.props.style.clipPath !== undefined);
      expect(slants).toHaveLength(5);
      // High enough for its score and its name.
      expect(Number(slants[0]?.props.style.height)).toBeGreaterThanOrEqual(150);
    }
  });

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
