import type { Derived, Metric, TitleStats } from '../stats.ts';

// Valorant's stats (design doc section 9; maintainer, 12 December 2026): the grid asks for what
// the scoreboard shows of each player on a map, kills, deaths and assists, as R6's did before its
// replays; the rounds played come from the map's score. The limits are loose on purpose: a revive
// (Sage, Clove) gives a round a second death, and its kills more than five.

const perRound = (count: number) => (ctx: { rounds: number }) => ctx.rounds * count;

const metrics: Metric[] = [
  {
    key: 'rounds_played',
    label: { fr: 'Manches jouées', en: 'Rounds played' },
    manual: false,
    fromGame: (ctx) => ctx.rounds,
  },
  { key: 'kills', label: { fr: 'Kills', en: 'Kills' }, manual: true, max: perRound(7) },
  { key: 'deaths', label: { fr: 'Morts', en: 'Deaths' }, manual: true, max: perRound(2) },
  { key: 'assists', label: { fr: 'Assists', en: 'Assists' }, manual: true, max: perRound(7) },
];

/** A ratio, or null when its denominator is zero. */
const ratio = (top: number | undefined, bottom: number | undefined) =>
  top === undefined || bottom === undefined || bottom === 0 ? null : top / bottom;

const derived: Derived[] = [
  {
    key: 'kd',
    label: { fr: 'K/D', en: 'K/D' },
    needs: ['kills', 'deaths'],
    // Kills alone when the player never died.
    compute: (t) => (t.deaths === 0 ? (t.kills ?? null) : ratio(t.kills, t.deaths)),
    format: 'ratio',
  },
  {
    key: 'kda',
    label: { fr: 'KDA', en: 'KDA' },
    needs: ['kills', 'deaths', 'assists'],
    compute: (t) => {
      const sum = (t.kills ?? 0) + (t.assists ?? 0);
      return t.deaths === 0 ? sum : ratio(sum, t.deaths);
    },
    format: 'ratio',
  },
  {
    key: 'kpr',
    label: { fr: 'Kills par manche', en: 'KPR' },
    needs: ['kills', 'rounds_played'],
    compute: (t) => ratio(t.kills, t.rounds_played),
    format: 'ratio',
  },
  {
    key: 'plus_minus',
    label: { fr: '+/-', en: '+/-' },
    needs: ['kills', 'deaths'],
    compute: (t) => (t.kills === undefined || t.deaths === undefined ? null : t.kills - t.deaths),
    format: 'signed',
  },
];

export const VALORANT_STATS: TitleStats = {
  metrics,
  derived,
  crossCheck: { kills: 'kills', deaths: 'deaths' },
};
