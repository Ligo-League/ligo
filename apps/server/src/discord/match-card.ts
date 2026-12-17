import { renderMatchCardPng, type FrameName, type MatchCardInput } from '@ligo/render';
import { t, type Locale } from '../i18n/index.ts';
import { loadLogos } from '../services/logos.ts';
import { loadMapPhotos } from '../services/map-photos.ts';
import { matchCardFacts, zoneName, type MatchCardFacts } from '../services/match-card.ts';
import type { CommandContext, CommandFile, OutgoingMessage } from './commands/types.ts';
import { cupRoundName, matchChannelOf } from '../services/match-channels.ts';
import { forgetCardPosts, recordCardPost } from '../services/card-posts.ts';

// The social image of one match (design doc section 11), attached to the announcement the bot
// already posts, so that staff can save it and share it.

export type MatchCardKind = 'time' | 'result';

/** What drawing a card needs; `evidence` holds the maps' uploaded pictures, else those shipped. */
export type CardContext = Pick<CommandContext, 'db' | 'assets' | 'locale'> &
  Partial<Pick<CommandContext, 'evidence'>>;

/** The round's name in a cup, or the week in a league, then the format of a series. */
function headOf(locale: Locale, facts: MatchCardFacts): string {
  const { match, cupRound } = facts;
  let where: string;
  if (cupRound) {
    const name = cupRoundName(cupRound.round, cupRound);
    where =
      name.key === 'ofN'
        ? t(locale, 'card.round.ofN', { teams: name.teams })
        : t(locale, `card.round.${name.key}`);
  } else {
    where = t(locale, 'card.week', { week: match.week ?? '?' });
  }
  return match.bestOf > 1 ? `${where} · ${t(locale, 'card.bestOf', { n: match.bestOf })}` : where;
}

/**
 * The picture's texts and teams, in the league's language and time zone; the logos are added
 * by the caller, which loads them.
 */
export function matchCardInput(
  locale: Locale,
  facts: MatchCardFacts,
  kind: MatchCardKind,
): MatchCardInput {
  const { match } = facts;
  const format = (at: number, options: Intl.DateTimeFormatOptions) =>
    new Intl.DateTimeFormat(locale === 'fr' ? 'fr-FR' : 'en-GB', {
      ...options,
      timeZone: facts.timeZone,
    }).format(at);
  const when = (at: number, date: Intl.DateTimeFormatOptions) =>
    t(locale, 'card.when', {
      date: format(at, date),
      time: format(at, { hour: '2-digit', minute: '2-digit', hour12: false }),
      zone: zoneName(at, facts.timeZone),
    });
  const { seed_line: seedLine, accent, strip_left, strip_middle, strip_right } = facts.theme;
  const team = (side: 'a' | 'b') => ({
    name: facts.teams[side].name,
    tag: match[side].tag,
    colors: facts.teams[side].colors,
    note: seedLine && facts.seeds ? t(locale, 'card.seed', { seed: facts.seeds[side] }) : null,
  });
  const base = {
    league: { name: facts.competition },
    title: facts.cupRound ? t(locale, 'card.cup') : (match.division?.name ?? facts.competition),
    subtitle: t(locale, 'card.eyebrow', { competition: facts.competition, season: facts.season }),
    teams: [team('a'), team('b')] as const,
    brand: t(locale, 'card.brand'),
    theme: { accent, strip_left, strip_middle, strip_right },
  };
  if (kind === 'time') {
    const at = match.scheduledAt ?? 0;
    return {
      ...base,
      label: t(locale, 'card.label.time'),
      head: { left: headOf(locale, facts) },
      center: {
        versus: t(locale, 'card.vs'),
        time: format(at, { hour: '2-digit', minute: '2-digit', hour12: false }),
        date: format(at, { weekday: 'long', day: 'numeric', month: 'long' }),
        zone: zoneName(at, facts.timeZone),
      },
      winner: null,
      lines: [],
    };
  }
  const result = {
    ...base,
    label: t(locale, 'card.label.result'),
    head: {
      left: headOf(locale, facts),
      right:
        match.scheduledAt === null
          ? null
          : when(match.scheduledAt, { weekday: 'short', day: 'numeric', month: 'short' }),
    },
  };
  const forfeitSide = match.status === 'forfeit' ? (match.game?.forfeitSide ?? null) : null;
  if (forfeitSide === 'both') {
    return {
      ...result,
      center: t(locale, 'card.forfeit'),
      winner: null,
      lines: [t(locale, 'card.forfeitBoth')],
    };
  }
  if (forfeitSide) {
    return {
      ...result,
      center: t(locale, 'card.forfeit'),
      winner: forfeitSide === 'a' ? 1 : 0,
      lines: [t(locale, 'card.forfeitBy', { team: match[forfeitSide].name })],
    };
  }
  // A series shows the maps each side won; a best of 1, its one map's rounds.
  const scoreA = match.series?.a ?? match.game?.scoreA ?? 0;
  const scoreB = match.series?.b ?? match.game?.scoreB ?? 0;
  const board = facts.scoreboard;
  const rows = (players: NonNullable<typeof board>['a']) =>
    players.map((player) => ({
      name: player.name,
      values: [player.kills, player.deaths, player.assists].map(String),
    }));
  const oneMap = match.bestOf === 1;
  return {
    ...result,
    center: { a: String(scoreA), b: String(scoreB) },
    winner: scoreA === scoreB ? null : scoreA > scoreB ? 0 : 1,
    // The map's banner says it went to overtime; a line does when nobody named the map.
    lines: oneMap && !facts.map && facts.overtime ? [t(locale, 'card.overtime')] : [],
    banner:
      oneMap && facts.map
        ? {
            label: t(locale, 'card.mapPlayed'),
            name: facts.map,
            note: facts.overtime ? t(locale, 'card.mapOvertime') : null,
          }
        : null,
    maps: facts.maps.map((map, index) => ({
      label: map.name === null ? '' : t(locale, 'card.map', { n: index + 1 }),
      name: map.name ?? t(locale, 'card.map', { n: index + 1 }),
      a: map.scoreA,
      b: map.scoreB,
      note: map.overtime ? t(locale, 'card.mapOvertime') : null,
    })),
    scoreboard: board && {
      columns: [t(locale, 'card.kills'), t(locale, 'card.deaths'), t(locale, 'card.assists')],
      sides: [rows(board.a), rows(board.b)],
    },
  };
}

/** What a result picture's scoreboard shows, to tell when stats changed since it was drawn. */
export const cardDrawn = (facts: Pick<MatchCardFacts, 'scoreboard'>): string =>
  JSON.stringify(facts.scoreboard);

/** The picture as a file to attach, or null when it cannot be made: the text goes out anyway. */
export async function matchCardFile(
  context: CardContext,
  matchId: number,
  kind: MatchCardKind,
): Promise<CommandFile | null> {
  return (await drawCard(context, matchId, kind))?.file ?? null;
}

/**
 * The picture and the scoreboard it shows, or null when it cannot be made. `stats: false` leaves
 * the players' figures out, for a result to post before every stat is in.
 */
export async function drawCard(
  context: CardContext,
  matchId: number,
  kind: MatchCardKind,
  { frame = 'square', stats = true }: { frame?: FrameName; stats?: boolean } = {},
): Promise<{ file: CommandFile; drawn: string } | null> {
  try {
    const found = matchCardFacts(context.db, matchId);
    if (!found) return null;
    const facts = stats ? found : { ...found, scoreboard: null };
    const { a, b } = facts.teams;
    const logos = await loadLogos(
      context.assets,
      [a.logoKey, b.logoKey, facts.leagueLogoKey],
      'dark',
      context.db,
    );
    const logoOf = (key: string | null) => (key === null ? null : (logos.get(key) ?? null));
    const input = matchCardInput(context.locale, facts, kind);
    const [first, second] = input.teams;
    const { banner } = input;
    const maps = input.maps ?? [];
    const named = [...maps.map((map) => map.name), ...(banner ? [banner.name] : [])];
    const photos = await loadMapPhotos(context.db, context.evidence, facts.title, named);
    const data = await renderMatchCardPng(
      {
        ...input,
        banner: banner && { ...banner, picture: photos.get(banner.name) ?? null },
        maps: maps.map((map) => ({ ...map, picture: photos.get(map.name) ?? null })),
        league: { ...input.league, logo: logoOf(facts.leagueLogoKey) },
        teams: [
          { ...first, logo: logoOf(a.logoKey) },
          { ...second, logo: logoOf(b.logoKey) },
        ],
      },
      frame,
    );
    return {
      file: { name: `match-${String(matchId)}-${kind}.png`, data },
      drawn: cardDrawn(facts),
    };
  } catch {
    // An image is a bonus on an announcement whose step is already stored.
    return null;
  }
}

/**
 * Posts an announcement in one of the league's channels with the match's picture attached. A
 * result's posts are kept, so the clock redraws the picture when stats arrive later.
 */
export async function announceWithCard(
  context: CardContext & {
    gateway: CommandContext['gateway'];
    /** For the post's record only; the system clock when the caller has none. */
    now?: () => number;
  },
  channelId: string | null,
  message: OutgoingMessage,
  matchId: number,
  kind: MatchCardKind,
): Promise<boolean> {
  // A result is also posted in the match's own channel, for the two teams (design doc section 6).
  const own = kind === 'result' ? matchChannelOf(context.db, matchId) : null;
  const targets = [channelId, own].filter(
    (id, index, all): id is string => id !== null && all.indexOf(id) === index,
  );
  if (targets.length === 0) return false;
  const card = await drawCard(context, matchId, kind);
  const outgoing = card ? { ...message, files: [card.file] } : message;
  if (kind === 'result') forgetCardPosts(context.db, matchId);
  const sent = await Promise.all(
    targets.map(async (id) => {
      try {
        const posted = await context.gateway.postMessage(id, outgoing);
        if (kind === 'result' && card) {
          recordCardPost(
            context.db,
            {
              matchId,
              channelId: id,
              messageId: posted.messageId,
              content: message.content,
              drawn: card.drawn,
            },
            (context.now ?? Date.now)(),
          );
        }
        return true;
      } catch {
        // A notice that cannot be delivered must not undo the step it reports.
        return false;
      }
    }),
  );
  // The answer is about the league's channel, as before.
  return channelId !== null && sent[0] === true;
}
