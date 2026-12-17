/** The stream's family (`png.ts` bundles its static instances): running text and figures. */
export const FONT_FAMILY = 'IBM Plex Sans';
/** Its condensed cut: titles, team names, scores and labels, as on the stream. */
export const CONDENSED = 'IBM Plex Sans Condensed';

/** The background a logo is adapted for (M-65): pages have both, pictures are always dark. */
export type ImageLook = 'light' | 'dark';

/** Colours of an image, as #RRGGBB. A competition overrides some of them in `theme_json`. */
export interface ImageTheme {
  /** Around the panels, behind the contour lines. */
  background: string;
  /** Panels. */
  surface: string;
  /** Borders and separators. */
  line: string;
  lineStrong: string;
  text: string;
  muted: string;
  /** What lost: a loser's score, a dash. */
  faint: string;
  /** The league's colour: its badge, when it has no logo. */
  accent: string;
  /** Text on the accent colour. */
  onAccent: string;
  /** The first and the second team, on the left and the right. Derived from the strip. */
  sides: readonly [string, string];
  /** The three colours along the bottom edge. */
  strip: readonly [string, string, string];
  win: string;
  loss: string;
  /** Places that play a barrage, between promotion and relegation. */
  barrage: string;
  /** Ligo's mark: its square and its L, as the website's footer draws it. Not a league's. */
  markBox: string;
  markInk: string;
}

/** What a league may set, under the names `theme_json` gives them; a missing one is the default. */
export interface ThemeOverrides {
  accent?: string | undefined;
  onAccent?: string | undefined;
  strip_left?: string | undefined;
  strip_middle?: string | undefined;
  strip_right?: string | undefined;
}

/**
 * The stream overlays' look (maintainer, 17 December 2026), from the tokens of
 * `apps/server/src/web/static/overlays.css`. It is the only look of the pictures.
 */
export const DEFAULT_THEME: ImageTheme = {
  background: '#0B0C0D',
  surface: '#1A1D20',
  line: '#33373B',
  lineStrong: '#464B50',
  text: '#E6E8EA',
  muted: '#A3A9AF',
  faint: '#858B91',
  accent: '#14306B',
  onAccent: '#FFFFFF',
  sides: ['#2F6FE0', '#D3263A'],
  strip: ['#14306B', '#E6E8EA', '#D3263A'],
  win: '#4CC27A',
  loss: '#F07171',
  barrage: '#E08A2C',
  markBox: '#FFFFFF',
  markInk: '#222527',
};

/** The default theme with the league's colours put in; undefined values are ignored. */
export function resolveTheme(overrides: ThemeOverrides = {}): ImageTheme {
  const [left, middle, right] = DEFAULT_THEME.strip;
  const strip = [
    overrides.strip_left ?? left,
    overrides.strip_middle ?? middle,
    overrides.strip_right ?? right,
  ] as const;
  return {
    ...DEFAULT_THEME,
    accent: overrides.accent ?? DEFAULT_THEME.accent,
    onAccent: overrides.onAccent ?? DEFAULT_THEME.onAccent,
    strip,
    sides: [
      // The default navy is too dark for a thin line: the stream draws it in a lighter blue.
      strip[0].toUpperCase() === left ? DEFAULT_THEME.sides[0] : strip[0],
      strip[2],
    ],
  };
}

/** A #RRGGBB colour, partly see-through, so that the contour lines show behind a panel. */
export function alpha(hex: string, opacity: number): string {
  const channels = [1, 3, 5].map((start) => parseInt(hex.slice(start, start + 2), 16));
  return `rgba(${channels.join(', ')}, ${String(opacity)})`;
}
