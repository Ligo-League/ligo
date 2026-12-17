import type { FrameSize } from '../frames.ts';
import {
  box,
  photo,
  text,
  type EmbeddedImage,
  type EmbeddedPhoto,
  type ImageNode,
  type Style,
} from '../node.ts';
import { alpha, CONDENSED, resolveTheme, type ImageTheme } from '../theme.ts';
import {
  bold,
  caps,
  fitted,
  fittedCaps,
  frameBody,
  framed,
  panelStyle,
  rowTint,
  teamBadge,
  type FramedInput,
} from './frame.ts';

// One match on a picture for social networks (design doc section 11): its time once agreed, or
// its result, as the stream's scenes show a match (maintainer, 17 December 2026): the teams with
// their logos, then the maps as slanted pictures, then the players' figures.

export const MATCH_CARD_SIZE = 1080;
/** Part of the cache key: raise it whenever the picture changes for the same input. */
export const MATCH_CARD_TEMPLATE_VERSION = 5;

export interface MatchCardTeam {
  name: string;
  /** Shown in place of a logo the team does not have. */
  tag?: string;
  /** The team's colours as #RRGGBB; the first two are shown with neither logo nor tag. */
  colors: readonly string[];
  logo?: EmbeddedImage | null;
  /** A small line under the name, such as its seed in a cup; absent or null shows nothing. */
  note?: string | null;
}

/** A match to come: the word between the teams, then when it is played. */
export interface MatchCardTime {
  versus: string;
  time: string;
  date: string;
  zone: string;
}

export interface MatchCardInput extends FramedInput {
  /** The week or the round, after the title; a date, at the bottom right. */
  head: { left: string; right?: string | null };
  teams: readonly [MatchCardTeam, MatchCardTeam];
  /** Between the teams: each side's score, when it is played, or a word such as "Forfait". */
  center: { a: string; b: string } | MatchCardTime | string;
  /** The team that won, by its place in `teams`: the other is dimmed. */
  winner: 0 | 1 | null;
  /** Under the teams, centred: the first line large, the others smaller. */
  lines: readonly string[];
  /** The one map of a match, as a banner; absent or null draws none. */
  banner?: MatchCardBanner | null;
  /** A series' maps, side by side under the teams; absent or empty draws none. */
  maps?: readonly MatchCardMap[];
  /** Each side's players with one figure per column, already formatted. Absent or null: none. */
  scoreboard?: MatchCardScoreboard | null;
}

export interface MatchCardBanner {
  /** Over the name, e.g. "Carte jouée". */
  label: string;
  name: string;
  note?: string | null;
  picture?: EmbeddedPhoto | null;
}

export interface MatchCardMap {
  /** Over the picture, e.g. "Carte 1". */
  label?: string;
  name: string;
  a: number;
  b: number;
  /** Under the map's score, smaller, such as "prolongation". */
  note?: string | null;
  picture?: EmbeddedPhoto | null;
}

export interface MatchCardScoreboard {
  /** Short headers, e.g. "K", "D", "A". */
  columns: readonly string[];
  sides: readonly [readonly MatchCardRow[], readonly MatchCardRow[]];
}

export interface MatchCardRow {
  name: string;
  values: readonly string[];
}

const BOARD_HEAD = 42;
/** How far a map's sides lean, and what is left between two. */
const SLANT = 22;
const MAP_GAP = 6;
/** Under these heights, a map leaves out its winner's logo, then its number. */
const MAP_LOGO_FROM = 200;
const MAP_LABEL_FROM = 130;

/**
 * Who gets what height: the players' figures take what their rows need, the maps a share of the
 * rest, the lines theirs, and the teams what is left. A taller frame gives each more air.
 */
function sizesFor(frame: FrameSize, input: MatchCardInput) {
  const body = frameBody(frame);
  const short = frame.height < 1000;
  const gap = short ? 18 : 26;
  const board = input.scoreboard ?? null;
  const boardRows = board ? Math.max(board.sides[0].length, board.sides[1].length) : 0;
  const boardRow = short ? 31 : frame.height > 1200 ? 50 : 38;
  const boardHeight = board ? BOARD_HEAD + boardRows * boardRow + 6 : 0;
  const rest = body.height - (board ? boardHeight + gap : 0);
  const maps = input.maps?.length ?? 0;
  const mapHeight =
    maps > 0
      ? Math.round(Math.min(360, rest * 0.46))
      : input.banner
        ? Math.round(Math.min(170, rest * 0.28))
        : 0;
  const [headline, ...details] = input.lines;
  const lines = headline === undefined ? 0 : 56 + details.length * 34;
  const teams = rest - (mapHeight ? mapHeight + gap : 0) - lines;
  const name = Math.round(Math.min(54, Math.max(32, teams * 0.13)));
  const noted = input.teams.some((team) => team.note);
  // Under a logo: a name that may take two lines, a note, and the team's line.
  const under = name * 2.2 + (noted ? 30 : 0) + 34;
  const logo = Math.round(Math.min(270, Math.max(84, teams - under)));
  return { ...body, short, gap, boardRow, boardHeight, mapHeight, teams, name, logo };
}
type Sizes = ReturnType<typeof sizesFor>;

const CENTER_SHARE = 0.34;

function teamColumn(
  input: MatchCardInput,
  index: 0 | 1,
  theme: ImageTheme,
  sizes: Sizes,
): ImageNode {
  const team = input.teams[index];
  const lost = input.winner !== null && input.winner !== index;
  const width = (sizes.width * (1 - CENTER_SHARE)) / 2;
  // The longest word holds on a line; the whole name may take two.
  const longest = team.name.split(/\s+/).reduce((a, b) => (b.length > a.length ? b : a), '');
  return box(
    {
      width,
      flexShrink: 0,
      flexDirection: 'column',
      alignItems: 'center',
      ...(lost ? { opacity: 0.55 } : {}),
    },
    teamBadge(team, theme, sizes.logo),
    bold(
      {
        marginTop: 14,
        fontSize: Math.min(
          fitted(longest, width - 10, sizes.name),
          fitted(team.name, (width - 10) * 1.8, sizes.name),
        ),
        lineHeight: 1.05,
        textAlign: 'center',
      },
      team.name,
    ),
    ...(team.note
      ? [text({ fontSize: 20, color: theme.muted, marginTop: 4, textAlign: 'center' }, team.note)]
      : []),
    box({ width: 120, height: 4, marginTop: 14, backgroundColor: theme.sides[index] }),
  );
}

/** Two scores and the dash between them, the lower one dimmed. */
function score(
  shown: { a: string | number; b: string | number },
  winner: 0 | 1 | null,
  fontSize: number,
  dim: string,
  theme: ImageTheme,
): ImageNode {
  const digit = (value: string | number, side: 0 | 1) =>
    bold(
      { fontSize, lineHeight: 1, color: winner === null || winner === side ? theme.text : dim },
      value,
    );
  return box(
    { alignItems: 'center', flexShrink: 0 },
    digit(shown.a, 0),
    bold({ fontSize, lineHeight: 1, color: dim, margin: `0 ${String(fontSize * 0.16)}px` }, '–'),
    digit(shown.b, 1),
  );
}

function center(input: MatchCardInput, theme: ImageTheme, sizes: Sizes): ImageNode {
  const { center: shown, winner } = input;
  const width = sizes.width * CENTER_SHARE;
  const large = Math.min(160, Math.max(72, sizes.teams * 0.36));
  if (typeof shown === 'string') {
    return bold({ fontSize: fitted(shown, width, large * 0.7), lineHeight: 1 }, shown);
  }
  if ('a' in shown) {
    const digits = `${shown.a}–${shown.b}`.length;
    // Wider than the column when both sides reach two digits: it shrinks then.
    const size = Math.round(Math.min(large, width / (digits * 0.62)));
    return score(shown, winner, size, theme.faint, theme);
  }
  return box(
    { flexDirection: 'column', alignItems: 'center' },
    caps(Math.round(large * 0.28), { color: theme.faint }, shown.versus),
    bold({ fontSize: Math.round(large * 0.72), lineHeight: 1, marginTop: 14 }, shown.time),
    caps(fittedCaps(shown.date, width, 26), { color: theme.muted, marginTop: 18 }, shown.date),
    text({ fontSize: 20, color: theme.faint, marginTop: 6 }, shown.zone),
  );
}

/** A slanted picture, darkened so that what is written on it reads; a plain panel without one. */
function slanted(
  image: EmbeddedPhoto | null | undefined,
  width: number,
  height: number,
  shade: string,
  theme: ImageTheme,
  style: Style,
  ...content: ImageNode[]
): ImageNode {
  const px = (x: number, y: number) => `${String(x)}px ${String(y)}px`;
  const outline = [px(SLANT, 0), px(width, 0), px(width - SLANT, height), px(0, height)];
  const whole = { position: 'absolute', left: 0, top: 0, width, height } as const;
  return box(
    {
      position: 'relative',
      width,
      height,
      flexShrink: 0,
      overflow: 'hidden',
      clipPath: `polygon(${outline.join(', ')})`,
      backgroundColor: theme.surface,
      ...style,
    },
    ...(image ? [photo(image, width, height), box({ ...whole, backgroundImage: shade })] : []),
    ...content.map((node) => box(whole, node)),
  );
}

function mapBand(
  input: MatchCardInput,
  maps: readonly MatchCardMap[],
  theme: ImageTheme,
  sizes: Sizes,
): ImageNode {
  const height = sizes.mapHeight;
  const step = SLANT - MAP_GAP;
  // One or two maps would be far wider than high: they keep a card's shape, centred.
  const width = Math.min((sizes.width + (maps.length - 1) * step) / maps.length, height * 2.6);
  const inner = width - 2 * SLANT;
  const roomy = height >= 240;
  const dark = theme.background;
  const shade = `linear-gradient(180deg, ${alpha(dark, 0.82)}, ${alpha(dark, 0.42)} 40%, ${alpha(dark, 0.92)})`;
  return box(
    { width: sizes.width, justifyContent: 'center', flexShrink: 0, height },
    ...maps.map((map, index) => {
      const winner = map.a === map.b ? null : map.a > map.b ? 0 : 1;
      return slanted(
        map.picture,
        width,
        height,
        shade,
        theme,
        index > 0 ? { marginLeft: -step } : {},
        box(
          {
            width,
            height: height - 28,
            marginTop: 14,
            flexDirection: 'column',
            alignItems: 'center',
            justifyContent: 'space-between',
          },
          map.label && height >= MAP_LABEL_FROM
            ? caps(15, { color: theme.muted }, map.label)
            : box({}),
          box(
            { flexDirection: 'column', alignItems: 'center' },
            ...(winner !== null && height >= MAP_LOGO_FROM
              ? [
                  box(
                    { marginBottom: roomy ? 10 : 4 },
                    teamBadge(
                      input.teams[winner],
                      theme,
                      Math.round(height * (roomy ? 0.29 : 0.22)),
                    ),
                  ),
                ]
              : []),
            score(map, winner, Math.round(Math.min(44, height * 0.22)), theme.muted, theme),
            ...(map.note
              ? [text({ fontSize: 16, color: theme.text, marginTop: 4 }, map.note)]
              : []),
          ),
          bold({ fontSize: fitted(map.name, inner, 32), whiteSpace: 'nowrap' }, map.name),
        ),
      );
    }),
  );
}

function mapBanner(banner: MatchCardBanner, theme: ImageTheme, sizes: Sizes): ImageNode {
  const { width, mapHeight: height } = sizes;
  const dark = theme.background;
  const shade = `linear-gradient(90deg, ${alpha(dark, 0.92)}, ${alpha(dark, 0.25)})`;
  return slanted(
    banner.picture,
    width,
    height,
    shade,
    theme,
    {},
    box(
      { height, marginLeft: 56, flexDirection: 'column', justifyContent: 'center' },
      caps(17, { color: theme.muted }, banner.label),
      box(
        { alignItems: 'baseline', marginTop: 2 },
        bold({ fontSize: Math.min(48, Math.round(height * 0.34)) }, banner.name),
        ...(banner.note
          ? [text({ fontSize: 22, color: theme.muted, marginLeft: 16 }, banner.note)]
          : []),
      ),
    ),
  );
}

/** One side's table: the team as a header over its columns, then a row per player. */
function sideTable(
  team: MatchCardTeam,
  color: string,
  columns: readonly string[],
  rows: readonly MatchCardRow[],
  theme: ImageTheme,
  sizes: Sizes,
): ImageNode {
  const figure = (content: string, style: Style = {}) =>
    text({ width: 56, flexShrink: 0, justifyContent: 'flex-end', ...style }, content);
  const fontSize = Math.min(25, Math.round(sizes.boardRow * 0.58));
  const width = (sizes.width - sizes.gap) / 2 - 2;
  return box(
    { ...panelStyle(theme), width, flexDirection: 'column' },
    box({ height: 4, flexShrink: 0, backgroundColor: color }),
    box(
      {
        height: BOARD_HEAD - 5,
        flexShrink: 0,
        alignItems: 'center',
        padding: '0 18px',
        color: theme.muted,
        borderBottom: `1px solid ${theme.line}`,
      },
      caps(
        fittedCaps(team.name, width - 56 * columns.length - 40, 17),
        { flexGrow: 1, flexShrink: 1, overflow: 'hidden' },
        team.name,
      ),
      ...columns.map((column) =>
        figure(column, { fontFamily: CONDENSED, fontWeight: 600, fontSize: 18 }),
      ),
    ),
    ...rows.map((row, index) =>
      box(
        {
          height: sizes.boardRow,
          alignItems: 'center',
          fontSize,
          padding: '0 18px',
          ...rowTint(index, theme),
        },
        text(
          {
            flexGrow: 1,
            flexShrink: 1,
            overflow: 'hidden',
            whiteSpace: 'nowrap',
            fontWeight: 600,
          },
          row.name,
        ),
        ...row.values.map((value) => figure(value)),
      ),
    ),
  );
}

/** The card at a frame's size (design doc section 11, "Frames"): square by default. */
export function matchCardImage(
  input: MatchCardInput,
  frame: FrameSize = { width: MATCH_CARD_SIZE, height: MATCH_CARD_SIZE },
): ImageNode {
  const theme = resolveTheme(input.theme);
  const board = input.scoreboard ?? null;
  const maps = input.maps ?? [];
  const sizes = sizesFor(frame, input);
  const [first, second] = input.teams;
  const [headline, ...details] = input.lines;
  const spaced = (node: ImageNode) => box({ flexShrink: 0, marginTop: sizes.gap }, node);
  const content = box(
    { width: sizes.width, height: sizes.height, flexDirection: 'column' },
    box(
      { flexGrow: 1, flexDirection: 'column', justifyContent: 'center' },
      // The logos stay level when one name takes two lines, and the score beside them.
      box(
        { alignItems: 'flex-start' },
        teamColumn(input, 0, theme, sizes),
        box(
          {
            width: sizes.width * CENTER_SHARE,
            height: sizes.logo,
            flexShrink: 0,
            alignItems: 'center',
            justifyContent: 'center',
          },
          center(input, theme, sizes),
        ),
        teamColumn(input, 1, theme, sizes),
      ),
      ...(headline === undefined
        ? []
        : [
            box(
              { flexDirection: 'column', alignItems: 'center', marginTop: 18 },
              bold({ fontSize: 34 }, headline),
              ...details.map((line) =>
                text({ fontSize: 24, color: theme.muted, marginTop: 4 }, line),
              ),
            ),
          ]),
    ),
    ...(maps.length > 0
      ? [spaced(mapBand(input, maps, theme, sizes))]
      : input.banner
        ? [spaced(mapBanner(input.banner, theme, sizes))]
        : []),
    ...(board
      ? [
          spaced(
            box(
              { width: sizes.width, justifyContent: 'space-between' },
              sideTable(first, theme.sides[0], board.columns, board.sides[0], theme, sizes),
              sideTable(second, theme.sides[1], board.columns, board.sides[1], theme, sizes),
            ),
          ),
        ]
      : []),
  );
  return framed(input, theme, frame, content, { stage: input.head.left, note: input.head.right });
}
