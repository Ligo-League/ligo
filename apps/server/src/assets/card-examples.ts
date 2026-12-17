import { existsSync } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import type { LeagueMatch } from '@ligo/db';
import { openTestDatabase } from '@ligo/db/testing';
import {
  FRAME_NAMES,
  logoOn,
  renderMatchCardPng,
  type EmbeddedImage,
  type ThemeOverrides,
} from '@ligo/render';
import { matchCardInput } from '../discord/match-card.ts';
import type { Locale } from '../i18n/index.ts';
import { loadMapPhotos } from '../services/map-photos.ts';
import type { CardPlayer, MatchCardFacts } from '../services/match-card.ts';
import { LOGO_SIZE } from './store.ts';

// `pnpm render:examples`: every kind of match picture the bot posts, drawn by the same code from
// made-up matches, into `design-proposals/screenshots/match-cards/` (which git ignores), to look
// at the design. Team logos come from `data/assets/render/logos` when `pnpm assets:logos` made
// them; otherwise the teams show their colours, as a team without a logo does. The cup examples
// show LFR's logo from `data/assets/render/league` (`pnpm assets:logos data/assets/league
// data/assets/render/league`), or its name on a badge without it.

const [
  target = 'design-proposals/screenshots/match-cards',
  logos = 'data/assets/render/logos',
  leagueLogos = 'data/assets/render/league',
] = process.argv.slice(2);

async function logo(name: string, folder = logos): Promise<EmbeddedImage | null> {
  const path = join(resolve(folder), `${name}.png`);
  return existsSync(path)
    ? { type: 'image/png', data: logoOn('dark', new Uint8Array(await readFile(path)), LOGO_SIZE) }
    : null;
}

interface Side {
  name: string;
  tag: string;
  colors: string[];
  logo: string | null;
}
const NOVA: Side = { name: 'Nova', tag: 'NOV', colors: ['#5B2A86', '#F2C14E'], logo: 'nova' };
const GREED: Side = { name: 'Greed', tag: 'GRD', colors: ['#0B3D2E', '#E0E0E0'], logo: 'greed' };
const LOTUS: Side = {
  name: 'Lotus Order Esport',
  tag: 'LTS',
  colors: ['#D94F70', '#1B1B3A'],
  logo: 'lotus_order',
};
const WMATES: Side = { name: 'W Mates', tag: 'WMT', colors: ['#1F6FEB', '#FFFFFF'], logo: null };

const player = (name: string, kills: number, deaths: number, assists: number): CardPlayer => ({
  name,
  kills,
  deaths,
  assists,
});

interface Example {
  file: string;
  kind: 'time' | 'result';
  a: Side;
  b: Side;
  locale?: Locale;
  status?: LeagueMatch['status'];
  score?: [number, number];
  forfeitSide?: 'a' | 'b' | 'both';
  scheduledAt?: number;
  map?: string | null;
  scoreboard?: MatchCardFacts['scoreboard'];
  theme?: ThemeOverrides;
  division?: string;
  week?: number;
  /** A cup series: its maps in order, as [name, rounds of a, rounds of b]. */
  series?: [string, number, number][];
}

const BOARD_NOVA_GREED: MatchCardFacts['scoreboard'] = {
  a: [
    player('Kaelis', 14, 7, 3),
    player('Vexa', 11, 8, 5),
    player('Morrow', 9, 9, 2),
    player('Tilde', 7, 10, 6),
    player('Brisk', 5, 9, 1),
  ],
  b: [
    player('Oryn', 12, 9, 2),
    player('Saphe', 10, 10, 3),
    player('Juno.R6', 8, 10, 4),
    player('Pax', 6, 10, 2),
    player('Calder', 4, 11, 1),
  ],
};

const SERIES_GREED_DEVIL: Example['series'] = [
  ['Clubhouse', 7, 5],
  ['Bank', 4, 7],
  ['Chalet', 8, 6],
];

const EXAMPLES: Example[] = [
  {
    file: '01-programme',
    kind: 'time',
    a: NOVA,
    b: GREED,
    scheduledAt: Date.parse('2026-12-03T20:00:00Z'),
  },
  {
    file: '02-programme-sans-logo',
    kind: 'time',
    a: WMATES,
    b: LOTUS,
    scheduledAt: Date.parse('2027-04-08T19:00:00Z'),
    division: 'Ligue 2',
    week: 7,
  },
  { file: '03-resultat', kind: 'result', a: NOVA, b: GREED, score: [7, 5], map: 'Clubhouse' },
  {
    file: '04-resultat-stats',
    kind: 'result',
    a: NOVA,
    b: GREED,
    score: [7, 5],
    map: 'Clubhouse',
    scoreboard: BOARD_NOVA_GREED,
  },
  {
    file: '05-resultat-prolongation-remplacant',
    kind: 'result',
    a: LOTUS,
    b: WMATES,
    score: [6, 8],
    map: 'Nighthaven Labs',
    division: 'Ligue 2',
    week: 7,
    scoreboard: {
      a: [
        player('Aster', 16, 11, 4),
        player('Noctis_Lumen', 13, 12, 2),
        player('Rook', 10, 12, 6),
        player('Eiko', 8, 13, 3),
        player('Fenn', 3, 6, 1),
        player('Gale', 2, 5, 0),
      ],
      b: [
        player('Wren', 17, 9, 3),
        player('Moss', 14, 10, 5),
        player('Ilex', 11, 11, 4),
        player('Quill', 9, 12, 2),
        player('Haze', 6, 13, 7),
      ],
    },
  },
  {
    file: '06-forfait',
    kind: 'result',
    a: GREED,
    b: WMATES,
    status: 'forfeit',
    forfeitSide: 'b',
    score: [7, 0],
  },
  {
    file: '07-forfait-double',
    kind: 'result',
    a: LOTUS,
    b: GREED,
    status: 'forfeit',
    forfeitSide: 'both',
    score: [0, 0],
  },
  {
    file: '08-autre-theme-en',
    kind: 'result',
    a: NOVA,
    b: GREED,
    locale: 'en',
    score: [7, 5],
    map: 'Clubhouse',
    scoreboard: BOARD_NOVA_GREED,
    // A league with its own three colours.
    theme: { strip_left: '#F2A900', strip_middle: '#16181D', strip_right: '#00A3AD' },
  },
  {
    file: '09-coupe-programme',
    kind: 'time',
    a: GREED,
    b: LOTUS,
    scheduledAt: Date.parse('2026-12-08T20:00:00Z'),
    series: [],
  },
  {
    file: '10-coupe-bo3',
    kind: 'result',
    a: GREED,
    b: LOTUS,
    scheduledAt: Date.parse('2026-12-08T20:00:00Z'),
    series: SERIES_GREED_DEVIL,
  },
  {
    file: '12-coupe-bo5-stats',
    kind: 'result',
    a: NOVA,
    b: WMATES,
    scheduledAt: Date.parse('2026-12-20T20:00:00Z'),
    series: [
      ['Clubhouse', 7, 5],
      ['Kafe Dostoyevsky', 4, 7],
      ['Nighthaven Labs', 8, 6],
      ['Villa', 5, 7],
      ['Bank', 7, 2],
    ],
    scoreboard: BOARD_NOVA_GREED,
  },
  {
    file: '11-coupe-bo3-stats',
    kind: 'result',
    a: GREED,
    b: LOTUS,
    scheduledAt: Date.parse('2026-12-08T20:00:00Z'),
    series: SERIES_GREED_DEVIL,
    scoreboard: {
      a: [
        player('Vexo', 31, 22, 9),
        player('Ikaru', 27, 24, 6),
        player('Kyzo', 24, 25, 11),
        player('Mazzi', 19, 26, 8),
        player('Pyrø', 17, 27, 5),
        player('Gale', 2, 3, 0),
      ],
      b: [
        player('Eskobar', 33, 23, 4),
        player('Pakito', 25, 26, 7),
        player('xX_Dragonnier_Xx', 21, 27, 9),
        player('Mr. Grenadine', 18, 28, 6),
        player('Ugo', 14, 28, 5),
      ],
    },
  },
];

function factsOf(example: Example): MatchCardFacts {
  const team = (side: Side, teamId: number) => ({ teamId, name: side.name, tag: side.tag });
  const [scoreA, scoreB] = example.score ?? [0, 0];
  const series = example.series ?? null;
  const games = (series ?? []).map(([map, a, b], index) => ({
    id: index + 1,
    n: index + 1,
    map,
    scoreA: a,
    scoreB: b,
    forfeitSide: null,
    status: 'final' as const,
  }));
  const won = (side: 'a' | 'b') =>
    games.filter((one) => (side === 'a' ? one.scoreA > one.scoreB : one.scoreB > one.scoreA))
      .length;
  const match = {
    id: 1,
    competitionId: 1,
    seasonId: 1,
    stageId: 1,
    stageKind: series ? 'single_elim' : 'round_robin',
    bracketNode: series ? 'r2-1' : null,
    division: series
      ? null
      : {
          id: 1,
          name: example.division ?? 'Ligue 1',
          categoryPrefix: 'L1',
          resultsChannelId: null,
        },
    week: series ? null : (example.week ?? 3),
    bestOf: series ? (series.length > 3 ? 5 : 3) : 1,
    status: example.status ?? (example.kind === 'time' ? 'scheduled' : 'validated'),
    a: team(example.a, 1),
    b: team(example.b, 2),
    window: { start: 0, end: 1 },
    scheduledAt: example.scheduledAt ?? null,
    autoScheduled: false,
    validatedAt: null,
    reportedBy: null,
    confirmedBy: null,
    game:
      example.kind === 'time'
        ? null
        : (games[0] ?? {
            id: 1,
            scoreA,
            scoreB,
            forfeitSide: example.forfeitSide ?? null,
            status: 'final',
          }),
    games,
    series: series && example.kind === 'result' ? { a: won('a'), b: won('b') } : null,
  } satisfies LeagueMatch;
  const card = (side: Side) => ({ name: side.name, colors: side.colors, logoKey: side.logo });
  return {
    match,
    competition: 'LFR',
    title: 'r6',
    season: 'Saison 4',
    // The cup examples show what a league turns on: its seeds, and its logo when there is one.
    theme: example.theme ?? (series ? { seed_line: true } : {}),
    leagueLogoKey: series ? 'lfr_ligue1' : null,
    timeZone: 'Europe/Paris',
    teams: { a: card(example.a), b: card(example.b) },
    map: example.map ?? null,
    scoreboard: example.scoreboard ?? null,
    // As the server reads it, with R6's round rule (7 to win).
    overtime: example.kind === 'result' && !example.forfeitSide && Math.max(scoreA, scoreB) > 7,
    // As in Season 3's cup: 20 teams, a preliminary round of 4 matches, then the round of 16.
    cupRound: series ? { round: 2, rounds: 5, firstRoundMatches: 4 } : null,
    seeds: series ? { a: 1, b: 16 } : null,
    maps:
      example.kind === 'result'
        ? games.map((one) => ({
            name: one.map,
            scoreA: one.scoreA,
            scoreB: one.scoreB,
            overtime: Math.max(one.scoreA, one.scoreB) > 7,
          }))
        : [],
  };
}

// Empty: every map shows the picture the server ships.
const db = openTestDatabase();
await mkdir(resolve(target), { recursive: true });
for (const example of EXAMPLES) {
  const facts = factsOf(example);
  const input = matchCardInput(example.locale ?? 'fr', facts, example.kind);
  const [a, b] = input.teams;
  const withLogo = async (team: typeof a, which: Side) => ({
    ...team,
    logo: which.logo === null ? null : await logo(which.logo),
  });
  const teams = [await withLogo(a, example.a), await withLogo(b, example.b)] as const;
  const league = {
    ...input.league,
    logo: facts.leagueLogoKey === null ? null : await logo(facts.leagueLogoKey, leagueLogos),
  };
  const { banner, maps = [] } = input;
  const photos = await loadMapPhotos(
    db,
    undefined,
    facts.title,
    [...maps, ...(banner ? [banner] : [])].map((map) => map.name),
  );
  const drawn = {
    ...input,
    league,
    teams,
    banner: banner && { ...banner, picture: photos.get(banner.name) ?? null },
    maps: maps.map((map) => ({ ...map, picture: photos.get(map.name) ?? null })),
  };
  // The square under the example's name, the other frames after it.
  for (const frame of FRAME_NAMES) {
    const png = await renderMatchCardPng(drawn, frame);
    const path = join(
      resolve(target),
      frame === 'square' ? `${example.file}.png` : `${example.file}-${frame}.png`,
    );
    await writeFile(path, png);
    console.log(path);
  }
}
