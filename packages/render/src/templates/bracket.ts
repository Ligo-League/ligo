import { box, text, type EmbeddedImage, type ImageNode } from '../node.ts';
import { resolveTheme, type ImageTheme } from '../theme.ts';
import { caps, frameBody, framed, teamBadge, type FramedInput } from './frame.ts';

// A cup on a picture for social networks (design doc section 11, `bracket`; maintainer,
// 11 December 2026): the bracket from any round to the final, or one round's matches as a list.

/** Part of the cache key: raise it whenever a picture changes for the same input. */
export const BRACKET_TEMPLATE_VERSION = 1;
/** Matches the first column of a bracket may hold: more, and nobody could read them. */
export const BRACKET_MAX_ROWS = 16;

export interface BracketImageTeam {
  name: string;
  /** Shown instead of the name where a column is narrow. */
  tag: string;
  /** The team's colours as #RRGGBB; the first two are shown when it has no logo. */
  colors: readonly string[];
  logo?: EmbeddedImage | null;
}

export interface BracketImageMatch {
  /** Null: not known yet. */
  teams: readonly [BracketImageTeam | null, BracketImageTeam | null];
  /** The team that went through, by its place in `teams`. */
  winner: 0 | 1 | null;
}

export interface BracketImageColumn {
  /** The round, e.g. "Quarts". */
  name: string;
  /** Under it, e.g. "BO3"; `days` follows where there is room, e.g. "7–10 déc.". */
  format: string;
  days: string;
  /** How many rows the column has: twice the next one's, and one for the final. */
  rows: number;
  /** Each match in its row, from 1; a bye leaves its row empty. `scores`: one per side. */
  matches: readonly (BracketImageMatch & {
    row: number;
    scores: readonly [string, string];
  })[];
}

export interface BracketImageInput extends FramedInput {
  /** The rounds shown, the first one first; the last is the final. */
  columns: readonly BracketImageColumn[];
  /** Over the final, once it is played. */
  champion?: { label: string; team: BracketImageTeam } | null;
}

export interface RoundImageInput extends FramedInput {
  /** The panel's head: the round on the left, its format and days on the right. */
  head: { left: string; right: string };
  /** `center`: between the teams, the score, the time, or a word. */
  matches: readonly (BracketImageMatch & { center: string })[];
  /** In place of a team not known yet, e.g. "À déterminer". */
  unknown: string;
}

interface Place {
  x: number;
  y: number;
}
export interface BracketLayout {
  /** The size of every match's box. */
  width: number;
  height: number;
  /** Where a round's column stands; two for a round drawn on both sides. */
  columns: (column: number) => number[];
  /** The top left corner of a match's box. */
  at: (column: number, row: number) => Place;
  /** The bracket converges on the final from both sides. */
  twoSided: boolean;
}

/** Wider than tall for what it holds: above this, a bracket is drawn from both sides. */
const TWO_SIDED_ABOVE = 17;
const MAX_BOX_HEIGHT = 104;

/** Where the matches of columns of `rows` go in an area of this size. */
export function bracketLayout(
  rows: readonly number[],
  area: { width: number; height: number },
): BracketLayout {
  const last = rows.length - 1;
  const first = rows[0] ?? 1;
  const twoSided = (area.width / area.height) * first > TWO_SIDED_ABOVE;
  const count = twoSided ? 2 * last + 1 : rows.length;
  const gap = twoSided ? 14 : 36;
  const width = (area.width - gap * (count - 1)) / count;
  const perColumn = twoSided ? first / 2 : first;
  const height = Math.min(MAX_BOX_HEIGHT, (area.height / perColumn) * 0.86);
  const x = (column: number) => column * (width + gap);
  return {
    width,
    height,
    twoSided,
    columns: (column) =>
      twoSided && column < last ? [x(column), x(count - 1 - column)] : [x(column)],
    at(column, row) {
      const all = rows[column] ?? 1;
      const split = twoSided && column < last;
      const shown = split ? all / 2 : all;
      const right = split && row > shown;
      const place = right ? row - shown : row;
      return {
        x: x(right ? count - 1 - column : column),
        y: (area.height * (place - 0.5)) / shown - height / 2,
      };
    },
  };
}

/** A narrow column shows its teams' tags. */
const NAMES_FROM = 230;
const HEAD_HEIGHT = 60;
const BORDER = 2;

function matchBox(
  match: BracketImageColumn['matches'][number],
  layout: BracketLayout,
  theme: ImageTheme,
): ImageNode {
  const { width, height } = layout;
  const rowHeight = (height - 2 * BORDER) / 2;
  const padding = width < 140 ? 6 : 12;
  // Where a column is narrow, its width limits them rather than its rows' height.
  const badge = Math.round(Math.min(rowHeight * 0.66, width * 0.18));
  const fontSize = Math.round(Math.min(24, rowHeight * 0.52, width * 0.14));
  const side = (index: 0 | 1) => {
    const team = match.teams[index];
    const won = match.winner === index;
    const lost = match.winner !== null && !won;
    return box(
      { height: rowHeight, alignItems: 'center', padding: `0 ${String(padding)}px` },
      ...(team
        ? [
            box(
              { width: badge, flexShrink: 0, justifyContent: 'center' },
              teamBadge(team, theme, badge),
            ),
            text(
              {
                flexGrow: 1,
                flexShrink: 1,
                marginLeft: padding - 1,
                overflow: 'hidden',
                textOverflow: 'ellipsis',
                whiteSpace: 'nowrap',
                fontSize,
                fontWeight: won ? 600 : 400,
                color: lost ? theme.faint : theme.text,
              },
              width >= NAMES_FROM ? team.name : team.tag,
            ),
            text(
              {
                flexShrink: 0,
                marginLeft: 4,
                fontSize,
                fontWeight: won ? 600 : 400,
                color: lost ? theme.faint : theme.text,
              },
              match.scores[index],
            ),
          ]
        : []),
    );
  };
  return box(
    {
      // Satori adds a border outside the size given.
      width: width - 2 * BORDER,
      height: height - 2 * BORDER,
      flexDirection: 'column',
      backgroundColor: theme.surface,
      border: `${String(BORDER)}px solid ${theme.line}`,
      borderRadius: 4,
      overflow: 'hidden',
    },
    side(0),
    box({ height: 1, marginTop: -1, backgroundColor: theme.line }),
    side(1),
  );
}

const line = (theme: ImageTheme, x: number, y: number, width: number, height: number) =>
  box({
    position: 'absolute',
    left: Math.min(x, x + width),
    top: Math.min(y, y + height),
    width: Math.max(2, Math.abs(width)),
    height: Math.max(2, Math.abs(height)),
    backgroundColor: theme.faint,
  });

/** From a match to the one its winner goes to: out, along, and in. */
function connector(
  layout: BracketLayout,
  column: number,
  row: number,
  theme: ImageTheme,
): ImageNode[] {
  const from = layout.at(column, row);
  const to = layout.at(column + 1, Math.ceil(row / 2));
  const rightwards = to.x > from.x;
  const start = rightwards ? from.x + layout.width : from.x;
  const end = rightwards ? to.x : to.x + layout.width;
  const middle = (start + end) / 2;
  const y = from.y + layout.height / 2 - 1;
  const toY = to.y + layout.height / 2 - 1;
  return [
    line(theme, start, y, middle - start, 2),
    // Two pixels more, so that the corners meet.
    line(theme, middle, Math.min(y, toY), 2, Math.abs(toY - y) + 2),
    line(theme, middle, toY, end - middle, 2),
  ];
}

/** The bracket at a frame's size. */
export function bracketImage(
  input: BracketImageInput,
  frame: { width: number; height: number },
): ImageNode {
  const theme = resolveTheme(input.theme, input.look);
  const body = frameBody(frame);
  const area = { width: body.width, height: body.height - HEAD_HEIGHT };
  const layout = bracketLayout(
    input.columns.map((column) => column.rows),
    area,
  );
  const last = input.columns.length - 1;
  const narrow = layout.width < 170;

  const heads = input.columns.flatMap((column, index) =>
    layout.columns(index).map((x) =>
      box(
        {
          position: 'absolute',
          left: x,
          top: 0,
          width: layout.width,
          flexDirection: 'column',
          alignItems: 'center',
        },
        text({ fontSize: narrow ? 16 : 22, fontWeight: 600, whiteSpace: 'nowrap' }, column.name),
        text(
          { fontSize: narrow ? 13 : 16, color: theme.muted, whiteSpace: 'nowrap', marginTop: 2 },
          narrow ? column.format : `${column.format} · ${column.days}`,
        ),
      ),
    ),
  );
  // Lines first: the boxes cover their ends.
  const lines = input.columns.flatMap((column, index) =>
    index === last
      ? []
      : column.matches.flatMap((match) => connector(layout, index, match.row, theme)),
  );
  const boxes = input.columns.flatMap((column, index) =>
    column.matches.map((match) => {
      const { x, y } = layout.at(index, match.row);
      return box({ position: 'absolute', left: x, top: y }, matchBox(match, layout, theme));
    }),
  );
  const final = layout.at(last, 1);
  const crown = input.champion
    ? [
        box(
          {
            position: 'absolute',
            left: final.x,
            top: final.y - 122,
            width: layout.width,
            height: 108,
            flexDirection: 'column',
            alignItems: 'center',
            justifyContent: 'flex-end',
          },
          caps(
            { fontSize: narrow ? 12 : 16, letterSpacing: 1.5, color: theme.accentInk },
            input.champion.label,
          ),
          teamBadge(input.champion.team, theme, 52),
          text(
            { fontSize: narrow ? 18 : 24, fontWeight: 600, whiteSpace: 'nowrap' },
            narrow ? input.champion.team.tag : input.champion.team.name,
          ),
        ),
      ]
    : [];

  return framed(
    input,
    theme,
    frame,
    box(
      { width: body.width, height: body.height, position: 'relative' },
      ...heads,
      box(
        {
          position: 'absolute',
          left: 0,
          top: HEAD_HEIGHT,
          width: area.width,
          height: area.height,
        },
        ...lines,
        ...boxes,
        ...crown,
      ),
    ),
  );
}

const LIST_HEAD = 52;
/** Under this height, a list's rows go side by side. */
const LIST_MIN_ROW = 56;

/** One round's matches, one under the other, or in two columns where they need it. */
export function roundImage(
  input: RoundImageInput,
  frame: { width: number; height: number },
): ImageNode {
  const theme = resolveTheme(input.theme, input.look);
  const body = frameBody(frame);
  // Under the panel, the same air as over it would be too much; none at all, too little.
  const room = body.height - LIST_HEAD - 2 * BORDER - 8;
  const count = Math.max(1, input.matches.length);
  const sideBySide = room / count < LIST_MIN_ROW || (frame.width > frame.height && count > 4);
  const perColumn = sideBySide ? Math.ceil(count / 2) : count;
  const rowHeight = Math.min(150, Math.floor(room / perColumn));
  const badge = Math.min(72, Math.round(rowHeight * 0.6));
  const fontSize = Math.min(sideBySide ? 22 : 32, Math.round(rowHeight * 0.36));
  const centerWidth = sideBySide ? 130 : 240;

  const team = (match: RoundImageInput['matches'][number], index: 0 | 1) => {
    const shown = match.teams[index];
    const lost = match.winner !== null && match.winner !== index;
    const name = text(
      {
        flexShrink: 1,
        fontSize,
        lineHeight: 1.1,
        fontWeight: match.winner === index ? 600 : 400,
        color: shown === null || lost ? theme.faint : theme.text,
        textAlign: index === 0 ? 'right' : 'left',
        margin: '0 14px',
      },
      shown?.name ?? input.unknown,
    );
    // An empty slot keeps the names of teams not known yet in line.
    const mark = box(
      { width: badge, flexShrink: 0, justifyContent: 'center' },
      ...(shown ? [teamBadge(shown, theme, badge)] : []),
    );
    return box(
      {
        flexGrow: 1,
        flexBasis: 0,
        alignItems: 'center',
        justifyContent: index === 0 ? 'flex-end' : 'flex-start',
      },
      ...(index === 0 ? [name, mark] : [mark, name]),
    );
  };
  const row = (match: RoundImageInput['matches'][number]) =>
    box(
      {
        height: rowHeight - BORDER,
        flexShrink: 0,
        alignItems: 'center',
        padding: '0 10px',
        borderBottom: `2px solid ${theme.line}`,
      },
      team(match, 0),
      text(
        {
          width: centerWidth,
          flexShrink: 0,
          justifyContent: 'center',
          textAlign: 'center',
          fontWeight: 600,
          // A score is read from afar; a date is longer than a score.
          fontSize: match.center.length > 5 ? Math.min(22, fontSize) * 0.85 : fontSize * 1.15,
          color: match.center.length > 5 ? theme.muted : theme.text,
        },
        match.center,
      ),
      team(match, 1),
    );
  const column = (matches: RoundImageInput['matches']) =>
    box({ flexGrow: 1, flexBasis: 0, flexDirection: 'column' }, ...matches.map(row));

  return framed(
    input,
    theme,
    frame,
    box(
      { flexGrow: 1, flexDirection: 'column' },
      box(
        {
          flexDirection: 'column',
          backgroundColor: theme.surface,
          border: `2px solid ${theme.line}`,
          borderRadius: 4,
          overflow: 'hidden',
        },
        box(
          {
            height: LIST_HEAD - BORDER,
            flexShrink: 0,
            alignItems: 'center',
            justifyContent: 'space-between',
            padding: '0 28px',
            backgroundColor: theme.surfaceAlt,
            borderBottom: `2px solid ${theme.line}`,
            fontSize: 22,
            color: theme.muted,
          },
          caps({}, input.head.left),
          text({}, input.head.right),
        ),
        box(
          {},
          column(input.matches.slice(0, perColumn)),
          ...(sideBySide
            ? [
                box({ width: 2, flexShrink: 0, backgroundColor: theme.line }),
                column(input.matches.slice(perColumn)),
              ]
            : []),
        ),
      ),
    ),
  );
}
