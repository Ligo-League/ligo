import type { PromotionSettings, SeasonBarrages } from './settings.ts';
import { divisionZones, zoneAt, type StandingsZoneKind } from './zones.ts';

// The moves between divisions at the end of a regular season (design doc section 5, "Promotion,
// relegation and barrages"; maintainer, 13 November and 12 December 2026, O-43). Pure: the
// service reads each division's final table and the barrages' results, and stores what staff
// make of the plan. Places count from each end of the table (zones.ts), so they follow a
// division's size. A team that left (excluded or withdrawn) is ranked after every other one, so
// it fills the last places, the barrage place included, and gets no place next season; a barrage
// whose team is gone is won by the other. A shared rank across a place that matters is never
// guessed (O-40): its teams wait for staff.

/** One line of a division's final table, in table order. */
export interface MovesRow {
  team: number;
  rank: number;
  shared: boolean;
  /** Excluded or withdrawn: counts as relegated and has no place next season. */
  gone: boolean;
}

export interface MovesDivision {
  id: number;
  /** 1 is the top division; each level holds one division. */
  level: number;
  rows: readonly MovesRow[];
}

/** A barrage that counted. */
export interface BarrageResult {
  winner: number;
  loser: number;
}

export interface SeasonMovesInput {
  divisions: readonly MovesDivision[];
  rules: PromotionSettings;
  /** `skipped`: the season plays no barrage, and `rules.barrage_skipped` gives the place. */
  barrages: SeasonBarrages;
  results: readonly BarrageResult[];
}

export const MOVE_OUTCOMES = [
  'champion',
  'stays',
  'promoted',
  'relegated',
  'barrage_won',
  'barrage_lost',
  /** Its barrage has no result yet. */
  'barrage_pending',
  /** A skipped barrage left to staff (`barrage_skipped: 'staff'`). */
  'staff',
  /** A shared rank across a place that matters. */
  'tie',
  'left',
] as const;
export type MoveOutcome = (typeof MOVE_OUTCOMES)[number];

export interface TeamMove {
  team: number;
  /** The division it played in. */
  from: number;
  /** The division whose place it takes next season, by this season's id; null: none yet. */
  to: number | null;
  outcome: MoveOutcome;
}

export const BARRAGE_STATES = ['pending', 'played', 'skipped', 'walkover', 'tie'] as const;
export type BarrageState = (typeof BARRAGE_STATES)[number];

export interface PlannedBarrage {
  /** `team` null: the place is shared by tied teams, or the division is too small to have it. */
  upper: { division: number; team: number | null };
  lower: { division: number; team: number | null };
  state: BarrageState;
}

export interface MovesTie {
  division: number;
  teams: number[];
  /** First and last place the tied teams cover. */
  places: [number, number];
}

export interface SeasonMovesPlan {
  ok: true;
  /** One per team, in division then table order. */
  moves: TeamMove[];
  barrages: PlannedBarrage[];
  ties: MovesTie[];
  /** The teams each division has next season, as far as known. */
  next: { division: number; teams: number[] }[];
}

export type SeasonMovesError = { kind: 'shared_level'; level: number };

export function planSeasonMoves(
  input: SeasonMovesInput,
): SeasonMovesPlan | { ok: false; error: SeasonMovesError } {
  const divisions = [...input.divisions].sort((a, b) => a.level - b.level);
  for (let index = 1; index < divisions.length; index++) {
    const level = divisions[index]?.level;
    if (level !== undefined && level === divisions[index - 1]?.level) {
      return { ok: false, error: { kind: 'shared_level', level } };
    }
  }

  const moves = new Map<number, TeamMove>();
  const ties: MovesTie[] = [];
  const tied = new Set<number>();
  /** Each division's rows by the zone of their place. */
  const zoned: Map<StandingsZoneKind, MovesRow[]>[] = [];

  divisions.forEach((division, index) => {
    const upper = divisions[index - 1];
    const lower = divisions[index + 1];
    const zones = divisionZones(input.rules, {
      size: division.rows.length,
      hasUpper: upper !== undefined,
      hasLower: lower !== undefined,
    });
    const zoneOf = (row: MovesRow) => zoneAt(zones, division.rows.indexOf(row) + 1);

    for (const tie of sharedRanks(division.rows)) {
      if (new Set(tie.map(zoneOf)).size === 1) continue;
      const places = tie.map((row) => division.rows.indexOf(row) + 1);
      ties.push({
        division: division.id,
        teams: tie.map((row) => row.team),
        places: [Math.min(...places), Math.max(...places)],
      });
      for (const row of tie) tied.add(row.team);
    }

    const byZone = new Map<StandingsZoneKind, MovesRow[]>();
    zoned.push(byZone);
    for (const row of division.rows) {
      const zone = zoneOf(row);
      if (zone !== null) byZone.set(zone, [...(byZone.get(zone) ?? []), row]);
      const move = (to: number | null, outcome: MoveOutcome): TeamMove => ({
        team: row.team,
        from: division.id,
        to,
        outcome,
      });
      if (row.gone) moves.set(row.team, move(null, 'left'));
      else if (tied.has(row.team)) moves.set(row.team, move(null, 'tie'));
      else if (zone === 'champion') moves.set(row.team, move(division.id, 'champion'));
      else if (zone === 'promotion' && upper) moves.set(row.team, move(upper.id, 'promoted'));
      else if (zone === 'relegation' && lower) moves.set(row.team, move(lower.id, 'relegated'));
      // A barrage team's move is set with its barrage, below.
      else moves.set(row.team, move(division.id, 'stays'));
    }
  });

  const barrages: PlannedBarrage[] = [];
  divisions.forEach((upper, index) => {
    const lower = divisions[index + 1];
    if (!lower) return;
    const ups = zoned[index]?.get('barrage_relegation') ?? [];
    // With more than one barrage, the higher upper team meets the lower division's lower team,
    // as in a seeded bracket. Not a league rule yet: LFR plays one barrage.
    const downs = [...(zoned[index + 1]?.get('barrage_promotion') ?? [])].reverse();
    const count = Math.max(ups.length, downs.length);
    for (let pair = 0; pair < count; pair++) {
      const up = ups[pair];
      const down = downs[pair];
      const set = (row: MovesRow | undefined, to: number | null, outcome: MoveOutcome) => {
        if (row && !row.gone && !tied.has(row.team)) {
          moves.set(row.team, {
            team: row.team,
            from: row === up ? upper.id : lower.id,
            to,
            outcome,
          });
        }
      };
      const seat = (row: MovesRow | undefined) => (row && !tied.has(row.team) ? row.team : null);
      const state = barrageState(input, up, down, tied);
      barrages.push({
        upper: { division: upper.id, team: seat(up) },
        lower: { division: lower.id, team: seat(down) },
        state,
      });

      if (state === 'tie') {
        set(up, null, 'barrage_pending');
        set(down, null, 'barrage_pending');
      } else if (state === 'walkover') {
        // Only the team still there plays on: it takes the upper place.
        set(up, upper.id, 'barrage_won');
        set(down, upper.id, 'barrage_won');
      } else if (state === 'skipped') {
        const rule = input.rules.barrage_skipped;
        if (rule === 'upper_stays') {
          set(up, upper.id, 'stays');
          set(down, lower.id, 'stays');
        } else if (rule === 'lower_goes_up') {
          set(up, lower.id, 'relegated');
          set(down, upper.id, 'promoted');
        } else {
          set(up, null, 'staff');
          set(down, null, 'staff');
        }
      } else if (state === 'played') {
        const upWon = input.results.some(
          (result) => result.winner === up?.team && result.loser === down?.team,
        );
        set(up, upWon ? upper.id : lower.id, upWon ? 'barrage_won' : 'barrage_lost');
        set(down, upWon ? lower.id : upper.id, upWon ? 'barrage_lost' : 'barrage_won');
      } else {
        set(up, null, 'barrage_pending');
        set(down, null, 'barrage_pending');
      }
    }
  });

  const ordered = divisions.flatMap((division) =>
    division.rows.flatMap((row) => moves.get(row.team) ?? []),
  );
  const next = divisions.map((division) => ({
    division: division.id,
    teams: ordered.filter((move) => move.to === division.id).map((move) => move.team),
  }));
  return { ok: true, moves: ordered, barrages, ties, next };
}

/** Groups of two or more teams still in the league that share a rank. */
function sharedRanks(rows: readonly MovesRow[]): MovesRow[][] {
  const groups = new Map<number, MovesRow[]>();
  for (const row of rows) {
    if (row.gone || !row.shared) continue;
    groups.set(row.rank, [...(groups.get(row.rank) ?? []), row]);
  }
  return [...groups.values()].filter((group) => group.length > 1);
}

function barrageState(
  input: SeasonMovesInput,
  up: MovesRow | undefined,
  down: MovesRow | undefined,
  tied: ReadonlySet<number>,
): BarrageState {
  if ((up && tied.has(up.team)) || (down && tied.has(down.team))) return 'tie';
  const present = (row: MovesRow | undefined): row is MovesRow => row !== undefined && !row.gone;
  if (!present(up) || !present(down)) return 'walkover';
  if (input.barrages === 'skipped') return 'skipped';
  const played = input.results.some(
    (result) =>
      (result.winner === up.team && result.loser === down.team) ||
      (result.winner === down.team && result.loser === up.team),
  );
  return played ? 'played' : 'pending';
}
