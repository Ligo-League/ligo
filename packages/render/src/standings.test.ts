import { FRAME_NAMES, FRAMES } from './frames.ts';
import { describe, expect, it } from 'vitest';
import type { BoxNode, ImageChild, ImageNode } from './node.ts';
import { renderStandingsPng, renderStandingsFramePng } from './standings.ts';
import {
  standingsImage,
  STANDINGS_IMAGE_WIDTH,
  type StandingsImageInput,
} from './templates/standings.ts';
import { DARK_THEME, DEFAULT_THEME, resolveTheme } from './theme.ts';

const row = (rank: number, name: string, diff: number, form: ('W' | 'L')[]) => ({
  rank,
  name,
  colors: ['#112233', '#FFFFFF'],
  played: 6,
  wins: 5,
  losses: 1,
  scoreFor: 26,
  scoreAgainst: 26 - diff,
  diff,
  points: 15,
  form,
});
const INPUT: StandingsImageInput = {
  title: 'Ligue 1',
  subtitle: 'LFR · Saison 3',
  headers: {
    rank: '#',
    team: 'Équipe',
    played: 'J',
    wins: 'V',
    losses: 'D',
    for: 'F',
    against: 'C',
    diff: 'Diff',
    points: 'PTS',
    form: 'Forme',
  },
  rows: [row(1, 'Civitas Esport', 11, ['W', 'L', 'W']), row(2, 'Évry Élite', -4, [])],
};

// A 1 x 1 PNG: enough for resvg to decode.
const DOT = Uint8Array.from(
  Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==',
    'base64',
  ),
);
const LOGO = { type: 'image/png' as const, data: DOT };

/** Every piece of text in the tree, in reading order. */
function texts(node: ImageChild): string[] {
  if (typeof node !== 'object') return [String(node)];
  if (node.type === 'img') return [];
  return node.props.children.flatMap(texts);
}
/** Every background colour in the tree, in reading order. */
function backgrounds(node: ImageChild): string[] {
  if (typeof node !== 'object' || node.type === 'img') return [];
  const own = node.props.style.backgroundColor;
  return [...(typeof own === 'string' ? [own] : []), ...node.props.children.flatMap(backgrounds)];
}
const boxes = (node: ImageNode): BoxNode[] =>
  node.type === 'img'
    ? []
    : [
        node,
        ...node.props.children.flatMap((child) => (typeof child === 'object' ? boxes(child) : [])),
      ];
const images = (node: ImageNode): ImageNode[] =>
  node.type === 'img'
    ? [node]
    : node.props.children.flatMap((child) => (typeof child === 'object' ? images(child) : []));

describe('standingsImage', () => {
  it('shows the title, the translated headers and every row in order', () => {
    expect(texts(standingsImage(INPUT))).toEqual([
      'LFR · Saison 3',
      'Ligue 1',
      ...['#', 'ÉQUIPE', 'J', 'V', 'D', 'F', 'C', 'DIFF', 'PTS', 'FORME'],
      ...['1', 'Civitas Esport', '6', '5', '1', '26', '15', '+11', '15'],
      ...['2', 'Évry Élite', '6', '5', '1', '26', '30', '-4', '15'],
    ]);
  });

  it('draws the team colours and five form slots per row, latest results last', () => {
    const colours = backgrounds(standingsImage(INPUT));
    const { win, loss, surface } = DEFAULT_THEME;
    expect(colours.filter((colour) => colour === '#112233')).toHaveLength(2);
    // Row 1 has three results and two empty slots; row 2 has five empty slots.
    expect(colours.filter((colour) => colour === win)).toHaveLength(2);
    expect(colours.filter((colour) => colour === loss)).toHaveLength(1);
    expect(colours.join(' ')).toContain([win, loss, win, surface, surface].join(' '));
  });

  it("draws a team's logo in place of its colours, and keeps the colours of a team without one", () => {
    const withLogo = {
      ...INPUT,
      rows: [{ ...row(1, 'Civitas', 1, []), logo: LOGO }, row(2, 'Évry', 0, [])],
    };
    const tree = standingsImage(withLogo);
    expect(images(tree)).toEqual([
      {
        type: 'img',
        props: {
          src: `data:image/png;base64,${Buffer.from(DOT).toString('base64')}`,
          width: 40,
          height: 40,
          style: { width: 40, height: 40, objectFit: 'contain' },
        },
      },
    ]);
    // Only the second row still has its colour chip.
    expect(backgrounds(tree).filter((colour) => colour === '#112233')).toHaveLength(1);
    expect(texts(tree)).toContain('Civitas');
  });

  it("shows each team's rise or fall since the previous week, and nothing before one", () => {
    const moves = {
      ...INPUT,
      rows: [
        { ...row(1, 'Alpha', 3, []), change: 2 },
        { ...row(2, 'Bravo', 1, []), change: -1 },
        { ...row(3, 'Charlie', 0, []), change: 0 },
        { ...row(4, 'Delta', -4, []), change: null },
      ],
    };
    const tree = standingsImage(moves);
    const all = texts(tree);
    // The number of places, after a triangle drawn up or down: the font has no arrow glyphs.
    expect(all.slice(all.indexOf('1'), all.indexOf('Alpha') + 1)).toEqual(['1', '2', 'Alpha']);
    expect(all.slice(all.indexOf('Bravo') - 2, all.indexOf('Bravo') + 1)).toEqual([
      '2',
      '1',
      'Bravo',
    ]);
    const triangles = JSON.stringify(tree)
      .match(/data:image\/svg\+xml;base64,[A-Za-z0-9+/=]+/g)
      ?.map((src) => Buffer.from(src.split(',')[1] ?? '', 'base64').toString());
    expect(triangles).toHaveLength(2);
    expect(triangles?.[0]).toContain('0,10 6,0 12,10');
    expect(triangles?.[1]).toContain('0,0 12,0 6,10');
    expect(all).toContain('–');
    expect(all.slice(all.indexOf('4'), all.indexOf('Delta') + 1)).toEqual(['4', 'Delta']);
  });

  it("colours each row's edge by its zone, and explains the colours under the table", () => {
    const zoned = {
      ...INPUT,
      rows: [{ ...row(1, 'Alpha', 3, []), zoneColor: '#00AA00' }, row(2, 'Bravo', 1, [])],
      legend: [{ color: '#00AA00', label: 'Champion' }],
    };
    const tree = standingsImage(zoned);
    const edges = boxes(tree).map((node) => node.props.style.borderLeft);
    expect(edges).toContain('6px solid #00AA00');
    expect(edges).toContain('6px solid transparent');
    expect(texts(tree).at(-1)).toBe('Champion');
    expect(backgrounds(tree)).toContain('#00AA00');
    expect(texts(standingsImage(INPUT))).not.toContain('Champion');
  });

  it('writes a note after the name and dims the row, as for an excluded team', () => {
    const noted = {
      ...INPUT,
      rows: [row(1, 'Alpha', 3, []), { ...row(2, 'Bravo', -3, []), note: 'Exclue' }],
    };
    const tree = standingsImage(noted);
    expect(texts(tree)).toContain('EXCLUE');
    expect(boxes(tree).map((node) => node.props.style.opacity)).toContain(0.6);
  });

  it('keeps only the five latest results', () => {
    const long = { ...INPUT, rows: [row(1, 'Alpha', 1, ['L', 'L', 'W', 'W', 'W', 'W', 'W'])] };
    const colours = backgrounds(standingsImage(long));
    expect(colours.filter((colour) => colour === DEFAULT_THEME.loss)).toHaveLength(0);
    expect(colours.filter((colour) => colour === DEFAULT_THEME.win)).toHaveLength(5);
  });

  it('gives every box an explicit flex display, which Satori requires', () => {
    for (const node of boxes(standingsImage(INPUT))) expect(node.props.style.display).toBe('flex');
  });

  it("uses the league's colours where it sets them", () => {
    const themed = standingsImage({ ...INPUT, theme: { accent: '#00FF00', muted: undefined } });
    expect(backgrounds(themed)).toContain('#00FF00');
    expect(resolveTheme({ accent: '#00FF00', muted: undefined })).toEqual({
      ...DEFAULT_THEME,
      accent: '#00FF00',
      accentInk: '#00FF00',
    });
  });

  it('draws the dark look on the dark colours (M-65)', () => {
    const colours = backgrounds(standingsImage({ ...INPUT, look: 'dark' }));
    expect(colours).toContain(DARK_THEME.background);
    expect(colours).toContain(DARK_THEME.surface);
    expect(colours).not.toContain(DEFAULT_THEME.background);
  });
});

describe('resolveTheme in the dark look (M-65)', () => {
  it("keeps the league's colour, and its light colours for the light look only", () => {
    const dark = resolveTheme(
      { accent: '#00FF00', background: '#FFFFFF', text: '#000000' },
      'dark',
    );
    expect(dark).toMatchObject({
      accent: '#00FF00',
      background: DARK_THEME.background,
      text: DARK_THEME.text,
    });
  });

  it("lightens the league's colour where it is text or a line, so a dark one stays readable", () => {
    const { accent, accentInk, surface } = resolveTheme({ accent: '#14306B' }, 'dark');
    expect(accent).toBe('#14306B');
    expect(contrast(accentInk, surface)).toBeGreaterThanOrEqual(4.5);
    expect(
      contrast(resolveTheme({ accent: '#000000' }, 'dark').accentInk, surface),
    ).toBeGreaterThanOrEqual(4.5);
  });

  it('keeps text, muted text and results readable on the dark panels', () => {
    const theme = resolveTheme({}, 'dark');
    for (const back of [theme.surface, theme.background, theme.surfaceAlt]) {
      expect(contrast(theme.text, back)).toBeGreaterThanOrEqual(7);
      expect(contrast(theme.muted, back)).toBeGreaterThanOrEqual(4.5);
      expect(contrast(theme.win, back)).toBeGreaterThanOrEqual(4.5);
      expect(contrast(theme.loss, back)).toBeGreaterThanOrEqual(4.5);
    }
  });
});

/** WCAG contrast ratio between two #RRGGBB colours. */
function contrast(a: string, b: string): number {
  const luminance = (hex: string) => {
    const [r = 0, g = 0, bl = 0] = [1, 3, 5].map((start) => {
      const channel = parseInt(hex.slice(start, start + 2), 16) / 255;
      return channel <= 0.03928 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * r + 0.7152 * g + 0.0722 * bl;
  };
  const [light = 0, dark = 0] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (light + 0.05) / (dark + 0.05);
}

describe('renderStandingsPng', () => {
  // Bytes 16 to 23 of a PNG hold the width and the height, big-endian.
  const size = (png: Uint8Array) => {
    const view = new DataView(png.buffer, png.byteOffset, png.byteLength);
    return { width: view.getUint32(16), height: view.getUint32(20) };
  };

  it('renders a PNG 1200 px wide whose height follows the number of rows', async () => {
    const png = await renderStandingsPng(INPUT);
    expect([...png.slice(0, 8)]).toEqual([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    const two = size(png);
    expect(two.width).toBe(STANDINGS_IMAGE_WIDTH);

    const twelve = {
      ...INPUT,
      rows: Array.from({ length: 12 }, (_, i) => row(i + 1, `Team ${i}`, 0, [])),
    };
    const tall = size(await renderStandingsPng(twelve));
    expect(tall.width).toBe(STANDINGS_IMAGE_WIDTH);
    expect(tall.height - two.height).toBe(10 * 60);
  });

  it('returns the cached image for the same input and a new one when it changes', async () => {
    const first = await renderStandingsPng(INPUT);
    expect(await renderStandingsPng(structuredClone(INPUT))).toBe(first);
    const changed = await renderStandingsPng({ ...INPUT, title: 'Ligue 2' });
    expect(changed).not.toBe(first);
    expect(Buffer.from(changed).equals(Buffer.from(first))).toBe(false);
  });

  it('draws logos into the PNG, and tells two logos apart in the cache', async () => {
    const withLogo = (data: Uint8Array): StandingsImageInput => ({
      ...INPUT,
      rows: [{ ...row(1, 'Civitas', 1, []), logo: { type: 'image/png', data } }],
    });
    const first = await renderStandingsPng(withLogo(DOT));
    expect(await renderStandingsPng(withLogo(DOT.slice()))).toBe(first);
    const other = DOT.slice();
    other[other.length - 1] = 0;
    expect(await renderStandingsPng(withLogo(other))).not.toBe(first);
  });
});

describe('renderStandingsFramePng', () => {
  it('fits the table into every frame', async () => {
    for (const frame of FRAME_NAMES) {
      const png = await renderStandingsFramePng(INPUT, frame);
      const view = new DataView(png.buffer, png.byteOffset, png.byteLength);
      expect([view.getUint32(16), view.getUint32(20)]).toEqual([
        FRAMES[frame].width,
        FRAMES[frame].height,
      ]);
    }
  });
});
