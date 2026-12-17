import { schema } from '@ligo/db';
import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { matchCardFacts } from '../services/match-card.ts';
import { cupMatchDatabase, leagueDatabase } from '../testing.ts';
import { writeSeriesGames } from '../services/series.ts';
import { drawCard, matchCardFile, matchCardInput } from './match-card.ts';
import { fakeContext } from './testing.ts';

const facts = (db: ReturnType<typeof leagueDatabase>, matchId: number) => {
  const found = matchCardFacts(db, matchId);
  if (!found) throw new Error(`No match ${matchId}`);
  return found;
};

describe('matchCardInput', () => {
  it("shows an agreed time in the league's time zone, named in a standard way", () => {
    const db = leagueDatabase();
    // 20:00 UTC on Thursday 5 November 2026 is 21:00 in Paris, in winter time.
    db.update(schema.match)
      .set({ scheduledAt: Date.parse('2026-11-05T20:00:00Z') })
      .where(eq(schema.match.id, 3))
      .run();
    expect(matchCardInput('fr', facts(db, 3), 'time')).toMatchObject({
      league: { name: 'LFR' },
      title: 'Ligue 1',
      subtitle: 'LFR · Saison 3',
      label: 'Match programmé',
      head: { left: 'Semaine 3' },
      center: { versus: 'VS', time: '21:00', date: 'jeudi 5 novembre', zone: 'CET' },
      winner: null,
      lines: [],
    });
    db.update(schema.match)
      .set({ scheduledAt: Date.parse('2026-04-02T19:00:00Z') })
      .where(eq(schema.match.id, 3))
      .run();
    expect(matchCardInput('en', facts(db, 3), 'time').center).toMatchObject({
      date: 'Thursday 2 April',
      time: '21:00',
      zone: 'CEST',
    });
  });

  it('shows the score, the winner and the map of a result', () => {
    const db = leagueDatabase();
    db.update(schema.game).set({ map: 'Villa' }).where(eq(schema.game.matchId, 1)).run();
    expect(matchCardInput('fr', facts(db, 1), 'result')).toMatchObject({
      label: 'Résultat',
      center: { a: '7', b: '4' },
      winner: 0,
      lines: [],
      banner: { label: 'Carte jouée', name: 'Villa', note: null },
      // A best of 1 has no card per map, and no stats yet: no table.
      maps: [],
      scoreboard: null,
    });
  });

  it("names a cup's round and shows a series' maps won, with a row per map", () => {
    const { db, id } = cupMatchDatabase();
    db.update(schema.match)
      .set({ scheduledAt: Date.parse('2026-12-08T20:00:00Z') })
      .where(eq(schema.match.id, id))
      .run();
    expect(matchCardInput('fr', facts(db, id), 'time')).toMatchObject({
      title: 'Coupe',
      head: { left: 'Demi-finales · BO3' },
      center: { date: 'mardi 8 décembre', time: '21:00', zone: 'CET' },
    });
    db.transaction((tx) => {
      writeSeriesGames(
        tx,
        id,
        [
          { a: 7, b: 5 },
          { a: 4, b: 7 },
          { a: 8, b: 6 },
        ],
        'final',
      );
    });
    db.update(schema.game).set({ map: 'Bank' }).where(eq(schema.game.matchId, id)).run();
    db.update(schema.match).set({ status: 'validated' }).where(eq(schema.match.id, id)).run();
    expect(matchCardInput('fr', facts(db, id), 'result')).toMatchObject({
      title: 'Coupe',
      head: { left: 'Demi-finales · BO3', right: 'mar. 8 déc. · 21:00 CET' },
      center: { a: '2', b: '1' },
      winner: 0,
      lines: [],
      maps: [
        { label: 'Carte 1', name: 'Bank', a: 7, b: 5, note: null },
        { name: 'Bank', a: 4, b: 7, note: null },
        { name: 'Bank', a: 8, b: 6, note: 'prolongation' },
      ],
    });
    expect(matchCardInput('en', facts(db, id), 'result').head.left).toBe('Semi-finals · BO3');
  });

  it('adds each side’s kills, deaths and assists over the games, consent or not', () => {
    const db = leagueDatabase();
    const gameId = db.select().from(schema.game).where(eq(schema.game.matchId, 1)).get()?.id ?? 0;
    const add = (
      side: 'a' | 'b',
      teamId: number,
      name: string,
      consent: boolean,
      kda: number[],
    ) => {
      const player = db
        .insert(schema.player)
        .values({
          orgId: 1,
          slug: name.toLowerCase(),
          displayName: name,
          statsConsentAt: consent ? 1 : null,
          createdAt: 0,
        })
        .returning()
        .get();
      const lineup =
        db.select().from(schema.lineup).where(eq(schema.lineup.side, side)).get() ??
        db.insert(schema.lineup).values({ matchId: 1, side, teamId }).returning().get();
      db.insert(schema.lineupMember)
        .values({ lineupId: lineup.id, playerId: player.id, role: 'starter' })
        .run();
      ['kills', 'deaths', 'assists'].forEach((metric, i) => {
        db.insert(schema.stat)
          .values({
            gameId,
            playerId: player.id,
            metric,
            value: kda[i] ?? 0,
            source: 'manual',
            verified: true,
          })
          .run();
      });
    };
    const found = facts(db, 1);
    add('a', found.match.a.teamId, 'Ana', true, [5, 9, 1]);
    add('a', found.match.a.teamId, 'Bob', true, [12, 6, 3]);
    add('b', found.match.b.teamId, 'Cleo', false, [9, 8, 1]);
    expect(matchCardInput('fr', facts(db, 1), 'result').scoreboard).toEqual({
      columns: ['K', 'M', 'A'],
      sides: [
        [
          { name: 'Bob', values: ['12', '6', '3'] },
          { name: 'Ana', values: ['5', '9', '1'] },
        ],
        [{ name: 'Cleo', values: ['9', '8', '1'] }],
      ],
    });
  });

  it('says a map went to overtime, after the map', () => {
    const db = leagueDatabase();
    db.update(schema.game)
      .set({ map: 'Villa', scoreA: 8, scoreB: 6 })
      .where(eq(schema.game.matchId, 1))
      .run();
    expect(facts(db, 1).overtime).toBe(true);
    const shown = matchCardInput('fr', facts(db, 1), 'result');
    expect(shown.lines).toEqual([]);
    expect(shown.banner).toMatchObject({ name: 'Villa', note: 'prolongation' });
    db.update(schema.game).set({ map: null }).where(eq(schema.game.matchId, 1)).run();
    expect(matchCardInput('en', facts(db, 1), 'result').lines).toEqual(['Overtime']);
    db.update(schema.game).set({ scoreA: 7, scoreB: 5 }).where(eq(schema.game.matchId, 1)).run();
    expect(facts(db, 1).overtime).toBe(false);
  });

  it("shows each team's cup seed under its name only when the league turns it on", () => {
    const { db, id } = cupMatchDatabase();
    const notes = () =>
      matchCardInput('fr', facts(db, id), 'time').teams.map((team) => team.note ?? null);
    expect(notes()).toEqual([null, null]);
    db.update(schema.competition)
      .set({ themeJson: { seed_line: true } })
      .run();
    expect(notes()).toEqual(['Tête de série 2', 'Tête de série 3']);
    // A league match has no seeds.
    expect(
      matchCardInput('fr', facts(db, 1), 'time').teams.map((team) => team.note ?? null),
    ).toEqual([null, null]);
  });

  it("names the league on its badge, and gives the picture the league's logo once it has one", () => {
    const db = leagueDatabase();
    expect(facts(db, 1).leagueLogoKey).toBeNull();
    expect(matchCardInput('fr', facts(db, 1), 'result').league).toEqual({ name: 'LFR' });
    db.update(schema.competition).set({ logoKey: 'logos/competition-1-abcdef12.png' }).run();
    expect(facts(db, 1).leagueLogoKey).toBe('logos/competition-1-abcdef12.png');
  });

  it('names the team that forfeited, and the other as winner', () => {
    // Match 2: Charlie forfeited against Alpha.
    expect(matchCardInput('fr', facts(leagueDatabase(), 2), 'result')).toMatchObject({
      center: 'Forfait',
      winner: 1,
      lines: ['Forfait de Charlie'],
    });
  });

  it('names no winner when both teams forfeited', () => {
    const db = leagueDatabase();
    db.update(schema.game).set({ forfeitSide: 'both' }).where(eq(schema.game.matchId, 2)).run();
    expect(matchCardInput('fr', facts(db, 2), 'result')).toMatchObject({
      center: 'Forfait',
      winner: null,
      lines: ['Forfait des deux équipes'],
    });
  });
});

describe('matchCardFile', () => {
  it('renders a PNG named after the match, and nothing for an unknown match', async () => {
    const context = fakeContext({ db: leagueDatabase() });
    const file = await matchCardFile(context, 1, 'result');
    expect(file?.name).toBe('match-1-result.png');
    expect([...(file?.data.slice(1, 4) ?? [])]).toEqual([0x50, 0x4e, 0x47]);
    expect(await matchCardFile(context, 999, 'result')).toBeNull();
  });

  it('puts the map played behind its name, and the league’s colours on the strip', async () => {
    const db = leagueDatabase();
    const context = fakeContext({ db });
    const png = async () => (await drawCard(context, 1, 'result'))?.file.data;
    const named = (map: string) =>
      db.update(schema.game).set({ map }).where(eq(schema.game.matchId, 1)).run();
    named('Villa');
    const villa = await png();
    named('Carte inconnue');
    const unknown = await png();
    expect(unknown).toBeDefined();
    expect(unknown?.length).toBeLessThan(villa?.length ?? 0);
    db.update(schema.competition)
      .set({ themeJson: { strip_left: '#F2A900' } })
      .run();
    expect(await png()).not.toEqual(unknown);
  });
});
