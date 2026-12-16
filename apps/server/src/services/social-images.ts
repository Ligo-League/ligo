import { SOCIAL_NETWORKS, socialHandles } from '@ligo/core';
import { findLeague, listLeagueMatches, schema, type Db, type LeagueMatch } from '@ligo/db';
import { eq, inArray } from 'drizzle-orm';
import { t, type Locale } from '../i18n/index.ts';
import { cupImageLabel, cupImages, type CupImage, type CupImageKind } from './cup-images.ts';
import { cupPage } from './cup-page.ts';
import { seasonSlug } from './paths.ts';
import { shownScore } from './series.ts';
import { leftSideReader } from './left-teams.ts';
import { currentSeasonOf } from './site.ts';
import { leagueStandings } from './standings.ts';

// The images page in `manual` mode (design doc section 11, "Social posting"; look phase,
// 2 December 2026): every social image of the competition's current season, with its default
// caption, for staff to download, copy or share from their own accounts. Nothing is stored:
// the list is read from the results, the times and the tables as they are now.

export type SocialImageKind = 'result' | 'time' | 'standings' | CupImageKind;

export interface SocialImage {
  kind: SocialImageKind;
  /** The match, the division's place in the season's tables (from 0), or the cup's round. */
  id: number;
  /** What the image is about, for the page. */
  label: string;
  caption: string;
}

/** The network the captions are for, or none: no team is mentioned. */
export const CAPTION_NETWORKS = [...SOCIAL_NETWORKS, 'none'] as const;
export type CaptionNetwork = (typeof CAPTION_NETWORKS)[number];

export interface SocialImages {
  season: { name: string } | null;
  /** The images' teams without an account on the network, theirs or their club's, by name. */
  unknownTeams: { name: string; slug: string }[];
  results: SocialImage[];
  times: SocialImage[];
  tables: SocialImage[];
  /** The cup's bracket and rounds; none for a season without a cup. */
  cup: SocialImage[];
}

const SHOWN = 12;

/** Each team's account on the network, its own or else its club's; and the teams without one. */
function accountsOf(
  db: Pick<Db, 'select'>,
  matches: readonly LeagueMatch[],
  network: CaptionNetwork,
): { handles: Map<number, string>; unknownTeams: SocialImages['unknownTeams'] } {
  const handles = new Map<number, string>();
  const unknown = new Map<string, string>();
  const teamIds = [...new Set(matches.flatMap((found) => [found.a.teamId, found.b.teamId]))];
  if (network !== 'none' && teamIds.length > 0) {
    const { club, team } = schema;
    const rows = db
      .select({
        teamId: team.id,
        name: team.name,
        slug: team.slug,
        own: team.socialsJson,
        club: club.socialsJson,
      })
      .from(team)
      .innerJoin(club, eq(team.clubId, club.id))
      .where(inArray(team.id, teamIds))
      .all();
    for (const row of rows) {
      // The first account of each network counts: the team's own come first.
      const links = [...row.own, ...row.club].map((link) => link.url);
      const handle = socialHandles(links)[network];
      if (handle === null) unknown.set(row.slug, row.name);
      else handles.set(row.teamId, handle);
    }
  }
  return {
    handles,
    unknownTeams: [...unknown]
      .map(([slug, name]) => ({ name, slug }))
      .sort((x, y) => x.name.localeCompare(y.name)),
  };
}

/** The season's images, latest results and soonest times first. */
export function socialImages(
  db: Pick<Db, 'select'>,
  competition: { id: number; name: string; slug: string; orgSlug: string; timeZone: string },
  locale: Locale,
  now: number,
  network: CaptionNetwork = 'none',
): SocialImages {
  const season = currentSeasonOf(db, competition.id);
  const league = season ? findLeague(db, competition.id, season.id) : undefined;
  if (!season || !league) {
    return { season: null, unknownTeams: [], results: [], times: [], tables: [], cup: [] };
  }
  const hashtag = `#${competition.slug.toUpperCase()}`;
  const where = (found: LeagueMatch) =>
    found.division && found.week !== null
      ? t(locale, 'images.where.league', { division: found.division.name, week: found.week })
      : t(locale, 'images.where.cup', { season: season.name });
  const matches = listLeagueMatches(db, { seasonId: season.id });

  const played = matches
    .filter((found) => found.status === 'validated' || found.status === 'forfeit')
    .sort((x, y) => (y.week ?? 99) - (x.week ?? 99) || y.id - x.id)
    .slice(0, SHOWN);
  const leftSide = leftSideReader(db, matches);
  const planned = matches
    .filter(
      (found): found is LeagueMatch & { scheduledAt: number } =>
        found.status === 'scheduled' &&
        found.scheduledAt !== null &&
        found.scheduledAt >= now &&
        leftSide(found) === null,
    )
    .sort((x, y) => x.scheduledAt - y.scheduledAt)
    .slice(0, SHOWN);
  const { handles, unknownTeams } = accountsOf(db, [...played, ...planned], network);
  // The name stays, and the account follows it: on X, a post that opens on an account reads as
  // a reply to it.
  const named = (team: LeagueMatch['a']) => {
    const handle = handles.get(team.teamId);
    return handle === undefined ? team.name : `${team.name} (@${handle})`;
  };

  const results = played.map((found): SocialImage => {
    const score = shownScore(found);
    const label = `${found.a.name} – ${found.b.name}`;
    const line =
      score?.forfeitSide === 'both'
        ? t(locale, 'images.caption.forfeitBoth', { a: named(found.a), b: named(found.b) })
        : score?.forfeitSide
          ? t(locale, 'images.caption.forfeit', {
              team: named(found[score.forfeitSide]),
              other: named(found[score.forfeitSide === 'a' ? 'b' : 'a']),
            })
          : t(locale, 'images.caption.result', {
              a: named(found.a),
              b: named(found.b),
              score: `${String(score?.scoreA ?? 0)}–${String(score?.scoreB ?? 0)}`,
            });
    return {
      kind: 'result',
      id: found.id,
      label,
      caption: `${line} · ${where(found)} ${hashtag}`,
    };
  });

  const format = (at: number, options: Intl.DateTimeFormatOptions) =>
    new Intl.DateTimeFormat(locale === 'fr' ? 'fr-FR' : 'en-GB', {
      ...options,
      timeZone: competition.timeZone,
    }).format(at);
  const times = planned.map((found): SocialImage => ({
    kind: 'time',
    id: found.id,
    label: `${found.a.name} – ${found.b.name}`,
    caption: `${t(locale, 'images.caption.time', {
      a: named(found.a),
      b: named(found.b),
      date: format(found.scheduledAt, { weekday: 'long', day: 'numeric', month: 'long' }),
      time: format(found.scheduledAt, { hour: '2-digit', minute: '2-digit', hour12: false }),
    })} · ${where(found)} ${hashtag}`,
  }));

  const standings = leagueStandings(db, league);
  const tables = (standings.ok ? standings.tables : []).map((table, index): SocialImage => ({
    kind: 'standings',
    id: index,
    label: table.division,
    caption: `${t(locale, 'images.caption.standings', {
      division: table.division,
      competition: competition.name,
      season: season.name,
    })} ${hashtag}`,
  }));

  const bracket = cupPage(
    db,
    { org: competition.orgSlug, competition: competition.slug },
    seasonSlug(season),
  );
  const imageOfCup = (
    page: Extract<typeof bracket, { ok: true }>,
    image: CupImage,
  ): SocialImage => {
    const label = cupImageLabel(locale, page, image);
    return {
      kind: image.kind,
      id: image.round,
      label,
      caption: `${t(locale, 'images.where.cup', { season: season.name })} · ${label} ${hashtag}`,
    };
  };
  const cup = bracket.ok ? cupImages(bracket).map((image) => imageOfCup(bracket, image)) : [];
  return { season: { name: season.name }, unknownTeams, results, times, tables, cup };
}
