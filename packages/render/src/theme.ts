/** The website's one family; `png.ts` bundles its static instances. */
export const FONT_FAMILY = 'IBM Plex Sans';

/** Colours of an image, as #RRGGBB. A competition overrides some of them in `theme_json`. */
export interface ImageTheme {
  /** Around the panels, as the website's page. */
  background: string;
  /** Panels. */
  surface: string;
  /** A panel's head and every other row of a table. */
  surfaceAlt: string;
  /** Borders and separators. */
  line: string;
  text: string;
  muted: string;
  /** What lost: a loser's score, a dash. */
  faint: string;
  /** The league's colour: its badge, a thin rule, the points. */
  accent: string;
  /** Text on the accent colour. */
  onAccent: string;
  win: string;
  loss: string;
  /** Places that play a barrage, between promotion and relegation. */
  barrage: string;
}

/**
 * The website's light look (look phase, maintainer, 7 December 2026: images "similar to the
 * website"), from the tokens of `apps/server/src/web/static/site.css`; the accent is LFR's navy,
 * the website's default league colour.
 */
export const DEFAULT_THEME: ImageTheme = {
  background: '#E8EAEC',
  surface: '#FFFFFF',
  surfaceAlt: '#EFF0F1',
  line: '#DCDFE2',
  text: '#1D2023',
  muted: '#5C6268',
  faint: '#80868C',
  accent: '#14306B',
  onAccent: '#FFFFFF',
  win: '#17803D',
  loss: '#C22B2B',
  barrage: '#E08A2C',
};

/** Some colours of a theme; a stored theme lists only the ones a league changed. */
export type ThemeOverrides = { [Key in keyof ImageTheme]?: ImageTheme[Key] | undefined };

/** The default theme with the given colours replaced; undefined values are ignored. */
export function resolveTheme(overrides: ThemeOverrides = {}): ImageTheme {
  const theme = { ...DEFAULT_THEME };
  // Object.keys returns string[]; these are exactly the keys of DEFAULT_THEME.
  for (const key of Object.keys(DEFAULT_THEME) as (keyof ImageTheme)[]) {
    const value = overrides[key];
    if (value !== undefined) theme[key] = value;
  }
  return theme;
}
