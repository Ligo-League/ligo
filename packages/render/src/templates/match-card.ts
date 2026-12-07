import { box, picture, text, type EmbeddedImage, type ImageNode, type Style } from '../node.ts';
import { FONT_FAMILY, resolveTheme, type ImageTheme, type ThemeOverrides } from '../theme.ts';

// One match on a picture for social networks (design doc section 11): its time once agreed, or
// its result. It reads like the website's match page (look phase, maintainer, 7 December 2026):
// the league at the top, one white panel with the teams, the score and the maps, the platform's
// mark at the bottom. Every text arrives translated: this package holds no user-facing text.

export const MATCH_CARD_SIZE = 1080;
/** Part of the cache key: raise it whenever the picture changes for the same input. */
export const MATCH_CARD_TEMPLATE_VERSION = 4;

export interface MatchCardTeam {
  name: string;
  /** The team's colours as #RRGGBB; the first two are shown when it has no logo. */
  colors: readonly string[];
  logo?: EmbeddedImage | null;
  /** A small line under the name, such as its seed in a cup; absent or null shows nothing. */
  note?: string | null;
}

export interface MatchCardInput {
  /** The league, top left: its logo, or else its name on a badge in the accent colour. */
  league: { name: string; logo?: EmbeddedImage | null };
  /** Beside the league, large: the division, or the cup. */
  title: string;
  /** Under the title: the competition and season, e.g. "LFR · Saison 3". */
  subtitle: string;
  /** Top right: what the picture announces, e.g. "Résultat". */
  label: string;
  /** The panel's head: the week or the round on the left, a date on the right. */
  head: { left: string; right?: string | null };
  teams: readonly [MatchCardTeam, MatchCardTeam];
  /** Between the teams: each side's score, or a word such as "VS" or "Forfait". */
  center: { a: string; b: string } | string;
  /** The team that won, by its place in `teams`: the other's name and score are greyed. */
  winner: 0 | 1 | null;
  /** Under the teams, centred: the first line large (a time), the others smaller. */
  lines: readonly string[];
  /** A series' maps, one row each under the teams; absent or empty draws none. */
  maps?: readonly MatchCardMap[];
  /** Each side's players with one figure per column, already formatted. Absent or null: none. */
  scoreboard?: MatchCardScoreboard | null;
  /** The platform's name, beside its mark at the bottom. */
  brand: string;
  theme?: ThemeOverrides;
}

export interface MatchCardMap {
  name: string;
  a: number;
  b: number;
  /** After the map's name, smaller, such as "prolongation". */
  note?: string | null;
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

/**
 * Sizes for a frame and what the card holds: a landscape frame is short, so everything tightens;
 * the logos and the score take the height the maps, the table and the lines leave.
 */
function sizesFor(frame: { width: number; height: number }, input: MatchCardInput) {
  const short = frame.height < 1000;
  const board = input.scoreboard ?? null;
  const fixed = {
    gutter: short ? 48 : 56,
    header: short ? 116 : 150,
    leagueLogo: short ? 68 : 84,
    title: short ? 32 : 36,
    subtitle: short ? 22 : 26,
    gap: short ? 22 : 36,
    head: short ? 48 : 56,
    name: short || board ? 32 : 38,
    mapRow: short ? 46 : 58,
    boardRow: short ? 30 : 36,
    footer: short ? 72 : 88,
    teamWidth: Math.round(frame.width * 0.3),
  };
  const boardRows = board ? Math.max(board.sides[0].length, board.sides[1].length) + 1 : 0;
  const [headline, ...details] = input.lines;
  const taken =
    fixed.header +
    fixed.gap +
    fixed.head +
    fixed.footer +
    (input.maps?.length ?? 0) * fixed.mapRow +
    (board ? boardRows * fixed.boardRow + 34 : 0) +
    (headline === undefined ? 0 : 80 + details.length * 36);
  // The rest holds a logo over a name that may take two lines, and a note under it.
  const room = frame.height - taken - fixed.name * 2.4 - 70;
  const logo = Math.round(Math.min(190, Math.max(84, room)));
  return { ...fixed, logo, score: Math.round(Math.min(140, Math.max(84, logo * 0.75))) };
}
type Sizes = ReturnType<typeof sizesFor>;

const caps = (style: Style, content: string) =>
  text({ fontWeight: 600, letterSpacing: 2.5, ...style }, content.toUpperCase());

function badge(team: MatchCardTeam, theme: ImageTheme, size: number): ImageNode {
  if (team.logo) return picture(team.logo, size);
  const side = Math.round(size * 0.8);
  const [first = theme.faint, second = first] = team.colors;
  // The team's two colours, outlined so that a light colour does not vanish on white.
  return box(
    {
      width: side,
      height: side,
      borderRadius: side / 2,
      overflow: 'hidden',
      border: `3px solid ${theme.line}`,
    },
    box({ flexGrow: 1, backgroundColor: first }),
    box({ flexGrow: 1, backgroundColor: second }),
  );
}

/** The league's logo, or its name on a badge in its colour, as on the website's bar. */
function leagueMark(input: MatchCardInput, theme: ImageTheme, sizes: Sizes): ImageNode {
  if (input.league.logo) return picture(input.league.logo, sizes.leagueLogo);
  return text(
    {
      backgroundColor: theme.accent,
      color: theme.onAccent,
      fontSize: Math.round(sizes.leagueLogo * 0.4),
      fontWeight: 600,
      letterSpacing: 2,
      padding: '6px 16px',
    },
    input.league.name,
  );
}

/** Ligo's mark, the white L on a charcoal square of `static/brand/ligo.png`, drawn to scale. */
function ligoMark(size: number): ImageNode {
  const at = (share: number) => Math.round(size * share);
  const stroke = { position: 'absolute', backgroundColor: '#FFFFFF' } as const;
  return box(
    {
      position: 'relative',
      width: size,
      height: size,
      borderRadius: at(0.14),
      backgroundColor: '#222527',
    },
    box({ ...stroke, left: at(0.23), top: at(0.166), width: at(0.123), height: at(0.664) }),
    box({ ...stroke, left: at(0.23), top: at(0.707), width: at(0.542), height: at(0.123) }),
  );
}

function header(input: MatchCardInput, theme: ImageTheme, sizes: Sizes): ImageNode {
  return box(
    {
      height: sizes.header,
      flexShrink: 0,
      alignItems: 'center',
      padding: `0 ${String(sizes.gutter)}px`,
      backgroundColor: theme.surface,
      // The website's bar ends on a thin rule in the league's colour.
      borderBottom: `6px solid ${theme.accent}`,
    },
    leagueMark(input, theme, sizes),
    box(
      { flexDirection: 'column', flexGrow: 1, flexShrink: 1, marginLeft: 26 },
      text({ fontSize: sizes.title, fontWeight: 600 }, input.title),
      text({ fontSize: sizes.subtitle, color: theme.muted, marginTop: 2 }, input.subtitle),
    ),
    caps(
      {
        flexShrink: 0,
        fontSize: 22,
        color: theme.accent,
        border: `2px solid ${theme.accent}`,
        padding: '6px 14px',
      },
      input.label,
    ),
  );
}

function teamColumn(
  team: MatchCardTeam,
  lost: boolean,
  theme: ImageTheme,
  sizes: Sizes,
): ImageNode {
  return box(
    { width: sizes.teamWidth, flexShrink: 0, flexDirection: 'column', alignItems: 'center' },
    box(
      { width: sizes.logo, height: sizes.logo, alignItems: 'center', justifyContent: 'center' },
      badge(team, theme, sizes.logo),
    ),
    // Only the loser's name is greyed: a greyed logo would lose its colours.
    text(
      {
        marginTop: 16,
        fontSize: sizes.name,
        fontWeight: 600,
        lineHeight: 1.15,
        textAlign: 'center',
        color: lost ? theme.muted : theme.text,
      },
      team.name,
    ),
    ...(team.note ? [text({ fontSize: 22, color: theme.faint, marginTop: 4 }, team.note)] : []),
  );
}

function center(input: MatchCardInput, theme: ImageTheme, sizes: Sizes): ImageNode {
  const { center: shown, winner } = input;
  if (typeof shown === 'string') {
    return text(
      { fontSize: shown.length > 5 ? sizes.score * 0.4 : sizes.score * 0.6, fontWeight: 600 },
      shown,
    );
  }
  const digit = (value: string, side: 0 | 1) =>
    text(
      {
        fontSize: sizes.score,
        fontWeight: 600,
        lineHeight: 1,
        color: winner === null || winner === side ? theme.text : theme.faint,
      },
      value,
    );
  return box(
    { alignItems: 'center', flexShrink: 0 },
    digit(shown.a, 0),
    text({ fontSize: sizes.score * 0.6, color: theme.line, margin: '0 22px' }, '–'),
    digit(shown.b, 1),
  );
}

function mapRows(maps: readonly MatchCardMap[], theme: ImageTheme, sizes: Sizes): ImageNode {
  const score = (value: number, won: boolean, align: 'flex-start' | 'flex-end') =>
    text(
      {
        width: 160,
        justifyContent: align,
        fontSize: Math.round(sizes.mapRow * 0.52),
        fontWeight: won ? 600 : 400,
        color: won ? theme.text : theme.faint,
      },
      String(value),
    );
  return box(
    { flexDirection: 'column', flexShrink: 0, borderTop: `2px solid ${theme.line}` },
    ...maps.map((map) =>
      box(
        {
          height: sizes.mapRow,
          alignItems: 'center',
          padding: '0 48px',
          borderBottom: `2px solid ${theme.line}`,
        },
        score(map.a, map.a > map.b, 'flex-end'),
        box(
          { flexGrow: 1, justifyContent: 'center', alignItems: 'baseline' },
          text({ fontSize: Math.round(sizes.mapRow * 0.45) }, map.name),
          ...(map.note
            ? [text({ fontSize: 20, color: theme.faint, marginLeft: 10 }, map.note)]
            : []),
        ),
        score(map.b, map.b > map.a, 'flex-start'),
      ),
    ),
  );
}

/** One side's table: the team as a header over its columns, then a row per player. */
function sideTable(
  team: MatchCardTeam,
  columns: readonly string[],
  rows: readonly MatchCardRow[],
  theme: ImageTheme,
  sizes: Sizes,
): ImageNode {
  const figure = (content: string, style: Style = {}) =>
    text({ width: 56, flexShrink: 0, justifyContent: 'flex-end', ...style }, content);
  const fontSize = Math.round(sizes.boardRow * 0.6);
  return box(
    { flexDirection: 'column', flexBasis: 0, flexGrow: 1 },
    box(
      {
        height: sizes.boardRow + 2,
        alignItems: 'center',
        fontSize: fontSize - 4,
        color: theme.muted,
        borderBottom: `2px solid ${theme.line}`,
      },
      caps({ flexGrow: 1, flexShrink: 1, letterSpacing: 2, overflow: 'hidden' }, team.name),
      ...columns.map((column) => figure(column, { fontWeight: 600 })),
    ),
    ...rows.map((row, index) =>
      box(
        {
          height: sizes.boardRow,
          alignItems: 'center',
          fontSize,
          padding: '0 6px',
          margin: '0 -6px',
          backgroundColor: index % 2 === 1 ? theme.surfaceAlt : theme.surface,
        },
        text({ flexGrow: 1, flexShrink: 1, overflow: 'hidden', whiteSpace: 'nowrap' }, row.name),
        ...row.values.map((value) => figure(value)),
      ),
    ),
  );
}

/**
 * The card at a frame's size (design doc section 11, "Frames"): square by default. The teams
 * take the room the maps and the table leave, so a taller frame gives them more air.
 */
export function matchCardImage(
  input: MatchCardInput,
  frame: { width: number; height: number } = { width: MATCH_CARD_SIZE, height: MATCH_CARD_SIZE },
): ImageNode {
  const theme = resolveTheme(input.theme);
  const board = input.scoreboard ?? null;
  const maps = input.maps ?? [];
  const sizes = sizesFor(frame, input);
  const [first, second] = input.teams;
  const lost = (index: 0 | 1) => input.winner !== null && input.winner !== index;
  const [headline, ...details] = input.lines;
  const panel = box(
    {
      flexGrow: 1,
      flexDirection: 'column',
      backgroundColor: theme.surface,
      border: `2px solid ${theme.line}`,
      borderRadius: 4,
      overflow: 'hidden',
    },
    box(
      {
        height: sizes.head,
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
      text({}, input.head.right ?? ''),
    ),
    box(
      { flexGrow: 1, flexDirection: 'column', justifyContent: 'center' },
      box(
        { alignItems: 'center', justifyContent: 'space-between', padding: '0 12px' },
        teamColumn(first, lost(0), theme, sizes),
        center(input, theme, sizes),
        teamColumn(second, lost(1), theme, sizes),
      ),
      ...(headline === undefined
        ? []
        : [
            box(
              { flexDirection: 'column', alignItems: 'center', marginTop: board ? 12 : 28 },
              text({ fontSize: board ? 30 : 40, fontWeight: 600 }, headline),
              ...details.map((line) =>
                text({ fontSize: 26, color: theme.muted, marginTop: 6 }, line),
              ),
            ),
          ]),
    ),
    ...(maps.length > 0 ? [mapRows(maps, theme, sizes)] : []),
    ...(board
      ? [
          box(
            { flexShrink: 0, padding: '14px 28px 18px' },
            sideTable(first, board.columns, board.sides[0], theme, sizes),
            box({ width: 48, flexShrink: 0 }),
            sideTable(second, board.columns, board.sides[1], theme, sizes),
          ),
        ]
      : []),
  );
  return box(
    {
      width: frame.width,
      height: frame.height,
      flexDirection: 'column',
      backgroundColor: theme.background,
      color: theme.text,
      fontFamily: FONT_FAMILY,
    },
    header(input, theme, sizes),
    box(
      {
        flexGrow: 1,
        flexDirection: 'column',
        padding: `${String(sizes.gap)}px ${String(sizes.gutter)}px 0`,
      },
      panel,
    ),
    box(
      {
        height: sizes.footer,
        flexShrink: 0,
        alignItems: 'center',
        padding: `0 ${String(sizes.gutter)}px`,
      },
      ligoMark(Math.round(sizes.footer * 0.45)),
      text({ fontSize: 30, fontWeight: 600, marginLeft: 12 }, input.brand),
    ),
  );
}
