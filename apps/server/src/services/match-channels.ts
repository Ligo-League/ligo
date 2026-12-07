import {
  matchChannelKey,
  matchChannelPlan,
  nodeRound,
  singleElimination,
  stageConfigSchema,
  type ChannelMatch,
  type DiscordSettings,
  type MatchChannelPlan,
} from '@ligo/core';
import { listLeagueMatches, schema, type Db } from '@ligo/db';
import { and, eq, inArray, ne } from 'drizzle-orm';
import { t, type Locale } from '../i18n/index.ts';
import { isCupMatch } from './cup-rules.ts';
import { teamRoleKey } from './team-roles.ts';

// Match channels (phase 4; design doc section 6, "Match channel lifecycle"): the competition's
// matches as `@ligo/core` matchChannelPlan takes them. A match counts from `validated_at`, which a
// validation, a forfeit and an annulment all set.

const { competition, discordObject, division, match, org, season, stage, stageEntry } = schema;
type Reader = Pick<Db, 'select'>;

const COUNTED = new Set(['validated', 'forfeit', 'void']);

export interface MatchChannelTarget {
  competitionId: number;
  guildId: string;
  staffRoleId: string;
  settings: DiscordSettings;
  /** The team role keys the server should hold: a team without one gets no overwrite. */
  teamRoleKeys: ReadonlySet<string>;
  botUserId: string | null;
  /** The roles the league adds to every match channel (M-60). */
  extraRoleIds: readonly string[];
  now: number;
}

/**
 * A cup round's short name for Discord (`{round}`), counted from the final; a first round with
 * byes is the preliminary round, as on the bracket page.
 */
export function cupRoundLabel(
  locale: Locale,
  round: number,
  bracket: { rounds: number; firstRoundMatches: number },
): string {
  const name = cupRoundName(round, bracket);
  return name.key === 'ofN'
    ? t(locale, 'discord.cup.round.ofN', { teams: name.teams })
    : t(locale, `discord.cup.round.${name.key}`);
}

/**
 * Which name a cup round has, counted from the final; a first round with byes is the
 * preliminary round. `teams` is how many teams the round starts with, for the rounds with no
 * name of their own.
 */
export function cupRoundName(
  round: number,
  bracket: { rounds: number; firstRoundMatches: number },
): {
  key: 'preliminary' | 'final' | 'semi' | 'quarter' | 'eighth' | 'sixteenth' | 'ofN';
  teams: number;
} {
  const fromEnd = bracket.rounds - round;
  const teams = 2 ** (fromEnd + 1);
  if (round === 1 && bracket.firstRoundMatches < 2 ** (bracket.rounds - 1))
    return { key: 'preliminary', teams };
  const keys = ['final', 'semi', 'quarter', 'eighth', 'sixteenth'] as const;
  return { key: keys[fromEnd] ?? 'ofN', teams };
}

/** Each cup stage's bracket shape, from its number of entries. */
export function cupBrackets(db: Reader, stageIds: readonly number[]) {
  const counts = new Map<number, number>();
  if (stageIds.length > 0)
    for (const row of db
      .select({ stageId: stageEntry.stageId })
      .from(stageEntry)
      .where(inArray(stageEntry.stageId, [...stageIds]))
      .all())
      counts.set(row.stageId, (counts.get(row.stageId) ?? 0) + 1);
  const brackets = new Map<number, { rounds: number; firstRoundMatches: number }>();
  for (const [stageId, count] of counts) {
    const built = singleElimination(count);
    if (built.ok)
      brackets.set(stageId, {
        rounds: built.rounds,
        firstRoundMatches: built.matches.filter((node) => node.round === 1).length,
      });
  }
  return brackets;
}

/** The language of the competition's organisation, which names what Ligo makes in its server. */
function localeOf(db: Reader, competitionId: number): Locale {
  return (
    db
      .select({ locale: org.locale })
      .from(competition)
      .innerJoin(org, eq(competition.orgId, org.id))
      .where(eq(competition.id, competitionId))
      .get()?.locale ?? 'fr'
  );
}

/**
 * The competition's matches that may have a channel, in seasons not closed yet: league matches
 * with a division and a week, and cup matches whose two teams are known (`listLeagueMatches`
 * leaves the others out).
 */
export function channelMatches(db: Reader, competitionId: number): ChannelMatch[] {
  const seasons = db
    .select({ id: season.id })
    .from(season)
    .where(and(eq(season.competitionId, competitionId), ne(season.status, 'closed')))
    .all();
  const found = seasons.flatMap((row) => listLeagueMatches(db, { seasonId: row.id }));
  const ids = found.map((entry) => entry.id);
  if (ids.length === 0) return [];
  const rows = new Map(
    db
      .select({ id: match.id, validatedAt: match.validatedAt, config: stage.configJson })
      .from(match)
      .innerJoin(stage, eq(match.stageId, stage.id))
      .where(inArray(match.id, ids))
      .all()
      .map((row) => [row.id, row]),
  );
  const divisionIds = [
    ...new Set(found.flatMap((entry) => (entry.division ? [entry.division.id] : []))),
  ];
  const staffRoles = new Map(
    divisionIds.length === 0
      ? []
      : db
          .select({ id: division.id, staffRoleId: division.staffRoleId })
          .from(division)
          .where(inArray(division.id, divisionIds))
          .all()
          .map((row) => [row.id, row.staffRoleId]),
  );
  const brackets = cupBrackets(db, [
    ...new Set(found.filter((entry) => isCupMatch(entry)).map((entry) => entry.stageId)),
  ]);
  const locale = brackets.size > 0 ? localeOf(db, competitionId) : 'fr';
  return found.flatMap((entry): ChannelMatch[] => {
    const row = rows.get(entry.id);
    if (!row) return [];
    const countedAt = COUNTED.has(entry.status) ? (row.validatedAt ?? 0) : null;
    const a = { tag: entry.a.tag, roleKey: teamRoleKey(entry.a.teamId) };
    const b = { tag: entry.b.tag, roleKey: teamRoleKey(entry.b.teamId) };
    if (isCupMatch(entry)) {
      const round = nodeRound(entry.bracketNode);
      const bracket = brackets.get(entry.stageId);
      if (round === null || !bracket) return [];
      const roundLabel = cupRoundLabel(locale, round, bracket);
      return [
        { id: entry.id, cup: { stageId: entry.stageId, round, roundLabel }, countedAt, a, b },
      ];
    }
    if (!entry.division || entry.week === null) return [];
    const { week } = entry;
    const opened = stageConfigSchema.parse(row.config).opened_weeks;
    return [
      {
        id: entry.id,
        division: {
          id: entry.division.id,
          prefix: entry.division.categoryPrefix,
          staffRoleId: staffRoles.get(entry.division.id) ?? null,
        },
        week,
        windowStart: entry.window.start,
        // An old annulment has no time: its channel, if any, is archived at once.
        countedAt,
        openEarly: opened.includes(week),
        a,
        b,
      },
    ];
  });
}

/** The match channels and their categories the competition's server should hold now. */
export function desiredMatchChannels(db: Reader, target: MatchChannelTarget): MatchChannelPlan {
  const existing = new Set(
    db
      .select({ key: discordObject.key })
      .from(discordObject)
      .where(
        and(eq(discordObject.guildId, target.guildId), eq(discordObject.kind, 'match_channel')),
      )
      .all()
      .map((row) => row.key),
  );
  // A role linked to a team since it was added keeps the team's overwrite: Discord takes one
  // overwrite per role.
  const teamRoleIds = new Set(
    db
      .select({ id: discordObject.discordId })
      .from(discordObject)
      .where(and(eq(discordObject.guildId, target.guildId), eq(discordObject.kind, 'team_role')))
      .all()
      .map((row) => row.id),
  );
  const matches = channelMatches(db, target.competitionId).map((entry): ChannelMatch => ({
    ...entry,
    a: { ...entry.a, roleKey: keep(entry.a.roleKey, target.teamRoleKeys) },
    b: { ...entry.b, roleKey: keep(entry.b.roleKey, target.teamRoleKeys) },
  }));
  return matchChannelPlan(matches, {
    settings: target.settings,
    everyoneId: target.guildId,
    staffRoleId: target.staffRoleId,
    botUserId: target.botUserId,
    extraRoleIds: target.extraRoleIds.filter((id) => !teamRoleIds.has(id)),
    existing,
    now: target.now,
  });
}

const keep = (key: string | null, keys: ReadonlySet<string>) =>
  key !== null && keys.has(key) ? key : null;

/** The match's own channel in a server, when Ligo made one there; null otherwise. */
export function matchChannelIn(db: Reader, guildId: string, matchId: number): string | null {
  return (
    db
      .select({ id: discordObject.discordId })
      .from(discordObject)
      .where(
        and(
          eq(discordObject.guildId, guildId),
          eq(discordObject.kind, 'match_channel'),
          eq(discordObject.key, matchChannelKey(matchId)),
        ),
      )
      .get()?.id ?? null
  );
}

/** The match's own channel in its competition's server, when it has one. */
export function matchChannelOf(db: Reader, matchId: number): string | null {
  const row = db
    .select({ guildId: schema.leagueGuild.guildId })
    .from(match)
    .innerJoin(stage, eq(match.stageId, stage.id))
    .innerJoin(season, eq(stage.seasonId, season.id))
    .innerJoin(schema.leagueGuild, eq(schema.leagueGuild.competitionId, season.competitionId))
    .where(eq(match.id, matchId))
    .get();
  return row ? matchChannelIn(db, row.guildId, matchId) : null;
}

/**
 * Where a match's notifications go (design doc section 6, maintainer, 13 November 2026): its own
 * channel once it has one, so the two teams answer where only they and staff read; until then,
 * the league's schedule channel.
 */
export function matchPostChannel(
  db: Reader,
  guild: { guildId: string; scheduleChannelId: string | null },
  matchId: number,
): string | null {
  return matchChannelIn(db, guild.guildId, matchId) ?? guild.scheduleChannelId;
}
