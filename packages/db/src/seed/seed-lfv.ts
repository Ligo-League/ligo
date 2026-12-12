import {
  rulesetSchema,
  schedulingSchema,
  seasonSettingsSchema,
  slugify,
  type PointsSettings,
  type TiebreakSettings,
} from '@ligo/core';
import { VALORANT_GAME_SCORE, VALORANT_VETO_FORMATS } from '@ligo/titles';
import { and, eq, inArray } from 'drizzle-orm';
import type { Db } from '../client.ts';
import { auditLog, club, competition, division, org, season, slot, team } from '../schema/index.ts';
import type { MatchSeedTarget } from './seed-matches.ts';
import type { TeamRow } from './parse-teams-csv.ts';

// LFV, the Ligue Française Valorant, on Ligo during its Season 2 (design doc section 12, O-42;
// maintainer, 12 and 13 December 2026). Loaded once into MLB Group, as LFR's Season 3 was: its
// teams from `fixtures/lfv-s2-teams.csv`, its schedule and the results played before Ligo from
// `fixtures/lfv-s2-matches.csv` (`seedMatches`). It only creates what is missing: once loaded,
// LFV's manager changes everything on the website. Data, not rules: every value below is a
// setting staff can change.

const ORG_SLUG = 'mlb-group';
const TIME_ZONE = 'Europe/Paris';

/** As LFR's: 3 points a win, none for a loss. */
const POINTS: PointsSettings = {
  outcomes: { win: 3, loss: 0 },
  forfeit: { winner: 3, loser: 0, counts_as_played: true },
};
/** Points, then round difference, then a BO1 between the teams still tied (O-42). */
const TIEBREAK: TiebreakSettings = {
  criteria: ['points', 'diff'],
  unresolved_tie: 'tiebreak_match',
};

const COMPETITION = {
  title: 'valorant' as const,
  name: 'LFV',
  slug: 'lfv',
  participantMode: 'team' as const,
  // The opponent's confirmation validates a result; every player's MOSS file is sent on the
  // website, those of the announced lineup, since Valorant has no replay; the veto follows the
  // official Valorant circuit (O-42).
  rulesetJson: rulesetSchema.parse({
    result_validation: 'opponent',
    game_score: VALORANT_GAME_SCORE,
    veto: { formats: VALORANT_VETO_FORMATS },
    replays: { required: false },
    moss: { required: true, players_from: 'lineup' },
  }),
  pointsJson: POINTS,
  tiebreakJson: TIEBREAK,
  // A round a week, as the results played so far (maintainer, 13 December 2026).
  schedulingJson: schedulingSchema.parse({ rounds_per_week: 1, time_zone: TIME_ZONE }),
  statSchemaVersion: 1,
  themeJson: {},
};

const SEASON = {
  name: 'Saison 2',
  // Week 1 was played from Wednesday 2 December 2026; eight teams play seven weeks, one leg.
  startsOn: '2026-11-30',
  endsOn: '2027-01-17',
  status: 'active' as const,
  // A forfeit scores 13-9 for the team that receives it (+4, LFR's average difference until
  // LFV has its own) and 0-13 for the team that forfeits (O-42). The map pool is set by staff
  // on the season's page. A team joining late plays up to 3 matches a week this season (M-68).
  settingsJson: seasonSettingsSchema.parse({
    points: POINTS,
    tiebreak: TIEBREAK,
    forfeit_score: { winner: [13, 9], loser: [0, 13] },
    map_pool: [],
    late_entry: { max_per_week: 3 },
  }),
};

const DIVISION = { name: 'Ligue 1', kind: 'league' as const, level: 1, categoryPrefix: 'L1' };

export const LFV_DIVISION_NAMES = [DIVISION.name];

/**
 * The teams that left LFV before Ligo (maintainer, 13 December 2026): their places are withdrawn,
 * their matches kept, so another team may take one over before mid-season (M-68).
 */
export const LFV_WITHDRAWN = ['SNG', 'CRN'];

export interface LfvSummary {
  created: {
    competitions: number;
    seasons: number;
    divisions: number;
    clubs: number;
    teams: number;
    slots: number;
    withdrawn: number;
  };
  /** Where `seedMatches` loads the schedule. */
  target: MatchSeedTarget;
}

/** Loads LFV's competition, Season 2, its division and its teams, creating only what is missing. */
export function seedLfv(db: Db, teams: readonly TeamRow[], now: number): LfvSummary {
  return db.transaction((tx) => {
    const created = {
      competitions: 0,
      seasons: 0,
      divisions: 0,
      clubs: 0,
      teams: 0,
      slots: 0,
      withdrawn: 0,
    };
    const orgRow = tx.select().from(org).where(eq(org.slug, ORG_SLUG)).get();
    if (!orgRow) throw new Error(`The organisation "${ORG_SLUG}" does not exist`);
    const orgId = orgRow.id;

    let competitionRow = tx
      .select()
      .from(competition)
      .where(and(eq(competition.orgId, orgId), eq(competition.slug, COMPETITION.slug)))
      .get();
    if (!competitionRow) {
      competitionRow = tx
        .insert(competition)
        .values({ ...COMPETITION, orgId })
        .returning()
        .get();
      created.competitions += 1;
    }
    if (competitionRow.title !== 'valorant') {
      throw new Error(`"${COMPETITION.slug}" exists and is not a Valorant competition`);
    }

    let seasonRow = tx
      .select()
      .from(season)
      .where(and(eq(season.competitionId, competitionRow.id), eq(season.name, SEASON.name)))
      .get();
    if (!seasonRow) {
      seasonRow = tx
        .insert(season)
        .values({ ...SEASON, competitionId: competitionRow.id })
        .returning()
        .get();
      created.seasons += 1;
    }
    const seasonId = seasonRow.id;

    let divisionRow = tx
      .select()
      .from(division)
      .where(and(eq(division.seasonId, seasonId), eq(division.name, DIVISION.name)))
      .get();
    if (!divisionRow) {
      divisionRow = tx
        .insert(division)
        .values({ ...DIVISION, seasonId })
        .returning()
        .get();
      created.divisions += 1;
    }
    const divisionId = divisionRow.id;

    for (const entry of teams) {
      // A club of the same name is the team's: a club holds one roster per game.
      const clubName = entry.club ?? entry.name;
      const clubSlug = slugify(clubName);
      if (!clubSlug.ok) throw new Error(`Club "${clubName}" has no letter or digit for its URL`);
      let clubRow = tx
        .select()
        .from(club)
        .where(and(eq(club.orgId, orgId), eq(club.slug, clubSlug.slug)))
        .get();
      if (!clubRow) {
        clubRow = tx
          .insert(club)
          .values({
            orgId,
            name: clubName,
            slug: clubSlug.slug,
            city: entry.city,
            colorsJson: entry.colors,
            logoKey: null,
            socialsJson: [],
          })
          .returning()
          .get();
        created.clubs += 1;
      }

      let teamRow = tx
        .select()
        .from(team)
        .where(and(eq(team.orgId, orgId), eq(team.title, 'valorant'), eq(team.tag, entry.tag)))
        .get();
      if (!teamRow) {
        // Team addresses are the organisation's, whatever the game: an R6 roster may have it.
        const taken = tx
          .select({ id: team.id })
          .from(team)
          .where(and(eq(team.orgId, orgId), eq(team.slug, entry.slug)))
          .get();
        teamRow = tx
          .insert(team)
          .values({
            orgId,
            clubId: clubRow.id,
            title: 'valorant',
            name: entry.name,
            tag: entry.tag,
            slug: taken ? `${entry.slug}-valorant` : entry.slug,
            colorsJson: null,
            logoKey: null,
          })
          .returning()
          .get();
        created.teams += 1;
      }

      let slotRow = tx
        .select()
        .from(slot)
        .where(and(eq(slot.teamId, teamRow.id), inArray(slot.divisionId, [divisionId])))
        .get();
      if (!slotRow) {
        slotRow = tx.insert(slot).values({ divisionId, teamId: teamRow.id }).returning().get();
        created.slots += 1;
      }
      if (LFV_WITHDRAWN.includes(entry.tag) && slotRow.status === 'active') {
        tx.update(slot).set({ status: 'withdrawn' }).where(eq(slot.id, slotRow.id)).run();
        created.withdrawn += 1;
      }
    }

    if (Object.values(created).some((n) => n > 0)) {
      tx.insert(auditLog)
        .values({
          actorKind: 'system',
          action: 'seed.lfv',
          entity: 'season',
          entityId: String(seasonId),
          afterJson: { created },
          at: now,
        })
        .run();
    }
    return {
      created,
      target: {
        season: { id: seasonId, startsOn: seasonRow.startsOn },
        timeZone: TIME_ZONE,
        action: 'seed.lfv.matches',
      },
    };
  });
}
