/** The website's one family; `png.ts` bundles its static instances. */
export const FONT_FAMILY = 'IBM Plex Sans';

/** An image's look, as the website's (M-65): staff choose which one they post. */
export type ImageLook = 'light' | 'dark';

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
  /** The league's colour: its badge, a thin rule. */
  accent: string;
  /** Text on the accent colour. */
  onAccent: string;
  /**
   * The league's colour as text or a line on a panel (the points, a label): the accent in the
   * light look, lightened in the dark one, where a dark league colour would vanish. Derived.
   */
  accentInk: string;
  win: string;
  loss: string;
  /** Places that play a barrage, between promotion and relegation. */
  barrage: string;
  /** Ligo's mark: its square and its L, as the website's footer draws it. Not a league's. */
  markBox: string;
  markInk: string;
}

/** The colours a league may set; the others are Ligo's or derived. */
export type LeagueColours = Omit<ImageTheme, 'accentInk' | 'markBox' | 'markInk'>;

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
  accentInk: '#14306B',
  win: '#17803D',
  loss: '#C22B2B',
  barrage: '#E08A2C',
  markBox: '#222527',
  markInk: '#FFFFFF',
};

/** The website's dark look (M-65), from the dark values of the same tokens. */
export const DARK_THEME: ImageTheme = {
  background: '#121416',
  surface: '#1A1D20',
  surfaceAlt: '#25292C',
  line: '#33373B',
  text: '#E6E8EA',
  muted: '#A3A9AF',
  faint: '#858B91',
  accent: '#14306B',
  onAccent: '#FFFFFF',
  accentInk: '#95A2BC',
  win: '#4CC27A',
  loss: '#F07171',
  barrage: '#E08A2C',
  markBox: '#FFFFFF',
  markInk: '#222527',
};

/** Some colours of a theme; a stored theme lists only the ones a league changed. */
export type ThemeOverrides = { [Key in keyof LeagueColours]?: LeagueColours[Key] | undefined };

/**
 * A league's colours that apply in the dark look: its own colour and the text on it. The others
 * (a light background, dark text) are chosen for the light look and would undo the dark one.
 */
const DARK_LOOK_KEYS: readonly (keyof LeagueColours)[] = ['accent', 'onAccent'];

/** A colour mixed with white: `share` of white, in sRGB. */
function towardWhite(hex: string, share: number): string {
  const channels = [1, 3, 5].map((start) => parseInt(hex.slice(start, start + 2), 16));
  const mixed = channels.map((channel) => Math.round(channel + (255 - channel) * share));
  return `#${mixed.map((channel) => channel.toString(16).padStart(2, '0').toUpperCase()).join('')}`;
}

/** The look's theme with the league's colours put in; undefined values are ignored. */
export function resolveTheme(
  overrides: ThemeOverrides = {},
  look: ImageLook = 'light',
): ImageTheme {
  const theme = { ...(look === 'dark' ? DARK_THEME : DEFAULT_THEME) };
  // Object.keys returns string[]; these are exactly the keys a league may set.
  for (const key of Object.keys(DEFAULT_THEME) as (keyof ImageTheme)[]) {
    if (key === 'accentInk' || key === 'markBox' || key === 'markInk') continue;
    if (look === 'dark' && !DARK_LOOK_KEYS.includes(key)) continue;
    const value = overrides[key];
    if (value !== undefined) theme[key] = value;
  }
  // The website lightens its league colour the same way (`--league-ink`).
  theme.accentInk = look === 'dark' ? towardWhite(theme.accent, 0.55) : theme.accent;
  return theme;
}
