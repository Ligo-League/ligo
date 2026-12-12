import { schema, type Db } from '@ligo/db';
import {
  openTestDatabase,
  seedLfr,
  seedMatches,
  seedSeason3,
  type MatchRow,
} from '@ligo/db/testing';
import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { nextSeasonAdmin, setSeasonBarrages, type NextSeasonView } from './next-season.ts';
import { ensurePlayer } from './players.ts';

// The next season's places, from this season's final tables (phase 6; design doc section 5,
// "Promotion, relegation and barrages"; O-43, maintainer, 12 December 2026). Staff read the plan
// on the season's "Saison suivante" page, skip its barrages with a reason, then create the next
// season with each team's place reserved.

const NOW = 1_800_000_000_000;
const OWNER_ID = '994597181476569170';
const SEASON = 1;

const L1 = ['A1', 'A2', 'A3', 'A4', 'A5'];
const L2 = ['B1', 'B2', 'B3', 'B4', 'B5'];

/** Every team of a division plays every other once; the team listed first wins, 7-3. */
function roundRobin(division: string, tags: readonly string[]): MatchRow[] {
  return tags.flatMap((teamA, index) =>
    tags.slice(index + 1).map((teamB, week) => ({
      division,
      week: week + 1,
      teamA,
      teamB,
      result: { kind: 'played', scoreA: 7, scoreB: 3 } as const,
    })),
  );
}

function asOwner(db: Db) {
  return {
    discordUserId: OWNER_ID,
    playerId: ensurePlayer(db, { orgId: 1, discordUserId: OWNER_ID, displayName: 'Owner' }, 1).id,
  };
}

/**
 * Two divisions of five, each team ranked as listed. One goes down from Ligue 1 and one up from
 * Ligue 2; Ligue 1's 4th plays a barrage against Ligue 2's 2nd.
 */
function league(options: { unplayed?: number } = {}) {
  const db = openTestDatabase();
  const row = (division: string, tag: string) => ({
    division,
    name: `Team ${tag}`,
    tag,
    slug: tag.toLowerCase(),
    city: null,
    colors: ['#112233'],
  });
  seedLfr(
    db,
    [...L1.map((tag) => row('Ligue 1', tag)), ...L2.map((tag) => row('Ligue 2', tag))],
    1,
  );
  const matches = [...roundRobin('Ligue 1', L1), ...roundRobin('Ligue 2', L2)];
  // Ligue 2's last matches, left to play.
  for (const match of matches.slice(matches.length - (options.unplayed ?? 0))) {
    match.result = { kind: 'none' };
  }
  seedMatches(db, matches, 2);
  const competition = db.select().from(schema.competition).get();
  if (!competition) throw new Error('LFR is seeded');
  db.update(schema.competition)
    .set({
      rulesetJson: {
        ...competition.rulesetJson,
        promotion: {
          relegated: 1,
          relegation_barrage: 1,
          barrage_opponent_place: 2,
          barrage_skipped: 'upper_stays',
        },
      },
    })
    .run();
  const owner = asOwner(db);
  const key = { orgSlug: 'mlb-group', compSlug: 'lfr', staffIds: [] as number[], seasonId: SEASON };
  const view = () => {
    const found = nextSeasonAdmin(db, owner, key);
    if (!found.ok) throw new Error(found.error);
    return found;
  };
  const setStatus = (tag: string, status: 'withdrawn' | 'excluded') => {
    const teamId = db.select().from(schema.team).where(eq(schema.team.tag, tag)).get()?.id ?? 0;
    db.update(schema.slot).set({ status }).where(eq(schema.slot.teamId, teamId)).run();
  };
  return { db, owner, key, view, setStatus };
}

type Division = Extract<NextSeasonView, { ok: true }>['divisions'][number];
/** Each team's tag, outcome and the division whose place it takes next season. */
const moves = (division: Division | undefined) =>
  division?.rows.map((row) => [row.team.tag, row.outcome, row.to?.name ?? null]);
const tags = (teams: readonly { tag: string }[] | undefined) => teams?.map((team) => team.tag);

describe('the next season’s plan', () => {
  it('reads each division’s final table into next season’s places', () => {
    const { view } = league();
    const plan = view();
    expect(plan.season).toMatchObject({ id: SEASON, barrages: 'played', barragesReason: null });
    expect(plan.unfinished).toBe(0);
    expect(plan.created).toBeNull();
    const [ligue1, ligue2] = plan.divisions;
    expect(moves(ligue1)).toEqual([
      ['A1', 'champion', 'Ligue 1'],
      ['A2', 'stays', 'Ligue 1'],
      ['A3', 'stays', 'Ligue 1'],
      ['A4', 'barrage_pending', null],
      ['A5', 'relegated', 'Ligue 2'],
    ]);
    expect(moves(ligue2)).toEqual([
      ['B1', 'promoted', 'Ligue 1'],
      ['B2', 'barrage_pending', null],
      ['B3', 'stays', 'Ligue 2'],
      ['B4', 'stays', 'Ligue 2'],
      ['B5', 'stays', 'Ligue 2'],
    ]);
    expect(
      plan.barrages.map(({ upper, lower, state }) => [
        [upper.division, upper.team?.tag],
        [lower.division, lower.team?.tag],
        state,
      ]),
    ).toEqual([[['Ligue 1', 'A4'], ['Ligue 2', 'B2'], 'pending']]);
    // The barrage's place is free on both sides until it is decided: nothing is suggested yet.
    expect(tags(ligue1?.next.teams)).toEqual(['A1', 'A2', 'A3', 'B1']);
    expect(ligue1?.next).toMatchObject({ size: 5, free: 1, suggested: [] });
    expect(tags(ligue2?.next.teams)).toEqual(['A5', 'B3', 'B4', 'B5']);
    expect(ligue2?.next).toMatchObject({ size: 5, free: 1, suggested: [] });
  });

  it('lists the regular season’s matches still to play', () => {
    const { view } = league({ unplayed: 2 });
    expect(view().unfinished).toBe(2);
  });

  it('counts a team that left as relegated, below every team that played to the end', () => {
    const { view, setStatus } = league();
    setStatus('A2', 'withdrawn');
    setStatus('B5', 'excluded');
    const [ligue1, ligue2] = view().divisions;
    expect(moves(ligue1)).toEqual([
      ['A1', 'champion', 'Ligue 1'],
      ['A3', 'stays', 'Ligue 1'],
      ['A4', 'stays', 'Ligue 1'],
      ['A5', 'barrage_pending', null],
      ['A2', 'left', null],
    ]);
    expect(ligue1?.rows.at(-1)).toMatchObject({ gone: true });
    expect(moves(ligue2)?.at(-1)).toEqual(['B5', 'left', null]);
  });

  it('gives a barrage whose team left to the other team', () => {
    const { view, setStatus } = league();
    // Three teams gone fill places 3 to 5: the barrage's and the one below, and a place that
    // stays, which is left free.
    for (const tag of ['A3', 'A4', 'A5']) setStatus(tag, 'excluded');
    const plan = view();
    expect(plan.barrages[0]?.state).toBe('walkover');
    expect(moves(plan.divisions[1])?.[1]).toEqual(['B2', 'barrage_won', 'Ligue 1']);
    // Every place is decided: Ligue 2's next team is suggested for Ligue 1's free place (O-38).
    expect(plan.divisions[0]?.next).toMatchObject({ free: 1 });
    expect(tags(plan.divisions[0]?.next.suggested)).toEqual(['B3']);
  });

  it('is for the organisation’s owner and the competition’s staff', () => {
    const { db, key } = league();
    const stranger = { discordUserId: '700000000000000031', playerId: 1 };
    expect(nextSeasonAdmin(db, stranger, key)).toEqual({ ok: false, error: 'not_allowed' });
  });
});

describe('skipping a season’s barrages', () => {
  it('needs a reason, audits it, and gives the place by the league’s rule', () => {
    const { db, owner, key, view } = league();
    expect(setSeasonBarrages(db, owner, key, { barrages: 'skipped', reason: ' ' }, NOW)).toEqual({
      ok: false,
      error: 'reason_required',
    });
    const reason = 'La coupe occupe les dates du barrage.';
    expect(setSeasonBarrages(db, owner, key, { barrages: 'skipped', reason }, NOW)).toEqual({
      ok: true,
    });
    expect(db.select().from(schema.auditLog).all().at(-1)).toMatchObject({
      action: 'season.barrages',
      entity: 'season',
      entityId: String(SEASON),
      beforeJson: { barrages: 'played' },
      afterJson: { barrages: 'skipped', reason },
    });
    const plan = view();
    expect(plan.season).toMatchObject({ barrages: 'skipped', barragesReason: reason });
    expect(plan.barrages[0]?.state).toBe('skipped');
    const [ligue1, ligue2] = plan.divisions;
    expect(moves(ligue1)?.[3]).toEqual(['A4', 'stays', 'Ligue 1']);
    expect(moves(ligue2)?.[1]).toEqual(['B2', 'stays', 'Ligue 2']);
    expect(ligue1?.next).toMatchObject({ free: 0 });
    expect(ligue2?.next).toMatchObject({ free: 0 });
  });

  it('plays them again without a reason', () => {
    const { db, owner, key, view } = league();
    setSeasonBarrages(db, owner, key, { barrages: 'skipped', reason: 'Coupe' }, NOW);
    expect(setSeasonBarrages(db, owner, key, { barrages: 'played', reason: '' }, NOW)).toEqual({
      ok: true,
    });
    expect(view().season).toMatchObject({ barrages: 'played', barragesReason: null });
  });

  it('is for the organisation’s owner and the competition’s staff', () => {
    const { db, key } = league();
    const stranger = { discordUserId: '700000000000000031', playerId: 1 };
    expect(
      setSeasonBarrages(db, stranger, key, { barrages: 'skipped', reason: 'Coupe' }, NOW),
    ).toEqual({ ok: false, error: 'not_allowed' });
  });
});

describe('Season 3’s plan (O-43)', () => {
  it('keeps Ligue 1’s first seven, and sends up Ligue 2’s first three', () => {
    const db = openTestDatabase();
    seedSeason3(db, 1000);
    const owner = asOwner(db);
    const key = { orgSlug: 'mlb-group', compSlug: 'lfr', staffIds: [], seasonId: SEASON };
    const plan = nextSeasonAdmin(db, owner, key);
    if (!plan.ok) throw new Error(plan.error);
    const [ligue1, ligue2] = plan.divisions;
    // Ligue 1's 8th to 10th were excluded or left: the barrage is Ligue 2's 3rd's to win.
    const gone = ligue1?.rows.slice(7);
    expect(gone?.map((row) => row.team.tag).sort()).toEqual(['NIGHTWOLVES', 'OUTSOUKI', 'RPV']);
    expect(gone?.map((row) => row.outcome)).toEqual(['left', 'left', 'left']);
    expect(ligue2?.rows.slice(0, 3).map((row) => [row.outcome, row.to?.name])).toEqual([
      ['promoted', 'Ligue 1'],
      ['promoted', 'Ligue 1'],
      ['barrage_won', 'Ligue 1'],
    ]);
    expect(plan.barrages.map((barrage) => barrage.state)).toEqual(['walkover']);
    expect(ligue1?.next).toMatchObject({ size: 10, free: 0 });
    expect(
      ligue2?.rows
        .filter((row) => row.gone)
        .map((row) => row.team.tag)
        .sort(),
    ).toEqual(['NOVA1', 'STARLY']);
    expect(ligue2?.next).toMatchObject({ size: 12, free: 5 });
  });
});
