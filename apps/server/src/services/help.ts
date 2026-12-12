import type { RulesetSettings } from '@ligo/core';
import { findGuildLeague, schema, type Db } from '@ligo/db';
import { and, asc, desc, eq, inArray } from 'drizzle-orm';
import { TITLES, type Title } from '@ligo/titles';
import { competitionPath } from './paths.ts';
import { requireStaff, type Actor } from './permissions.ts';

/** What `/help` needs to explain the commands as this league runs them. */
export interface HelpFacts {
  /** Staff commands are listed in the overview for staff only; teams don't need them. */
  staff: boolean;
  /** How a reported result is validated; null on a server linked to no league. */
  validation: RulesetSettings['result_validation'] | null;
}

export function helpFacts(
  db: Pick<Db, 'select'>,
  actor: Pick<Actor, 'guildId' | 'memberRoleIds'>,
): HelpFacts {
  const league = actor.guildId === null ? undefined : findGuildLeague(db, actor.guildId);
  if (!league) return { staff: false, validation: null };
  return {
    // The same check as every staff action, so the overview lists what this member can use.
    staff: requireStaff(db, actor).ok,
    validation: league.competition.rulesetJson.result_validation,
  };
}

/**
 * A league's rules as `/help` states them (M-58): read from its settings, so the page never says
 * what the league does not do.
 */
export interface HelpLeague {
  name: string;
  /** Its game: the page lists leagues game by game. */
  title: Title;
  /** Its address, `/:org/:comp`, for its rulebook. */
  path: string;
  season: string;
  /** The season plays its cup now, whose rounds have their own deadlines. */
  cup: boolean;
  /** Its Discord server's public invitation, where its staff answer. */
  inviteUrl: string | null;
  validation: RulesetSettings['result_validation'];
  starters: number;
  subsMax: number;
  managersMax: number;
  coachesMax: number;
  /** Whether adding a manager or a coach waits for staff, or applies at once. */
  officialsApproved: RulesetSettings['requests']['approval']['team_member_add'];
  mercato: RulesetSettings['mercato']['mode'];
  timeZone: string;
  extensionWeeks: number;
  autoSlot: { weekday: number; time: string } | null;
  pointsPerWin: number;
  /** The rounds of a forfeit, the winner's first. */
  forfeit: readonly [number, number];
  statsConsent: boolean;
  moss: boolean;
  /** Null when the league does not require replays. */
  replays: { deadlineHours: number } | null;
  /** Minutes before the match from which veto steps are timed; null: from the start (M-59). */
  vetoTimerMinutes: number | null;
}

const STATUS_ORDER = ['active', 'cup', 'registration'] as const;

/**
 * Every league linked to a Discord server, with the season it plays now, or else the one taking
 * registrations; a league whose seasons are all closed has nothing to explain.
 */
export function helpLeagues(db: Pick<Db, 'select'>): HelpLeague[] {
  const { competition, leagueGuild, org, season } = schema;
  const leagues = db
    .select({ competition, orgSlug: org.slug, inviteUrl: leagueGuild.inviteUrl })
    .from(leagueGuild)
    .innerJoin(competition, eq(leagueGuild.competitionId, competition.id))
    .innerJoin(org, eq(competition.orgId, org.id))
    .orderBy(asc(competition.name))
    .all();
  // Game by game in Ligo's order, by name within a game.
  const gameOrder = (title: Title) => TITLES.indexOf(title);
  leagues.sort((a, b) => gameOrder(a.competition.title) - gameOrder(b.competition.title));
  return leagues.flatMap(({ competition: row, orgSlug, inviteUrl }) => {
    const seasons = db
      .select()
      .from(season)
      .where(and(eq(season.competitionId, row.id), inArray(season.status, [...STATUS_ORDER])))
      .orderBy(desc(season.startsOn), desc(season.id))
      .all();
    const current = STATUS_ORDER.map((status) => seasons.find((s) => s.status === status)).find(
      (found) => found !== undefined,
    );
    if (!current) return [];
    const ruleset = row.rulesetJson;
    const settings = current.settingsJson;
    return [
      {
        name: row.name,
        title: row.title,
        path: competitionPath(orgSlug, row.slug),
        season: current.name,
        cup: current.status === 'cup',
        inviteUrl,
        validation: ruleset.result_validation,
        starters: ruleset.registration.starters,
        subsMax: ruleset.registration.subs_max,
        managersMax: ruleset.team_roles.managers_max,
        coachesMax: ruleset.team_roles.coaches_max,
        officialsApproved: ruleset.requests.approval.team_member_add,
        mercato: ruleset.mercato.mode,
        timeZone: row.schedulingJson.time_zone,
        extensionWeeks: row.schedulingJson.extension_weeks,
        autoSlot: row.schedulingJson.auto_slot ?? null,
        pointsPerWin: settings.points.outcomes.win,
        forfeit: settings.forfeit_score.winner,
        statsConsent: ruleset.registration.stats_consent_required,
        moss: ruleset.moss.required,
        replays: ruleset.replays.required
          ? { deadlineHours: ruleset.replays.deadline_hours }
          : null,
        vetoTimerMinutes: ruleset.veto.timer_minutes_before,
      },
    ];
  });
}
