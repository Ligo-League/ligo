import { schema } from '@ligo/db';
import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { leagueDatabase, playedMatch } from '../testing.ts';
import { testSite } from './testing.ts';

// A map's Manches tab (maintainer, 14 December 2026): the strip's columns open each round, with
// how it ended, its kill feed, what else happened and who played what. Match 3 is Bravo v
// Charlie, here validated 1–1 on two counted rounds: one from a replay, one awarded by staff.

function site(options: { validated: boolean } = { validated: true }) {
  const db = leagueDatabase();
  const browser = testSite({ db });
  const players = playedMatch(db, 3, false);
  db.update(schema.match)
    .set({ status: options.validated ? 'validated' : 'reported' })
    .where(eq(schema.match.id, 3))
    .run();
  const game = db.select().from(schema.game).where(eq(schema.game.matchId, 3)).get();
  const segment = db.select().from(schema.replaySegment).get();
  const file = db.select().from(schema.replayFile).get();
  if (!game || !segment || !file) throw new Error('no game');
  db.update(schema.game)
    .set({ scoreA: 1, scoreB: 1, stitchStatus: 'auto' })
    .where(eq(schema.game.id, game.id))
    .run();
  db.insert(schema.gameRound)
    .values([
      { gameId: game.id, n: 1, kind: 'replay', segmentId: segment.id, localN: 0, winnerSide: 'a' },
      { gameId: game.id, n: 2, kind: 'awarded', winnerSide: 'b', reason: 'Crash du serveur' },
    ])
    .run();
  // Bravo (file side 0) attacked and planted; its first player opened, then won a 1v1.
  db.insert(schema.segmentRound)
    .values({
      segmentId: segment.id,
      localN: 0,
      canonicalFileId: file.id,
      complete: true,
      winnerIdx: 0,
      winCondition: 'DefusedBomb',
      attackerIdx: 0,
      site: '2F Exécutif',
      planted: true,
      povCount: 1,
    })
    .run();
  const base = {
    segmentId: segment.id,
    localN: 0,
    assists: 0,
    headshots: 0,
    openingKill: false,
    openingDeath: false,
    tradeKills: 0,
    traded: false,
    survived: false,
    left: false,
    kost: false,
    clutchVs: 0,
    clutchWon: false,
  };
  db.insert(schema.roundPlayer)
    .values([
      {
        ...base,
        idx: 0,
        account: 'm3a1',
        playerId: players.a[0] ?? null,
        name: 'm3a1',
        sideIdx: 0,
        operator: 'Ash',
        kills: 2,
        died: false,
        headshots: 1,
        openingKill: true,
        survived: true,
        clutchVs: 1,
        clutchWon: true,
      },
      {
        ...base,
        idx: 1,
        account: null,
        playerId: null,
        name: 'Inconnu',
        sideIdx: 1,
        operator: 'Mute',
        kills: 0,
        died: true,
        openingDeath: true,
      },
    ])
    .run();
  db.insert(schema.killEvent)
    .values([
      {
        segmentId: segment.id,
        localN: 0,
        seq: 0,
        kind: 'kill',
        elapsedS: 65.4,
        actorIdx: 0,
        targetIdx: 1,
        headshot: true,
      },
      { segmentId: segment.id, localN: 0, seq: 1, kind: 'leave', elapsedS: 80, targetIdx: 1 },
    ])
    .run();
  return { ...browser, db };
}

describe('a map’s Manches tab', () => {
  it('opens on the first round: how it ended, the kill feed, its actions and who played what', async () => {
    const { request } = site();
    const page = await (await request('/matches/3/map/1/rounds')).text();
    // The strip's columns are links to each round, the first one shown.
    expect(page).toContain('href="/matches/3/map/1/rounds/2#manches"');
    expect(page).toMatch(
      /<a\s+class="rs-c w def is-cur"\s+href="\/matches\/3\/map\/1\/rounds\/1#manches"/,
    );
    // The winner's cell says how the round was won, and the key under the strip what it means.
    expect(page).toContain('title="Manche 1 : Désamorceur arrivé au bout"');
    expect(page).toMatch(/<p class="rs-key">[\s\S]*?Désamorceur arrivé au bout/);
    expect(page).toContain('Manche 1');
    expect(page).toContain('Bravo remporte la manche');
    expect(page).toContain('Désamorceur arrivé au bout');
    expect(page).toContain('BRV en attaque');
    expect(page).toContain('site : 2F Exécutif');
    // Feed order, the game's clock, the operator, the headshot; an unknown account keeps its name.
    expect(page).toMatch(/1:05[\s\S]*?Ash[\s\S]*?Inconnu[\s\S]*?Mute[\s\S]*?HS/);
    expect(page).toContain('Inconnu quitte la partie');
    expect(page).toMatch(/Première élimination : [^<]+ sur Inconnu/);
    expect(page).toContain('Désamorceur posé');
    expect(page).toMatch(/gagne un 1 contre 1/);
    expect(page).toContain('rel="next"');
  });

  it('shows an operator’s uploaded icon beside their name, and their initials without one', async () => {
    const { db, request } = site();
    db.insert(schema.operatorIcon)
      .values({
        title: 'r6',
        key: 'ash',
        pictureKey: `operators/r6/${'a'.repeat(64)}.png`,
        updatedAt: 0,
      })
      .run();
    const page = await (await request('/matches/3/map/1/rounds')).text();
    expect(page).toMatch(
      new RegExp(
        `<img\\s+class="op op-s op-img"\\s+src="/static/operators/r6/${'a'.repeat(64)}\\.png"`,
      ),
    );
    expect(page).toMatch(/<span class="op op-s op-def" aria-hidden="true"\s*>MU<\/span/);
    const summary = await (await request('/matches/3')).text();
    expect(summary).toContain(`src="/static/operators/r6/${'a'.repeat(64)}.png"`);
  });

  it('shows a round staff awarded, with their reason', async () => {
    const { request } = site();
    const page = await (await request('/matches/3/map/1/rounds/2')).text();
    expect(page).toContain('Charlie remporte la manche');
    expect(page).toContain('Manche attribuée par le staff, sans replay.');
    expect(page).toContain('Motif : Crash du serveur');
    expect(page).toContain('rel="prev"');
    expect((await request('/matches/3/map/1/rounds/3')).status).toBe(404);
  });

  it('opens a round from the summary’s strip', async () => {
    const { request } = site();
    const page = await (await request('/matches/3')).text();
    expect(page).toContain('href="/matches/3/map/1/rounds/1#manches"');
    // Each player's most played operators: Bravo's first player attacked on Ash, the unknown
    // account defended on Mute.
    expect(page).toContain('Opérateurs les plus joués');
    expect(page).toMatch(
      /m3a1<\/a>\s*<\/th>\s*<td><span\s+class="opc"\s+title="Manches jouées avec : 1"\s*><span class="op op-s op-atk" aria-hidden="true"\s*>AS<\/span\s*>Ash/,
    );
    expect(page).toMatch(
      /Inconnu\s*<\/th>\s*<td><span class="muted">–<\/span><\/td>\s*<td><span\s+class="opc"[^>]*><span class="op op-s op-def"[^>]*>MU<\/span\s*>Mute/,
    );
  });

  it('shows nothing of the rounds before the result counts', async () => {
    const { request } = site({ validated: false });
    const page = await (await request('/matches/3/map/1/rounds')).text();
    expect(page).toContain('Les manches s’affichent une fois les replays de la carte vérifiés.');
    expect(page).not.toContain('Manche 1');
    expect((await request('/matches/3/map/1/rounds/1')).status).toBe(404);
  });
});
