import { findLeague, listLeagueMatches, type Db, type LeagueMatch } from '@ligo/db';
import { t, type Locale } from '../i18n/index.ts';
import { shownScore } from './series.ts';
import { currentSeasonOf } from './site.ts';
import { leagueStandings } from './standings.ts';

// The images page in `manual` mode (design doc section 11, "Social posting"; look phase,
// 2 December 2026): every social image of the competition's current season, with its default
// caption, for staff to download, copy or share from their own accounts. Nothing is stored:
// the list is read from the results, the times and the tables as they are now.

export type SocialImageKind = 'result' | 'time' | 'standings';

export interface SocialImage {
  kind: SocialImageKind;
  /** The match, or the division's place in the season's tables (from 0). */
  id: number;
  /** What the image is about, for the page. */
  label: string;
  caption: string;
}

export interface SocialImages {
  season: { name: string } | null;
  results: SocialImage[];
  times: SocialImage[];
  tables: SocialImage[];
}

const SHOWN = 12;

/** The season's images, latest results and soonest times first. */
export function socialImages(
  db: Pick<Db, 'select'>,
  competition: { id: number; name: string; slug: string; timeZone: string },
  locale: Locale,
  now: number,
): SocialImages {
  const season = currentSeasonOf(db, competition.id);
  const league = season ? findLeague(db, competition.id, season.id) : undefined;
  if (!season || !league) return { season: null, results: [], times: [], tables: [] };
  const hashtag = `#${competition.slug.toUpperCase()}`;
  const where = (found: LeagueMatch) =>
    found.division && found.week !== null
      ? t(locale, 'images.where.league', { division: found.division.name, week: found.week })
      : t(locale, 'images.where.cup', { season: season.name });
  const matches = listLeagueMatches(db, { seasonId: season.id });

  const results = matches
    .filter((found) => found.status === 'validated' || found.status === 'forfeit')
    .sort((x, y) => (y.week ?? 99) - (x.week ?? 99) || y.id - x.id)
    .slice(0, SHOWN)
    .map((found): SocialImage => {
      const score = shownScore(found);
      const label = `${found.a.name} – ${found.b.name}`;
      const line =
        score?.forfeitSide === 'both'
          ? t(locale, 'images.caption.forfeitBoth', { a: found.a.name, b: found.b.name })
          : score?.forfeitSide
            ? t(locale, 'images.caption.forfeit', {
                team: found[score.forfeitSide].name,
                other: found[score.forfeitSide === 'a' ? 'b' : 'a'].name,
              })
            : t(locale, 'images.caption.result', {
                a: found.a.name,
                b: found.b.name,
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
  const times = matches
    .filter(
      (found): found is LeagueMatch & { scheduledAt: number } =>
        found.status === 'scheduled' && found.scheduledAt !== null && found.scheduledAt >= now,
    )
    .sort((x, y) => x.scheduledAt - y.scheduledAt)
    .slice(0, SHOWN)
    .map((found): SocialImage => ({
      kind: 'time',
      id: found.id,
      label: `${found.a.name} – ${found.b.name}`,
      caption: `${t(locale, 'images.caption.time', {
        a: found.a.name,
        b: found.b.name,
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
  return { season: { name: season.name }, results, times, tables };
}
