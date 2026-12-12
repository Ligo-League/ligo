import type { Db, Theme } from '@ligo/db';
import {
  BRACKET_MAX_ROWS,
  renderBracketPng,
  renderRoundPng,
  type BracketImageTeam,
  type EmbeddedImage,
  type FrameName,
  type ImageLook,
} from '@ligo/render';
import type { AssetStore } from '../assets/store.ts';
import { t, type Locale } from '../i18n/index.ts';
import type { BracketMatchView, BracketRoundView, BracketSide, CupPage } from './cup-page.ts';
import { loadLogos } from './logos.ts';
import { zoneName } from './match-card.ts';
import { cupRoundLabel, cupRoundName } from './match-channels.ts';

// A cup's pictures (maintainer, 11 December 2026), from what its bracket page shows: the bracket
// from any round to the final, and each round's matches, all of them or those left to play.

type Page = Extract<CupPage, { ok: true }>;

/** `bracket`: from the round to the final; `round`: the round alone; `left`: its open matches. */
export const CUP_IMAGE_KINDS = ['bracket', 'left', 'round'] as const;
export type CupImageKind = (typeof CUP_IMAGE_KINDS)[number];

export interface CupImage {
  kind: CupImageKind;
  /** From 1, as the bracket's rounds. */
  round: number;
}

const isOpen = (match: BracketMatchView) =>
  match.result === null && !match.walkover && !(match.a.kind === 'none' && match.b.kind === 'none');

const ofRound = (page: Page, round: number) => page.matches.filter((one) => one.round === round);

/** The rows of a round's column: one for the final, twice as many for each round before it. */
const rowsOf = (round: BracketRoundView) => 2 ** round.fromEnd;

/** The pictures there are to draw now, the round under way first, then the next ones. */
export function cupImages(page: Page): CupImage[] {
  const under = page.rounds.find((round) => ofRound(page, round.number).some(isOpen))?.number ?? 1;
  const rounds = [
    ...page.rounds.filter((round) => round.number >= under),
    ...page.rounds.filter((round) => round.number < under).reverse(),
  ];
  const brackets = rounds.filter(
    // The final alone is its round's picture.
    (round) => rowsOf(round) <= BRACKET_MAX_ROWS && (round.fromEnd > 0 || page.rounds.length === 1),
  );
  return [
    ...brackets.map((round): CupImage => ({ kind: 'bracket', round: round.number })),
    ...rounds.flatMap((round): CupImage[] => {
      const matches = ofRound(page, round.number);
      // A round whose teams are all still to come says nothing.
      if (!matches.some((match) => match.a.kind === 'team' || match.b.kind === 'team')) return [];
      const left = matches.filter(isOpen).length;
      return [
        ...(left > 0 && left < matches.length
          ? [{ kind: 'left' as const, round: round.number }]
          : []),
        { kind: 'round', round: round.number },
      ];
    }),
  ];
}

const shapeOf = (page: Page) => ({
  rounds: page.rounds.length,
  firstRoundMatches: ofRound(page, 1).length,
});

function roundName(locale: Locale, page: Page, round: number): string {
  const name = cupRoundName(round, shapeOf(page));
  return name.key === 'ofN'
    ? t(locale, 'card.round.ofN', { teams: name.teams })
    : t(locale, `card.round.${name.key}`);
}

/** What a picture is, in a few words: for the images page, its caption, and the bracket itself. */
export function cupImageLabel(locale: Locale, page: Page, { kind, round }: CupImage): string {
  if (kind !== 'bracket') {
    return t(locale, kind === 'left' ? 'images.cup.left' : 'images.cup.round', {
      round: roundName(locale, page, round),
    });
  }
  if (round === 1) return t(locale, 'images.cup.bracket');
  return t(locale, 'images.cup.from', { round: roundName(locale, page, round) });
}

/** Draws one of `cupImages`' pictures in a frame, light or dark (M-65); null for any other. */
export async function drawCupImage(
  context: { db: Db; assets: AssetStore; locale: Locale },
  page: Page,
  league: { theme: Theme; logoKey: string | null },
  wanted: CupImage,
  frame: FrameName,
  look: ImageLook = 'light',
): Promise<Uint8Array | null> {
  const { assets, locale } = context;
  const { kind, round } = wanted;
  if (!cupImages(page).some((image) => image.kind === kind && image.round === round)) return null;
  const { timeZone } = page.competition;
  const format = (options: Intl.DateTimeFormatOptions) =>
    new Intl.DateTimeFormat(locale === 'fr' ? 'fr-FR' : 'en-GB', { ...options, timeZone });

  const teams = [
    ...page.matches
      .flatMap((match) => [match.a, match.b])
      .map((side) => (side.kind === 'team' ? side.team.logoKey : null)),
    page.champion?.logoKey ?? null,
    league.logoKey,
  ];
  const logos = await loadLogos(assets, teams, look === 'dark' ? context.db : null);
  const logoOf = (key: string | null): EmbeddedImage | null =>
    key === null ? null : (logos.get(key) ?? null);
  const teamOf = (team: Extract<BracketSide, { kind: 'team' }>['team']): BracketImageTeam => ({
    name: team.name,
    tag: team.tag,
    colors: team.color === null ? [] : [team.color],
    logo: logoOf(team.logoKey),
  });
  const sideOf = (side: BracketSide) => (side.kind === 'team' ? teamOf(side.team) : null);
  const imageMatch = (match: BracketMatchView) => ({
    teams: [sideOf(match.a), sideOf(match.b)] as const,
    winner: match.winner === null ? null : match.winner === 'a' ? (0 as const) : (1 as const),
  });

  const daysOf = (view: BracketRoundView) =>
    view.fixedAt === null
      ? // `end` is the midnight after the last day: a minute before it is that day.
        format({ day: 'numeric', month: 'short' }).formatRange(view.start, view.end - 60_000)
      : format({
          day: 'numeric',
          month: 'short',
          hour: '2-digit',
          minute: '2-digit',
          hour12: false,
        }).format(view.fixedAt);
  const formatOf = (view: BracketRoundView) => t(locale, 'card.bestOf', { n: view.bestOf });

  const framed = {
    league: { name: page.competition.name, logo: logoOf(league.logoKey) },
    title: t(locale, 'card.cup'),
    subtitle: t(locale, 'card.eyebrow', {
      competition: page.competition.name,
      season: page.season.name,
    }),
    brand: t(locale, 'card.brand'),
    theme: league.theme,
    look,
  };

  if (kind === 'bracket') {
    const scoreOf = (match: BracketMatchView, side: 'a' | 'b'): string => {
      const { result } = match;
      if (!result) return '';
      if (result.kind === 'score') return String(result[side]);
      return result.by === side || result.by === 'both' ? t(locale, 'web.cup.forfeitShort') : '';
    };
    return renderBracketPng(
      {
        ...framed,
        label: cupImageLabel(locale, page, wanted),
        columns: page.rounds
          .filter((view) => view.number >= round)
          .map((view) => ({
            name: cupRoundLabel(locale, view.number, shapeOf(page)),
            format: formatOf(view),
            days: daysOf(view),
            rows: rowsOf(view),
            matches: ofRound(page, view.number).map((match) => ({
              ...imageMatch(match),
              row: match.row,
              scores: [scoreOf(match, 'a'), scoreOf(match, 'b')] as const,
            })),
          })),
        champion: page.champion && {
          label: t(locale, 'images.cup.champion'),
          team: teamOf(page.champion),
        },
      },
      frame,
    );
  }

  const view = page.rounds.find((one) => one.number === round);
  if (!view) return null;
  const centerOf = (match: BracketMatchView): string => {
    if (match.result?.kind === 'score')
      return `${String(match.result.a)}–${String(match.result.b)}`;
    if (match.result) return t(locale, 'card.forfeit');
    if (match.walkover) return t(locale, 'web.cup.walkover');
    if (match.scheduledAt === null) return t(locale, 'card.vs');
    return t(locale, 'card.when', {
      date: format({ weekday: 'short', day: 'numeric', month: 'short' }).format(match.scheduledAt),
      time: format({ hour: '2-digit', minute: '2-digit', hour12: false }).format(match.scheduledAt),
      zone: zoneName(match.scheduledAt, timeZone),
    });
  };
  const matches = ofRound(page, round);
  return renderRoundPng(
    {
      ...framed,
      label: t(locale, kind === 'left' ? 'images.cup.label.left' : 'images.cup.label.round'),
      head: {
        left: roundName(locale, page, round),
        right: `${formatOf(view)} · ${daysOf(view)}`,
      },
      matches: (kind === 'left' ? matches.filter(isOpen) : matches).map((match) => ({
        ...imageMatch(match),
        center: centerOf(match),
      })),
      unknown: t(locale, 'images.cup.unknown'),
    },
    frame,
  );
}
