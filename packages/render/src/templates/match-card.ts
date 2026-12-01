import { box, picture, text, type EmbeddedImage, type ImageNode } from '../node.ts';
import { resolveTheme, type ImageTheme, type ThemeOverrides } from '../theme.ts';

// One match on a square picture for social networks (design doc section 11): its time once
// agreed, or its result. Every text arrives translated: this package holds no user-facing text.

export const MATCH_CARD_SIZE = 1080;
/** Part of the cache key: raise it whenever the picture changes for the same input. */
export const MATCH_CARD_TEMPLATE_VERSION = 3;

export interface MatchCardTeam {
  name: string;
  /** The team's colours as #RRGGBB; the first two are shown when it has no logo. */
  colors: readonly string[];
  logo?: EmbeddedImage | null;
}

export interface MatchCardInput {
  /** The competition and season, e.g. "LFR · Saison 3". */
  eyebrow: string;
  /** The division and week, e.g. "Ligue 1 · Semaine 3". */
  title: string;
  /** What the picture announces, e.g. "Match programmé" or "Résultat". */
  label: string;
  teams: readonly [MatchCardTeam, MatchCardTeam];
  /** Between the teams: "VS", a score such as "7 – 5", or "Forfait". */
  center: string;
  /** The team that won, by its place in `teams`; the other is dimmed. Null for no result. */
  winner: 0 | 1 | null;
  /** Under the teams: the first line large, such as the date, then smaller ones. */
  lines: readonly string[];
  /**
   * Under a result with stats (phase 5-12): each side's players, in `teams` order, with one
   * figure per column, already formatted ("–" for a hidden one). Absent or null: no table.
   */
  scoreboard?: MatchCardScoreboard | null;
  theme?: ThemeOverrides;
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

const LOGO_SIZE = 260;
/** With a scoreboard below, the teams take less room. */
const SMALL_LOGO_SIZE = 150;
const PADDING = 72;
const NAME_WIDTH = 230;
const FIGURE_WIDTH = 60;

function badge(team: MatchCardTeam, theme: ImageTheme, size: number): ImageNode {
  if (team.logo) return picture(team.logo, size);
  const radius = Math.round((size * 100) / LOGO_SIZE);
  const [first = theme.muted, second = first] = team.colors;
  // The team's two colours, outlined so that a dark colour does not vanish.
  return box(
    {
      width: 2 * radius,
      height: 2 * radius,
      borderRadius: radius,
      overflow: 'hidden',
      border: `4px solid ${theme.muted}`,
    },
    box({ flexGrow: 1, backgroundColor: first }),
    box({ flexGrow: 1, backgroundColor: second }),
  );
}

function teamColumn(
  team: MatchCardTeam,
  dimmed: boolean,
  theme: ImageTheme,
  size: number,
): ImageNode {
  return box(
    { width: 360, flexDirection: 'column', alignItems: 'center' },
    box(
      { width: size, height: size, alignItems: 'center', justifyContent: 'center' },
      badge(team, theme, size),
    ),
    // Only the loser's name is dimmed: a dimmed logo vanishes when it is dark on a dark card.
    text(
      {
        marginTop: size === LOGO_SIZE ? 28 : 16,
        fontSize: size === LOGO_SIZE ? 40 : 34,
        fontWeight: 700,
        textAlign: 'center',
        lineHeight: 1.15,
        opacity: dimmed ? 0.45 : 1,
      },
      team.name,
    ),
  );
}

/** One side's table: the team, a header row, then a row per player. */
function sideTable(
  team: MatchCardTeam,
  columns: readonly string[],
  rows: readonly MatchCardRow[],
  theme: ImageTheme,
): ImageNode {
  const cell = (content: string, width: number, style: Record<string, string | number> = {}) =>
    text({ width, fontSize: 26, ...style }, content);
  return box(
    { width: 450, flexDirection: 'column' },
    text({ fontSize: 28, fontWeight: 700, marginBottom: 8, color: theme.accent }, team.name),
    box(
      { color: theme.muted },
      box({ width: NAME_WIDTH }),
      ...columns.map((column) =>
        cell(column, FIGURE_WIDTH, { justifyContent: 'flex-end', fontWeight: 700 }),
      ),
    ),
    ...rows.map((row) =>
      box(
        { marginTop: 6 },
        cell(row.name, NAME_WIDTH, { overflow: 'hidden', whiteSpace: 'nowrap' }),
        ...row.values.map((value) => cell(value, FIGURE_WIDTH, { justifyContent: 'flex-end' })),
      ),
    ),
  );
}

/**
 * The card at a frame's size (design doc section 11, "Frames"): square by default. The teams
 * row takes the room left, so a taller frame gives them more air; a short one (landscape)
 * tightens the margins and the title.
 */
export function matchCardImage(
  input: MatchCardInput,
  frame: { width: number; height: number } = { width: MATCH_CARD_SIZE, height: MATCH_CARD_SIZE },
): ImageNode {
  const theme = resolveTheme(input.theme);
  const short = frame.height < 1000;
  const padding = short ? 44 : PADDING;
  const board = input.scoreboard ?? null;
  const size = board ? SMALL_LOGO_SIZE : LOGO_SIZE;
  const [first, second] = input.teams;
  const dimmed = (index: 0 | 1) => input.winner !== null && input.winner !== index;
  const [headline, ...details] = input.lines;
  return box(
    {
      width: frame.width,
      height: frame.height,
      flexDirection: 'column',
      backgroundColor: theme.background,
      color: theme.text,
      fontFamily: 'Inter',
    },
    box({ height: 12, backgroundColor: theme.accent }),
    box(
      { flexGrow: 1, flexDirection: 'column', padding },
      box(
        { flexDirection: 'column' },
        text({ fontSize: 28, color: theme.muted }, input.eyebrow),
        text({ fontSize: short ? 44 : 56, fontWeight: 700, marginTop: 8 }, input.title),
        box(
          { marginTop: 20 },
          text(
            {
              fontSize: 26,
              fontWeight: 700,
              color: theme.background,
              backgroundColor: theme.accent,
              padding: '8px 20px',
              borderRadius: 8,
              letterSpacing: 2,
            },
            input.label.toUpperCase(),
          ),
        ),
      ),
      box(
        { flexGrow: 1, alignItems: 'center', justifyContent: 'space-between' },
        teamColumn(first, dimmed(0), theme, size),
        text(
          {
            fontSize: input.center.length > 5 ? 48 : 88,
            fontWeight: 700,
            color: input.winner === null ? theme.muted : theme.text,
          },
          input.center,
        ),
        teamColumn(second, dimmed(1), theme, size),
      ),
      box(
        {
          flexDirection: 'column',
          alignItems: 'center',
          padding: board ? '16px 0' : '28px 0',
          borderRadius: 16,
          backgroundColor: theme.surface,
        },
        ...(headline === undefined
          ? []
          : [text({ fontSize: board ? 40 : 52, fontWeight: 700 }, headline)]),
        ...details.map((line) =>
          text({ fontSize: board ? 28 : 34, color: theme.muted, marginTop: 8 }, line),
        ),
      ),
      ...(board
        ? [
            box(
              { marginTop: 28, justifyContent: 'space-between' },
              sideTable(first, board.columns, board.sides[0], theme),
              sideTable(second, board.columns, board.sides[1], theme),
            ),
          ]
        : []),
    ),
  );
}
