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
import {
  changeReservedPlace,
  createNextSeason,
  nextSeasonAdmin,
  setSeasonBarrages,
  type NextSeasonView,
  type PlaceChange,
} from './next-season.ts';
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
    // As the fixtures stand: Ligue 1's weeks 8 and 9 and Ligue 2's last rounds.
    expect(plan.unfinished).toBe(15);
  });
});

describe('creating the next season', () => {
  const FORM = { name: 'Saison 4', starts_on: '2027-01-11', ends_on: '2027-03-21' };

  /** Each reserved place of a season: team, division, outcome and status. */
  function places(db: Db, seasonId: number) {
    return db
      .select({
        tag: schema.team.tag,
        division: schema.division.name,
        outcome: schema.reservedPlace.outcome,
        status: schema.reservedPlace.status,
      })
      .from(schema.reservedPlace)
      .innerJoin(schema.team, eq(schema.reservedPlace.teamId, schema.team.id))
      .innerJoin(schema.division, eq(schema.reservedPlace.divisionId, schema.division.id))
      .where(eq(schema.reservedPlace.seasonId, seasonId))
      .orderBy(schema.division.level, schema.team.tag)
      .all()
      .map((row) => [row.tag, row.division, row.outcome, row.status]);
  }

  it('copies the divisions and reserves each team’s place, audited', () => {
    const { db, owner, key, view } = league();
    setSeasonBarrages(db, owner, key, { barrages: 'skipped', reason: 'Coupe' }, NOW);
    const reply = createNextSeason(db, owner, key, FORM, NOW);
    if (!reply.ok) throw new Error(JSON.stringify(reply));
    const created = db.select().from(schema.season).where(eq(schema.season.id, reply.id)).get();
    expect(created).toMatchObject({ name: 'Saison 4', status: 'registration' });
    // Skipping is this season's decision only.
    expect(created?.settingsJson.barrages).toBe('played');
    const divisions = (seasonId: number) =>
      db
        .select()
        .from(schema.division)
        .where(eq(schema.division.seasonId, seasonId))
        .orderBy(schema.division.level)
        .all()
        .map((row) => [
          row.name,
          row.kind,
          row.level,
          row.region,
          row.categoryPrefix,
          row.resultsChannelId,
          row.staffRoleId,
        ]);
    expect(divisions(reply.id)).toEqual(divisions(SEASON));
    expect(places(db, reply.id)).toEqual([
      ['A1', 'Ligue 1', 'champion', 'reserved'],
      ['A2', 'Ligue 1', 'stays', 'reserved'],
      ['A3', 'Ligue 1', 'stays', 'reserved'],
      ['A4', 'Ligue 1', 'stays', 'reserved'],
      ['B1', 'Ligue 1', 'promoted', 'reserved'],
      ['A5', 'Ligue 2', 'relegated', 'reserved'],
      ['B2', 'Ligue 2', 'stays', 'reserved'],
      ['B3', 'Ligue 2', 'stays', 'reserved'],
      ['B4', 'Ligue 2', 'stays', 'reserved'],
      ['B5', 'Ligue 2', 'stays', 'reserved'],
    ]);
    // Each place remembers the one its team held.
    const held = db
      .select({ team: schema.reservedPlace.teamId, held: schema.slot.teamId })
      .from(schema.reservedPlace)
      .innerJoin(schema.slot, eq(schema.reservedPlace.fromSlotId, schema.slot.id))
      .all();
    expect(held).toHaveLength(10);
    expect(held.every((row) => row.team === row.held)).toBe(true);
    expect(db.select().from(schema.auditLog).all().at(-1)).toMatchObject({
      action: 'season.next',
      entity: 'season',
      entityId: String(reply.id),
      afterJson: { from: SEASON, places: 10 },
    });
    expect(view().created).toEqual({ id: reply.id, name: 'Saison 4' });
  });

  it('leaves the teams whose place is undecided to staff', () => {
    const { db, owner, key } = league();
    const reply = createNextSeason(db, owner, key, FORM, NOW);
    if (!reply.ok) throw new Error(JSON.stringify(reply));
    const tagsPlaced = places(db, reply.id).map(([tag]) => tag);
    expect(tagsPlaced).toHaveLength(8);
    expect(tagsPlaced).not.toContain('A4');
    expect(tagsPlaced).not.toContain('B2');
  });

  it('takes the tables as they stand only once staff confirm, while matches are unplayed', () => {
    const { db, owner, key } = league({ unplayed: 1 });
    expect(createNextSeason(db, owner, key, FORM, NOW)).toEqual({
      ok: false,
      error: 'unfinished',
      unfinished: 1,
    });
    expect(db.select().from(schema.season).all()).toHaveLength(1);
    expect(createNextSeason(db, owner, key, FORM, NOW, { confirmed: true })).toMatchObject({
      ok: true,
    });
    expect(db.select().from(schema.auditLog).all().at(-1)).toMatchObject({
      action: 'season.next',
      afterJson: { unfinished: 1 },
    });
  });

  it('is created once: the plan and its barrages are kept after', () => {
    const { db, owner, key } = league();
    expect(createNextSeason(db, owner, key, FORM, NOW)).toMatchObject({ ok: true });
    expect(createNextSeason(db, owner, key, { ...FORM, name: 'Saison 5' }, NOW)).toEqual({
      ok: false,
      error: 'already_created',
    });
    expect(
      setSeasonBarrages(db, owner, key, { barrages: 'skipped', reason: 'Coupe' }, NOW),
    ).toEqual({ ok: false, error: 'already_created' });
  });

  it('refuses a name already used, and creates nothing', () => {
    const { db, owner, key } = league();
    expect(createNextSeason(db, owner, key, { ...FORM, name: 'Saison 3' }, NOW)).toEqual({
      ok: false,
      error: 'invalid',
      errors: { name: 'taken' },
    });
    expect(db.select().from(schema.season).all()).toHaveLength(1);
  });

  it('is for the organisation’s owner and the competition’s staff', () => {
    const { db, key } = league();
    const stranger = { discordUserId: '700000000000000031', playerId: 1 };
    expect(createNextSeason(db, stranger, key, FORM, NOW)).toEqual({
      ok: false,
      error: 'not_allowed',
    });
  });
});

describe('the next season’s places, changed by staff', () => {
  const FORM = { name: 'Saison 4', starts_on: '2027-01-11', ends_on: '2027-03-21' };

  /** The next season created with A4 v B2's barrage pending: neither has a place. */
  function created() {
    const setup = league();
    const reply = createNextSeason(setup.db, setup.owner, setup.key, FORM, NOW);
    if (!reply.ok) throw new Error(JSON.stringify(reply));
    const reserved = () => {
      const found = setup.view().reserved;
      if (!found) throw new Error('No next season');
      return found;
    };
    const divisionId = (name: string) =>
      reserved().divisions.find((entry) => entry.name === name)?.id ?? 0;
    const placeOf = (tag: string) =>
      reserved()
        .divisions.flatMap((entry) => entry.places)
        .find((place) => place.team.tag === tag && place.status !== 'released')?.id ?? 0;
    const teamId = (tag: string) =>
      setup.db.select().from(schema.team).where(eq(schema.team.tag, tag)).get()?.id ?? 0;
    const change = (request: PlaceChange) =>
      changeReservedPlace(setup.db, setup.owner, setup.key, request, NOW);
    return { ...setup, seasonId: reply.id, reserved, divisionId, placeOf, teamId, change };
  }
  const placed = (division: { places: { team: { tag: string }; status: string }[] } | undefined) =>
    division?.places.map((place) => [place.team.tag, place.status]);

  it('shows each division’s places, and the teams without one', () => {
    const { reserved } = created();
    const [ligue1, ligue2] = reserved().divisions;
    expect(ligue1?.name).toBe('Ligue 1');
    expect(placed(ligue1)).toEqual([
      ['A1', 'reserved'],
      ['A2', 'reserved'],
      ['A3', 'reserved'],
      ['B1', 'reserved'],
    ]);
    expect(placed(ligue2)?.map(([tag]) => tag)).toEqual(['A5', 'B3', 'B4', 'B5']);
    expect(reserved().teams.map((team) => team.tag)).toEqual(['A4', 'B2']);
  });

  it('places a team without one, with a reason, audited', () => {
    const { db, change, divisionId, teamId, reserved } = created();
    expect(
      change({
        action: 'add',
        teamId: teamId('A4'),
        divisionId: divisionId('Ligue 1'),
        reason: '',
      }),
    ).toEqual({ ok: false, error: 'reason_required' });
    const reason = 'A4 a gagné le barrage.';
    expect(
      change({ action: 'add', teamId: teamId('A4'), divisionId: divisionId('Ligue 1'), reason }),
    ).toEqual({ ok: true });
    const place = reserved().divisions[0]?.places.find((entry) => entry.team.tag === 'A4');
    expect(place).toMatchObject({ outcome: 'staff', status: 'reserved' });
    expect(db.select().from(schema.auditLog).all().at(-1)).toMatchObject({
      action: 'reserved_place.add',
      entity: 'reserved_place',
      entityId: String(place?.id),
      afterJson: { teamId: teamId('A4'), divisionId: divisionId('Ligue 1'), reason },
    });
    // The place it held this season.
    const stored = db
      .select()
      .from(schema.reservedPlace)
      .where(eq(schema.reservedPlace.id, place?.id ?? 0))
      .get();
    expect(stored?.fromSlotId).not.toBeNull();
    expect(
      change({ action: 'add', teamId: teamId('A4'), divisionId: divisionId('Ligue 2'), reason }),
    ).toEqual({ ok: false, error: 'team_has_place' });
  });

  it('moves a place to another division, with a reason', () => {
    const { db, change, divisionId, placeOf, reserved } = created();
    const reason = 'Décision du staff.';
    expect(
      change({
        action: 'move',
        placeId: placeOf('B1'),
        divisionId: divisionId('Ligue 1'),
        reason,
      }),
    ).toEqual({ ok: false, error: 'same_division' });
    expect(
      change({ action: 'move', placeId: placeOf('B1'), divisionId: divisionId('Ligue 2'), reason }),
    ).toEqual({ ok: true });
    expect(placed(reserved().divisions[1])?.map(([tag]) => tag)).toContain('B1');
    expect(db.select().from(schema.auditLog).all().at(-1)).toMatchObject({
      action: 'reserved_place.move',
      beforeJson: { divisionId: divisionId('Ligue 1'), outcome: 'promoted' },
      afterJson: { divisionId: divisionId('Ligue 2'), outcome: 'staff', reason },
    });
  });

  it('frees a place with a reason, kept on the page, and the team may be placed again', () => {
    const { change, divisionId, placeOf, teamId, reserved } = created();
    const id = placeOf('B5');
    expect(change({ action: 'release', placeId: id, reason: ' ' })).toEqual({
      ok: false,
      error: 'reason_required',
    });
    expect(change({ action: 'release', placeId: id, reason: 'Ne revient pas.' })).toEqual({
      ok: true,
    });
    const freed = reserved().divisions[1]?.places.find((place) => place.id === id);
    expect(freed).toMatchObject({ status: 'released', releasedReason: 'Ne revient pas.' });
    expect(change({ action: 'release', placeId: id, reason: 'Encore' })).toEqual({
      ok: false,
      error: 'not_reserved',
    });
    expect(reserved().teams.map((team) => team.tag)).toContain('B5');
    expect(
      change({
        action: 'add',
        teamId: teamId('B5'),
        divisionId: divisionId('Ligue 2'),
        reason: 'Revient finalement.',
      }),
    ).toEqual({ ok: true });
  });

  it('keeps places to the next season’s divisions and the organisation’s teams', () => {
    const { db, change, divisionId, placeOf } = created();
    const old = db.select().from(schema.division).where(eq(schema.division.seasonId, SEASON)).get();
    const reason = 'Test';
    expect(
      change({ action: 'move', placeId: placeOf('A1'), divisionId: old?.id ?? 0, reason }),
    ).toEqual({ ok: false, error: 'unknown_division' });
    expect(change({ action: 'release', placeId: 999, reason })).toEqual({
      ok: false,
      error: 'unknown_place',
    });
    expect(
      change({ action: 'add', teamId: 999, divisionId: divisionId('Ligue 1'), reason }),
    ).toEqual({ ok: false, error: 'unknown_team' });
  });

  it('changes places only before the next season is created, and while it takes registrations', () => {
    const { db, owner, key } = league();
    const request: PlaceChange = { action: 'release', placeId: 1, reason: 'Test' };
    expect(changeReservedPlace(db, owner, key, request, NOW)).toEqual({
      ok: false,
      error: 'not_created',
    });
    const reply = createNextSeason(db, owner, key, FORM, NOW);
    if (!reply.ok) throw new Error(JSON.stringify(reply));
    db.update(schema.season).set({ status: 'active' }).where(eq(schema.season.id, reply.id)).run();
    expect(changeReservedPlace(db, owner, key, request, NOW)).toEqual({
      ok: false,
      error: 'not_now',
    });
  });

  it('is for the organisation’s owner and the competition’s staff', () => {
    const { db, key, placeOf } = created();
    const stranger = { discordUserId: '700000000000000031', playerId: 1 };
    expect(
      changeReservedPlace(
        db,
        stranger,
        key,
        { action: 'release', placeId: placeOf('A1'), reason: 'Test' },
        NOW,
      ),
    ).toEqual({ ok: false, error: 'not_allowed' });
  });
});
