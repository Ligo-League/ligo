import type { FrameSize } from '../frames.ts';
import { box, text, type EmbeddedImage, type ImageNode, type Style } from '../node.ts';
import { resolveTheme, type ImageTheme } from '../theme.ts';
import {
  bold,
  caps,
  fitted,
  frameBody,
  framed,
  frameSizes,
  panelStyle,
  rowTint,
  teamBadge,
  type FramedInput,
} from './frame.ts';

// A division's table (design doc section 11), in the stream's look (maintainer, 17 December
// 2026): one panel over the contour lines, its rows sharing the height the frame leaves them.

export const STANDINGS_IMAGE_WIDTH = 1200;
/** Part of the cache key: raise it whenever the picture changes for the same input. */
export const STANDINGS_TEMPLATE_VERSION = 9;

export interface StandingsImageRow {
  rank: number;
  /** Places gained since the previous week (negative: lost); null or absent shows nothing. */
  change?: number | null;
  name: string;
  /** The team's colours as #RRGGBB; the first two are shown when it has no logo. */
  colors: readonly string[];
  /** The team's logo, square; null or absent shows its colours instead. */
  logo?: EmbeddedImage | null;
  played: number;
  wins: number;
  losses: number;
  scoreFor: number;
  scoreAgainst: number;
  diff: number;
  points: number;
  /** Shown in place of a logo the team does not have, where there is room. */
  tag?: string;
  /** Latest results, oldest first. */
  form: readonly ('W' | 'L')[];
  /** The colour of the zone the row falls in (title, promotion, barrage…); null for none. */
  zoneColor?: string | null;
  /** A word after the name, such as "Exclue"; the row is then dimmed. */
  note?: string | null;
}

/** One entry of the legend under the table: a zone's colour and what it means. */
export interface StandingsLegendEntry {
  color: string;
  label: string;
}

export interface StandingsImageInput extends FramedInput {
  /** Column labels, already translated: this package holds no user-facing text. */
  headers: {
    rank: string;
    team: string;
    played: string;
    wins: string;
    losses: string;
    for: string;
    against: string;
    diff: string;
    points: string;
    form: string;
  };
  rows: readonly StandingsImageRow[];
  /** The zones the table shows, in table order; none draws no legend. */
  legend?: readonly StandingsLegendEntry[];
}

const FORM_SLOTS = 5;
const HEAD = 46;
const LEGEND = 46;
/** A row's height where nothing limits it, and the most it takes in a tall frame. */
const ROW = 60;
const ROW_MAX = 88;
const BORDERS = 2;
const signed = (value: number) => (value > 0 ? `+${String(value)}` : String(value));
const right: Style = { justifyContent: 'flex-end' };

const legendHeight = (input: StandingsImageInput) => (input.legend?.length ? LEGEND : 0);

/** The picture's size outside a social frame: 1200 px wide, as high as its rows need. */
export function standingsSize(input: StandingsImageInput): FrameSize {
  // Any height that counts as tall: the sizes around the table do not depend on it.
  const around = frameSizes({ height: STANDINGS_IMAGE_WIDTH });
  return {
    width: STANDINGS_IMAGE_WIDTH,
    height: Math.max(
      // Under this, the sizes around the table would be a short frame's.
      1000,
      around.top +
        around.leagueLogo +
        around.gap +
        HEAD +
        BORDERS +
        input.rows.length * ROW +
        legendHeight(input) +
        around.footer,
    ),
  };
}

/** A small triangle pointing up or down: the font has no arrow glyphs. */
function triangle(up: boolean, color: string): ImageNode {
  const points = up ? '0,10 6,0 12,10' : '0,0 12,0 6,10';
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="12" height="10"><polygon points="${points}" fill="${color}"/></svg>`;
  return {
    type: 'img',
    props: {
      src: `data:image/svg+xml;base64,${Buffer.from(svg).toString('base64')}`,
      width: 12,
      height: 10,
      style: { width: 12, height: 10 },
    },
  };
}

/** A rise in green, a fall in red, no move as a dash; nothing before there is a previous week. */
function rankChange(change: number | null, theme: ImageTheme): ImageNode {
  if (change === null) return box({});
  if (change === 0) return text({ fontSize: 20, color: theme.muted }, '–');
  const up = change > 0;
  const color = up ? theme.win : theme.loss;
  return box(
    { alignItems: 'center' },
    triangle(up, color),
    text({ fontSize: 18, fontWeight: 600, color, marginLeft: 6 }, Math.abs(change)),
  );
}

function legend(entries: readonly StandingsLegendEntry[], theme: ImageTheme): ImageNode {
  return box(
    {
      height: LEGEND,
      flexShrink: 0,
      alignItems: 'center',
      justifyContent: 'center',
      fontSize: 19,
      color: theme.muted,
    },
    ...entries.map((entry) =>
      box(
        { alignItems: 'center', margin: '0 14px' },
        box({ width: 14, height: 14, borderRadius: 3, backgroundColor: entry.color }),
        text({ marginLeft: 8 }, entry.label),
      ),
    ),
  );
}

export function standingsImage(
  input: StandingsImageInput,
  frame: FrameSize = standingsSize(input),
): ImageNode {
  const theme = resolveTheme(input.theme);
  const { headers } = input;
  const body = frameBody(frame);
  const wide = body.width > 1000;
  const widths = wide
    ? { rank: 56, change: 60, played: 96, number: 72, diff: 88, points: 92, form: 160 }
    : { rank: 46, change: 46, played: 70, number: 56, diff: 70, points: 72, form: 122 };
  const padding = wide ? 24 : 18;
  const taken =
    widths.rank +
    widths.change +
    widths.played +
    4 * widths.number +
    widths.diff +
    widths.points +
    widths.form;
  const teamWidth = body.width - BORDERS - 6 - 2 * padding - taken;
  const rowHeight = Math.floor(
    Math.min(
      ROW_MAX,
      (body.height - HEAD - BORDERS - legendHeight(input)) / Math.max(1, input.rows.length),
    ),
  );
  const badge = Math.min(wide ? 56 : 48, Math.round(rowHeight * 0.74));
  const nameSize = Math.min(32, Math.round(rowHeight * 0.46));
  const figureSize = Math.min(wide ? 27 : 25, Math.round(rowHeight * 0.42));

  const cells = (
    style: Style,
    values: {
      rank: ImageNode;
      change: ImageNode;
      team: ImageNode;
      /** Played, wins, losses, for, against. */
      numbers: ImageNode[];
      diff: ImageNode;
      points: ImageNode;
      form: ImageNode;
    },
  ) =>
    box(
      { flexShrink: 0, alignItems: 'center', padding: `0 ${String(padding)}px`, ...style },
      box({ width: widths.rank }, values.rank),
      box({ width: widths.change, alignItems: 'center' }, values.change),
      box({ width: teamWidth, alignItems: 'center', overflow: 'hidden' }, values.team),
      ...values.numbers.map((value, index) =>
        // The first number is "played", whose header is a whole word.
        box({ width: index === 0 ? widths.played : widths.number, ...right }, value),
      ),
      box({ width: widths.diff, ...right }, values.diff),
      box({ width: widths.points, ...right }, values.points),
      box({ width: widths.form, ...right }, values.form),
    );

  const label = (content: string) => caps(17, { letterSpacing: 1 }, content);
  const header = cells(
    {
      height: HEAD,
      color: theme.muted,
      borderBottom: `1px solid ${theme.line}`,
      // As wide as a row's zone edge, so that headers sit over their columns.
      borderLeft: '6px solid transparent',
    },
    {
      rank: label(headers.rank),
      change: box({}),
      team: label(headers.team),
      numbers: [headers.played, headers.wins, headers.losses, headers.for, headers.against].map(
        label,
      ),
      diff: label(headers.diff),
      points: label(headers.points),
      form: label(headers.form),
    },
  );

  const rows = input.rows.map((row, index) => {
    const note = row.note ? row.note.length * 10 + 12 : 0;
    const team = box(
      { alignItems: 'center' },
      // A fixed slot, so names line up whether a team has a logo or not.
      box({ width: badge, justifyContent: 'center', flexShrink: 0 }, teamBadge(row, theme, badge)),
      bold(
        {
          marginLeft: 14,
          fontSize: fitted(row.name, teamWidth - badge - 24 - note, nameSize),
          whiteSpace: 'nowrap',
        },
        row.name,
      ),
      ...(row.note ? [caps(15, { marginLeft: 12, color: theme.loss }, row.note)] : []),
    );
    const dot = wide ? 16 : 14;
    const form = box(
      { alignItems: 'center' },
      ...Array.from({ length: FORM_SLOTS }, (_slot, slot) => {
        const result = row.form.slice(-FORM_SLOTS)[slot];
        const color = result === 'W' ? theme.win : result === 'L' ? theme.loss : theme.surface;
        // An empty slot is a ring of the same outer size as a dot: a 2 px border around it.
        const size = result ? dot : dot - 4;
        return box({
          width: size,
          height: size,
          borderRadius: dot / 2,
          marginLeft: wide ? 8 : 6,
          backgroundColor: color,
          border: result ? 'none' : `2px solid ${theme.lineStrong}`,
        });
      }),
    );
    const figure = (value: string | number) =>
      text({ fontSize: figureSize, color: theme.muted }, value);
    return cells(
      {
        height: rowHeight,
        ...rowTint(index, theme),
        // The zone's colour on the row's edge; a transparent edge keeps the columns aligned.
        borderLeft: `6px solid ${row.zoneColor ?? 'transparent'}`,
        opacity: row.note ? 0.6 : 1,
      },
      {
        rank: bold({ fontSize: nameSize }, row.rank),
        change: rankChange(row.change ?? null, theme),
        team,
        numbers: [row.played, row.wins, row.losses, row.scoreFor, row.scoreAgainst].map(figure),
        diff: figure(signed(row.diff)),
        points: bold({ fontSize: nameSize }, row.points),
        form,
      },
    );
  });

  return framed(
    input,
    theme,
    frame,
    box(
      {
        width: body.width,
        height: body.height,
        flexDirection: 'column',
        justifyContent: 'center',
      },
      box(
        {
          ...panelStyle(theme),
          width: body.width - BORDERS,
          flexDirection: 'column',
        },
        header,
        ...rows,
      ),
      ...(input.legend?.length ? [legend(input.legend, theme)] : []),
    ),
  );
}
