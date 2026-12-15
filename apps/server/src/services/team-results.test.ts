import { zonedMidnight } from '@ligo/core';
import { schema, type Db } from '@ligo/db';
import { and, eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { cupMatchDatabase, leagueDatabase, mercatoLineups } from '../testing.ts';
import { advanceSeason } from './admin-seasons.ts';
import { pastSeasons } from './team-results.ts';

// A team's past seasons (maintainer, 15 December 2026). Alpha (team 1) finished first of Ligue 1,
// whose last day is 20 December 2026; P1 to P5 start for it, P1 captain, P6 is a substitute.

const DAY = 86_400_000;
/** The end of the season's last day. */
const END = zonedMidnight('2026-12-20', 'Europe/Paris', 1);
const ALPHA = { teamId: 1, slug: 'alpha-esport' };
const BRAVO = { teamId: 2, slug: 'bravo' };

/** Staff close Season 3 long after its final, unless told otherwise. */
function close(db: Db, at = END + 20 * DAY) {
  db.insert(schema.auditLog)
    .values({
      actorKind: 'user',
      action: 'season.status',
      entity: 'season',
      entityId: '1',
      beforeJson: { status: 'active' },
      afterJson: { status: 'closed' },
      at,
    })
    .run();
  db.update(schema.season).set({ status: 'closed' }).where(eq(schema.season.id, 1)).run();
}

/** The player leaves the team: its own list and its lineup. */
function leave(db: Db, playerId: number, at: number) {
  db.update(schema.rosterPlayer)
    .set({ leftAt: at })
    .where(and(eq(schema.rosterPlayer.teamId, 1), eq(schema.rosterPlayer.playerId, playerId)))
    .run();
  db.update(schema.rosterEntry)
    .set({ validTo: at })
    .where(and(eq(schema.rosterEntry.teamId, 1), eq(schema.rosterEntry.playerId, playerId)))
    .run();
}

function league() {
  const db = leagueDatabase();
  const ids = mercatoLineups(db);
  return { db, p: (n: number) => ids[n - 1] ?? 0 };
}
const only = (db: Db, found = ALPHA) => {
  const [past, ...others] = pastSeasons(db, found);
  if (!past || others.length > 0) throw new Error('Expected one past season');
  return past;
};
const named = (people: { name: string }[] | undefined) => people?.map((one) => one.name).join(' ');

describe('pastSeasons', () => {
  it('says nothing of a season still played', () => {
    expect(pastSeasons(league().db, ALPHA)).toEqual([]);
  });

  it('gives the final rank, and who of the starters is still there', () => {
    const { db, p } = league();
    leave(db, p(2), END + DAY);
    leave(db, p(6), END + DAY);
    close(db);
    const past = only(db);
    expect(past).toMatchObject({
      competition: 'LFR',
      season: 'Saison 3',
      path: '/mlb-group/lfr/saison-3',
      division: { name: 'Ligue 1', rank: { place: 1, excluded: false } },
      cup: null,
    });
    // P2 and P6 left after the last day, though before staff closed the season.
    expect(named(past.lineup?.starters)).toBe('P1 P2 P3 P4 P5');
    expect(named(past.lineup?.subs)).toBe('P6');
    expect(named(past.lineup?.left)).toBe('P1 P3 P4 P5');
  });

  it('leaves out who left before the end, even a season closed early', () => {
    const { db, p } = league();
    leave(db, p(3), END - 5 * DAY);
    leave(db, p(4), END - 2 * DAY);
    close(db, END - 3 * DAY);
    expect(named(only(db).lineup?.starters)).toBe('P1 P2 P4 P5');
  });

  it('follows a season whose last match came after its last day', () => {
    const { db, p } = league();
    db.update(schema.match)
      .set({ scheduledAt: END + 2 * DAY })
      .where(eq(schema.match.id, 1))
      .run();
    leave(db, p(3), END + DAY);
    close(db);
    expect(named(only(db).lineup?.starters)).toBe('P1 P2 P4 P5');
  });

  it('reads the closing staff record on the website', () => {
    const { db, p } = league();
    const owner = { discordUserId: '994597181476569170', playerId: p(1) };
    const key = { orgSlug: 'mlb-group', compSlug: 'lfr', seasonId: 1, staffIds: [] };
    const at = END - 3 * DAY;
    expect(advanceSeason(db, owner, key, 'closed', at, { confirmed: true })).toEqual({ ok: true });
    leave(db, p(4), END - 2 * DAY);
    expect(named(only(db).lineup?.starters)).toBe('P1 P2 P3 P4 P5');
    expect(named(only(db).lineup?.left)).toBe('P1 P2 P3 P5');
  });

  it('gives the rank alone when Ligo had no lineup', () => {
    const db = leagueDatabase();
    close(db);
    expect(only(db, BRAVO)).toMatchObject({ division: { name: 'Ligue 1' }, lineup: null });
  });

  it('keeps a season for the team that played it, once its place is another’s', () => {
    const { db } = league();
    db.update(schema.matchSlot).set({ teamId: 1 }).where(eq(schema.matchSlot.sourceRef, 1)).run();
    db.update(schema.slot).set({ teamId: 4 }).where(eq(schema.slot.teamId, 1)).run();
    close(db);
    expect(only(db).division).toMatchObject({ name: 'Ligue 1', rank: { place: 1 } });
  });
});

describe('pastSeasons, the cup', () => {
  /** Plays the five teams' cup: Alpha, Bravo, Charlie, Xray and Yankee are seeds 1 to 5. */
  function cup(results: Record<string, 'a' | 'b'>) {
    const { db } = cupMatchDatabase();
    for (const [node, winner] of Object.entries(results)) {
      const row = db.select().from(schema.match).where(eq(schema.match.bracketNode, node)).get();
      if (!row) throw new Error(`No match ${node}`);
      db.insert(schema.game)
        .values({
          matchId: row.id,
          n: 1,
          scoreA: winner === 'a' ? 7 : 3,
          scoreB: winner === 'a' ? 3 : 7,
          status: 'final',
          bansJson: [],
        })
        .run();
      db.update(schema.match).set({ status: 'validated' }).where(eq(schema.match.id, row.id)).run();
    }
    close(db);
    return (slug: string) => {
      const row = db.select().from(schema.team).where(eq(schema.team.slug, slug)).get();
      return only(db, { teamId: row?.id ?? 0, slug }).cup;
    };
  }

  it('tells how far each team went', () => {
    // Yankee beat Xray, then Alpha; Bravo beat Charlie, then won the final.
    const runOf = cup({ 'r1-1': 'b', 'r2-1': 'b', 'r2-2': 'a', 'r3-1': 'b' });
    expect(runOf('bravo')).toEqual({ won: true, round: { fromEnd: 0, partial: false } });
    expect(runOf('yankee')).toEqual({ won: false, round: { fromEnd: 0, partial: false } });
    expect(runOf('alpha-esport')).toEqual({ won: false, round: { fromEnd: 1, partial: false } });
    expect(runOf('charlie')).toMatchObject({ won: false, round: { fromEnd: 1 } });
    expect(runOf('xray')).toEqual({ won: false, round: { fromEnd: 2, partial: true } });
  });

  it('says nothing of a cup never played', () => {
    expect(cup({})('alpha-esport')).toBeNull();
  });
});
