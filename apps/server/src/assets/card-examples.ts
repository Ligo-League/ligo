import { existsSync } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import type { LeagueMatch } from '@ligo/db';
import { renderMatchCardPng, type EmbeddedImage, type ThemeOverrides } from '@ligo/render';
import { matchCardInput } from '../discord/match-card.ts';
import type { Locale } from '../i18n/index.ts';
import type { CardPlayer, MatchCardFacts } from '../services/match-card.ts';

// `pnpm render:examples`: every kind of match picture the bot posts, drawn by the same code from
// made-up matches, into `design-proposals/screenshots/match-cards/` (which git ignores), to look
// at the design. Team logos come from `data/assets/render/logos` when `pnpm assets:logos` made
// them; otherwise the teams show their colours, as a team without a logo does.

const [target = 'design-proposals/screenshots/match-cards', logos = 'data/assets/render/logos'] =
  process.argv.slice(2);

async function logo(name: string): Promise<EmbeddedImage | null> {
  const path = join(resolve(logos), `${name}.png`);
  return existsSync(path)
    ? { type: 'image/png', data: new Uint8Array(await readFile(path)) }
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
  hidden: false,
  kills,
  deaths,
  assists,
});
const hidden = (name: string): CardPlayer => ({ ...player(name, 0, 0, 0), hidden: true });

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
    hidden('Pax'),
    player('Calder', 4, 11, 1),
  ],
};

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
    theme: {
      background: '#F6F4EF',
      surface: '#E8E4DA',
      text: '#16181D',
      muted: '#6B6F7A',
      accent: '#E4572E',
    },
  },
];

function factsOf(example: Example): MatchCardFacts {
  const team = (side: Side, teamId: number) => ({ teamId, name: side.name, tag: side.tag });
  const [scoreA, scoreB] = example.score ?? [0, 0];
  const match = {
    id: 1,
    competitionId: 1,
    seasonId: 1,
    stageId: 1,
    stageKind: 'round_robin',
    bracketNode: null,
    division: {
      id: 1,
      name: example.division ?? 'Ligue 1',
      categoryPrefix: 'L1',
      resultsChannelId: null,
    },
    week: example.week ?? 3,
    bestOf: 1,
    status: example.status ?? (example.kind === 'time' ? 'scheduled' : 'validated'),
    a: team(example.a, 1),
    b: team(example.b, 2),
    window: { start: 0, end: 1 },
    scheduledAt: example.scheduledAt ?? null,
    autoScheduled: false,
    reportedBy: null,
    confirmedBy: null,
    game:
      example.kind === 'time'
        ? null
        : { id: 1, scoreA, scoreB, forfeitSide: example.forfeitSide ?? null, status: 'final' },
    games: [],
    series: null,
  } satisfies LeagueMatch;
  const card = (side: Side) => ({ name: side.name, colors: side.colors, logoKey: side.logo });
  return {
    match,
    competition: 'LFR',
    season: 'Saison 4',
    theme: example.theme ?? {},
    timeZone: 'Europe/Paris',
    teams: { a: card(example.a), b: card(example.b) },
    map: example.map ?? null,
    scoreboard: example.scoreboard ?? null,
    // As the server reads it, with R6's round rule (7 to win).
    overtime: example.kind === 'result' && !example.forfeitSide && Math.max(scoreA, scoreB) > 7,
  };
}

await mkdir(resolve(target), { recursive: true });
for (const example of EXAMPLES) {
  const facts = factsOf(example);
  const side = async (which: Side) => ({
    name: which.name,
    colors: which.colors,
    logo: which.logo === null ? null : await logo(which.logo),
  });
  const png = await renderMatchCardPng({
    ...matchCardInput(example.locale ?? 'fr', facts, example.kind),
    teams: [await side(example.a), await side(example.b)],
  });
  const path = join(resolve(target), `${example.file}.png`);
  await writeFile(path, png);
  console.log(path);
}
