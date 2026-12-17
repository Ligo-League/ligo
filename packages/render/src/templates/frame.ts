import type { FrameSize } from '../frames.ts';
import { box, picture, text, type EmbeddedImage, type ImageNode, type Style } from '../node.ts';
import { alpha, CONDENSED, FONT_FAMILY, type ImageTheme, type ThemeOverrides } from '../theme.ts';

// What every social image shares, as the stream's scenes (maintainer, 17 December 2026): the
// league and what is shown at the top left, what the picture announces at the top right, the
// platform's mark at the bottom over the strip of three colours. `png.ts` puts the contour lines
// behind. Every text arrives translated: this package holds no user-facing text.

export interface FramedInput {
  /** The league, top left: its logo, or else its name on a badge in the accent colour. */
  league: { name: string; logo?: EmbeddedImage | null };
  /** Beside the league, large: the division, or the cup. */
  title: string;
  /** Over the title: the competition and season, e.g. "LFR · Saison 3". */
  subtitle: string;
  /** Top right: what the picture announces, e.g. "Résultat". */
  label: string;
  /** The platform's name, beside its mark at the bottom. */
  brand: string;
  theme?: ThemeOverrides;
}

export interface FrameSizes {
  gutter: number;
  /** Over the league's line. */
  top: number;
  leagueLogo: number;
  title: number;
  subtitle: number;
  label: number;
  gap: number;
  footer: number;
}

const STRIP = 8;

/** A landscape frame is short, so everything around its content tightens. */
export function frameSizes(frame: { height: number }): FrameSizes {
  const short = frame.height < 1000;
  return {
    gutter: short ? 48 : 52,
    top: short ? 36 : 46,
    leagueLogo: short ? 76 : 82,
    title: short ? 38 : 40,
    subtitle: short ? 19 : 20,
    label: short ? 18 : 18,
    gap: short ? 18 : 26,
    footer: short ? 72 : 86,
  };
}

/** The room between the league's line and the platform's mark, for `framed`'s content. */
export function frameBody(frame: FrameSize): FrameSize {
  const sizes = frameSizes(frame);
  return {
    width: frame.width - 2 * sizes.gutter,
    height: frame.height - sizes.top - sizes.leagueLogo - sizes.gap - sizes.footer,
  };
}

/** Condensed bold, as the stream's titles, names and scores. */
export const bold = (style: Style, content: string | number): ImageNode =>
  text({ fontFamily: CONDENSED, fontWeight: 700, lineHeight: 1.1, ...style }, content);

/** Small spaced capitals, as the stream's labels. */
export const caps = (fontSize: number, style: Style, content: string): ImageNode =>
  text(
    {
      fontFamily: CONDENSED,
      fontWeight: 600,
      fontSize,
      letterSpacing: fontSize * 0.18,
      whiteSpace: 'nowrap',
      ...style,
    },
    content.toUpperCase(),
  );

/**
 * The size at which a text holds on one line of `width`, at most `size`. A condensed letter is
 * about half as wide as it is high; `wide` adds the spacing of capitals.
 */
export const fitted = (content: string, width: number, size: number, wide = 0): number =>
  Math.floor(Math.min(size, width / (Math.max(1, content.length) * (0.5 + wide))));

/** The same for `caps`, whose letters are wider and spaced. */
export const fittedCaps = (content: string, width: number, size: number): number =>
  fitted(content, width, size, 0.26);

/** A panel over the contour lines, which show through a little. */
export const panelStyle = (theme: ImageTheme): Style => ({
  backgroundColor: alpha(theme.surface, 0.88),
  border: `1px solid ${theme.line}`,
  borderRadius: 4,
  overflow: 'hidden',
});

/** Every other row of a table. */
export const rowTint = (index: number, theme: ImageTheme): Style =>
  index % 2 === 1 ? { backgroundColor: alpha(theme.text, 0.04) } : {};

/**
 * A team's logo; without one, its tag on a plain square as on the stream, or where there is no
 * room to read it, its two colours.
 */
export function teamBadge(
  team: { tag?: string | undefined; colors: readonly string[]; logo?: EmbeddedImage | null },
  theme: ImageTheme,
  size: number,
): ImageNode {
  if (team.logo) return picture(team.logo, size);
  if (team.tag && size >= 44) {
    const side = size - 4;
    return box(
      {
        width: side,
        height: side,
        flexShrink: 0,
        alignItems: 'center',
        justifyContent: 'center',
        backgroundColor: theme.surface,
        border: `2px solid ${theme.lineStrong}`,
        borderRadius: 6,
      },
      bold(
        { fontSize: fitted(team.tag, side * 0.8, side * 0.4, 0.08), color: theme.muted },
        team.tag,
      ),
    );
  }
  const side = Math.round(size * 0.8);
  const [first = theme.faint, second = first] = team.colors;
  return box(
    {
      width: side,
      height: side,
      flexShrink: 0,
      borderRadius: side / 2,
      overflow: 'hidden',
      border: `${String(size < 60 ? 1 : 3)}px solid ${theme.lineStrong}`,
    },
    box({ flexGrow: 1, backgroundColor: first }),
    box({ flexGrow: 1, backgroundColor: second }),
  );
}

/** The league's logo, or its name on a badge in its colour, as on the website's bar. */
function leagueMark(input: FramedInput, theme: ImageTheme, sizes: FrameSizes): ImageNode {
  if (input.league.logo) return picture(input.league.logo, sizes.leagueLogo);
  return bold(
    {
      flexShrink: 0,
      backgroundColor: theme.accent,
      color: theme.onAccent,
      fontSize: Math.round(sizes.leagueLogo * 0.42),
      letterSpacing: 2,
      padding: '8px 16px',
      borderRadius: 4,
    },
    input.league.name,
  );
}

/** Ligo's mark, drawn to scale: a charcoal L on a white square, as the website's dark footer. */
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

function header(
  input: FramedInput,
  title: string,
  theme: ImageTheme,
  sizes: FrameSizes,
  width: number,
): ImageNode {
  const mark = input.league.logo ? sizes.leagueLogo : sizes.leagueLogo * 1.2;
  const label = input.label.length * sizes.label * 0.8 + 30;
  return box(
    { height: sizes.leagueLogo, flexShrink: 0, alignItems: 'center' },
    leagueMark(input, theme, sizes),
    box(
      { flexDirection: 'column', flexGrow: 1, flexShrink: 1, marginLeft: 20 },
      caps(sizes.subtitle, { color: theme.muted }, input.subtitle),
      bold(
        {
          fontSize: fitted(title, width - mark - label - 60, sizes.title),
          marginTop: 2,
          whiteSpace: 'nowrap',
        },
        title,
      ),
    ),
    caps(
      sizes.label,
      {
        flexShrink: 0,
        border: `1px solid ${theme.lineStrong}`,
        borderRadius: 4,
        backgroundColor: alpha(theme.background, 0.6),
        padding: '7px 13px',
      },
      input.label,
    ),
  );
}

/**
 * The whole picture around its content. `stage` follows the title ("Semaine 3"), `note` stands at
 * the bottom right (a date).
 */
export function framed(
  input: FramedInput,
  theme: ImageTheme,
  frame: FrameSize,
  content: ImageNode,
  { stage, note }: { stage?: string; note?: string | null } = {},
): ImageNode {
  const sizes = frameSizes(frame);
  const body = frameBody(frame);
  const title = stage ? `${input.title} · ${stage}` : input.title;
  return box(
    {
      position: 'relative',
      width: frame.width,
      height: frame.height,
      color: theme.text,
      fontFamily: FONT_FAMILY,
    },
    // Placed rather than padded: Satori lays a box with a width and a padding out too wide.
    box(
      {
        position: 'absolute',
        left: sizes.gutter,
        top: sizes.top,
        width: body.width,
        height: frame.height - sizes.top,
        flexDirection: 'column',
      },
      header(input, title, theme, sizes, body.width),
      box(
        {
          marginTop: sizes.gap,
          width: body.width,
          height: body.height,
          flexShrink: 0,
          flexDirection: 'column',
        },
        content,
      ),
      box(
        {
          height: sizes.footer - STRIP,
          flexShrink: 0,
          alignItems: 'center',
          justifyContent: 'space-between',
        },
        box(
          { alignItems: 'center' },
          ligoMark(34, theme),
          text({ fontSize: 26, fontWeight: 600, marginLeft: 10 }, input.brand),
        ),
        ...(note ? [text({ fontSize: 22, color: theme.muted }, note)] : []),
      ),
    ),
    box(
      { position: 'absolute', left: 0, bottom: 0, width: frame.width, height: STRIP },
      ...theme.strip.map((color) => box({ flexGrow: 1, backgroundColor: color })),
    ),
  );
}
