import { box, picture, text, type EmbeddedImage, type ImageNode, type Style } from '../node.ts';
import { FONT_FAMILY, type ImageLook, type ImageTheme, type ThemeOverrides } from '../theme.ts';

// What every social image shares (look phase, maintainer, 7 December 2026): the league's bar at
// the top, the platform's mark at the bottom, and how a team's badge is drawn. Every text arrives
// translated: this package holds no user-facing text.

export interface FramedInput {
  /** The league, top left: its logo, or else its name on a badge in the accent colour. */
  league: { name: string; logo?: EmbeddedImage | null };
  /** Beside the league, large: the division, or the cup. */
  title: string;
  /** Under the title: the competition and season, e.g. "LFR · Saison 3". */
  subtitle: string;
  /** Top right: what the picture announces, e.g. "Résultat". */
  label: string;
  /** The platform's name, beside its mark at the bottom. */
  brand: string;
  theme?: ThemeOverrides;
  /** Light unless asked (M-65). */
  look?: ImageLook;
}

export interface FrameSizes {
  gutter: number;
  header: number;
  leagueLogo: number;
  title: number;
  subtitle: number;
  gap: number;
  footer: number;
}

/** A landscape frame is short, so everything around its panel tightens. */
export function frameSizes(frame: { height: number }): FrameSizes {
  const short = frame.height < 1000;
  return {
    gutter: short ? 48 : 56,
    header: short ? 116 : 150,
    leagueLogo: short ? 68 : 84,
    title: short ? 32 : 36,
    subtitle: short ? 22 : 26,
    gap: short ? 22 : 36,
    footer: short ? 72 : 88,
  };
}

/** The room between the league's bar and the platform's mark, for `framed`'s content. */
export function frameBody(frame: { width: number; height: number }): {
  width: number;
  height: number;
} {
  const sizes = frameSizes(frame);
  return {
    width: frame.width - 2 * sizes.gutter,
    height: frame.height - sizes.header - sizes.gap - sizes.footer,
  };
}

export const caps = (style: Style, content: string): ImageNode =>
  text({ fontWeight: 600, letterSpacing: 2.5, ...style }, content.toUpperCase());

/** A team's logo, or its two colours, outlined so that a light one does not vanish on white. */
export function teamBadge(
  team: { colors: readonly string[]; logo?: EmbeddedImage | null },
  theme: ImageTheme,
  size: number,
): ImageNode {
  if (team.logo) return picture(team.logo, size);
  const side = Math.round(size * 0.8);
  const [first = theme.faint, second = first] = team.colors;
  return box(
    {
      width: side,
      height: side,
      flexShrink: 0,
      borderRadius: side / 2,
      overflow: 'hidden',
      border: `${String(size < 60 ? 1 : 3)}px solid ${theme.line}`,
    },
    box({ flexGrow: 1, backgroundColor: first }),
    box({ flexGrow: 1, backgroundColor: second }),
  );
}

/** The league's logo, or its name on a badge in its colour, as on the website's bar. */
function leagueMark(input: FramedInput, theme: ImageTheme, sizes: FrameSizes): ImageNode {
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

/**
 * Ligo's mark, drawn to scale: the white L on a charcoal square of `static/brand/ligo.png`, and in
 * the dark look a charcoal L on a white square, as the website's footer.
 */
function ligoMark(size: number, theme: ImageTheme): ImageNode {
  const at = (share: number) => Math.round(size * share);
  const stroke = { position: 'absolute', backgroundColor: theme.markInk } as const;
  return box(
    {
      position: 'relative',
      width: size,
      height: size,
      borderRadius: at(0.14),
      backgroundColor: theme.markBox,
    },
    box({ ...stroke, left: at(0.23), top: at(0.166), width: at(0.123), height: at(0.664) }),
    box({ ...stroke, left: at(0.23), top: at(0.707), width: at(0.542), height: at(0.123) }),
  );
}

function header(input: FramedInput, theme: ImageTheme, sizes: FrameSizes): ImageNode {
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
        color: theme.accentInk,
        border: `2px solid ${theme.accentInk}`,
        padding: '6px 14px',
      },
      input.label,
    ),
  );
}

/** The whole picture around its content. */
export function framed(
  input: FramedInput,
  theme: ImageTheme,
  frame: { width: number; height: number },
  content: ImageNode,
): ImageNode {
  const sizes = frameSizes(frame);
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
      content,
    ),
    box(
      {
        height: sizes.footer,
        flexShrink: 0,
        alignItems: 'center',
        padding: `0 ${String(sizes.gutter)}px`,
      },
      ligoMark(Math.round(sizes.footer * 0.45), theme),
      text({ fontSize: 30, fontWeight: 600, marginLeft: 12 }, input.brand),
    ),
  );
}
