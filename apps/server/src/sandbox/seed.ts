import { singleElimination } from '@ligo/core';
import { listLeagueMatches, schema, type Db, type LeagueMatch } from '@ligo/db';
import { linkGuild, seedLfr, seedMatches, type TeamRow } from '@ligo/db/testing';
import { eq, inArray } from 'drizzle-orm';
import { createCup } from '../services/cup.ts';
import { recordForfeit } from '../services/forfeits.ts';
import type { Actor } from '../services/permissions.ts';
import { ensurePlayer } from '../services/players.ts';
import { recordResult } from '../services/results.ts';

// `pnpm sandbox`'s league (maintainer, 11 December 2026): made-up teams under LFR's rules, to try
// sending replays and to draw a cup's bracket, in a database of its own.

const SANDBOX_GUILD = '100000000000000001';
const STAFF_ROLE = '100000000000000002';
export const SANDBOX_PATH = '/ligo-test/test/saison-test';

/** Who the sandbox's login page offers to be; the IDs are nobody's on Discord. */
export const SANDBOX_USERS = {
  staff: { id: '100000000000000010', displayName: 'Staff Test' },
  a: { id: '100000000000000011', displayName: 'Capitaine Alpha' },
  b: { id: '100000000000000012', displayName: 'Capitaine Bravo' },
} as const;

/** In seed order: the first two are the captains' teams. */
const NAMES =
  'Alpha Bravo Cobalt Delta Ember Falcon Ghost Havoc Ion Jaguar Kraken Lynx Mirage Nebula Onyx Phantom Quartz Raptor Sable Titan Umbra Viper Wraith Xenon Yonder Zenith Anvil Blaze Cipher Dusk Echo Frost'.split(
    ' ',
  );
const COLORS = ['#14306B', '#C22B2B', '#17803D', '#E08A2C', '#5B2A86', '#0B6E75', '#80868C'];

const TEAMS: TeamRow[] = NAMES.map((name, index) => ({
  division: index % 2 === 0 ? 'Ligue 1' : 'Ligue 2',
  name,
  tag: name.slice(0, 4).toUpperCase(),
  slug: name.toLowerCase(),
  city: null,
  colors: [COLORS[index % COLORS.length] ?? '#14306B', '#FFFFFF'],
}));
// The two captains' teams meet in the league, so they share a division.
TEAMS[1] = { ...(TEAMS[1] as TeamRow), division: 'Ligue 1' };

const DAY = 86_400_000;
const MAPS = [
  { a: 7, b: 4 },
  { a: 5, b: 7 },
  { a: 8, b: 6 },
];

/** Fills a migrated, empty database, all of it or nothing. Everything is dated around `now`. */
export function seedSandbox(db: Db, now: number): void {
  // The services called ask for a `Db`; inside a transaction, theirs become savepoints.
  db.transaction((tx) => {
    fill(tx as unknown as Db, now);
  });
}

function fill(db: Db, now: number): void {
  // Calendar dates in UTC are enough for made-up matches.
  const day = (offset: number) => new Date(now + offset * DAY).toISOString().slice(0, 10);
  const sinceMonday = (new Date(now).getUTCDay() + 6) % 7;

  seedLfr(db, TEAMS, now);
  db.update(schema.season)
    .set({ startsOn: day(-sinceMonday - 14), endsOn: day(60) })
    .run();
  // Several matches between the two captains: a replay file counts for one match only.
  seedMatches(
    db,
    [3, 4, 5, 6].map((week) => ({
      division: 'Ligue 1',
      week,
      teamA: 'ALPH',
      teamB: 'BRAV',
      result: { kind: 'none' as const },
    })),
    now,
  );
  // Set for now, so that the uploader ticks a lobby played today.
  db.update(schema.match).set({ scheduledAt: now }).run();
  linkGuild(db, { guildId: SANDBOX_GUILD, staffRoleId: STAFF_ROLE }, now);

  const staff = user(db, 'staff', now);
  db.update(schema.org).set({ ownerDiscordUserId: SANDBOX_USERS.staff.id }).run();
  rules(db, { replays: false });
  roster(db, 'ALPH', user(db, 'a', now), now);
  roster(db, 'BRAV', user(db, 'b', now), now);
  cup(db, staff, day, now);

  // Last: until here the seed functions look for LFR by its name.
  db.update(schema.org).set({ name: 'Ligo Test', slug: 'ligo-test' }).run();
  db.update(schema.competition).set({ name: 'Ligue de test', slug: 'test' }).run();
  db.update(schema.season).set({ name: 'Saison test' }).run();
  rules(db, { replays: true });
}

function user(db: Db, who: keyof typeof SANDBOX_USERS, now: number): number {
  const { id, displayName } = SANDBOX_USERS[who];
  const orgId = db.select({ id: schema.org.id }).from(schema.org).get()?.id ?? 0;
  return ensurePlayer(db, { orgId, discordUserId: id, displayName }, now).id;
}

/** LFR's rules, without the MOSS files; its replays only once the made-up results are in. */
function rules(db: Db, on: { replays: boolean }): void {
  const row = db.select().from(schema.competition).get();
  if (!row) throw new Error('seedLfr created no competition');
  const { rulesetJson: ruleset } = row;
  db.update(schema.competition)
    .set({
      rulesetJson: {
        ...ruleset,
        moss: { ...ruleset.moss, required: false },
        replays: { ...ruleset.replays, required: on.replays },
      },
    })
    .run();
}

/** The captain and four players, whose Ubisoft accounts Ligo does not know yet, as in LFR. */
function roster(db: Db, tag: string, captainId: number, now: number): void {
  const team = db.select().from(schema.team).where(eq(schema.team.tag, tag)).get();
  const season = db.select().from(schema.season).get();
  if (!team || !season) throw new Error(`The sandbox has no team ${tag}`);
  const others = [2, 3, 4, 5].map(
    (n) =>
      db
        .insert(schema.player)
        .values({
          orgId: team.orgId,
          slug: `${team.slug}-${String(n)}`,
          displayName: `${team.name} ${String(n)}`,
          createdAt: now,
        })
        .returning({ id: schema.player.id })
        .get().id,
  );
  const playerIds = [captainId, ...others];
  db.update(schema.player)
    .set({ statsConsentAt: now })
    .where(inArray(schema.player.id, playerIds))
    .run();
  for (const playerId of playerIds) {
    db.insert(schema.rosterPlayer).values({ teamId: team.id, playerId, joinedAt: now }).run();
    db.insert(schema.rosterEntry)
      .values({
        seasonId: season.id,
        teamId: team.id,
        playerId,
        role: 'player',
        captain: playerId === captainId,
        // From the season's start, so that every match finds them.
        validFrom: 0,
      })
      .run();
  }
}

/** A 32-team cup in its round of 16: the captains' matches and two others are still to play. */
function cup(db: Db, staffId: number, day: (offset: number) => string, now: number): void {
  const season = db.select().from(schema.season).get();
  const slots = db
    .select({ id: schema.slot.id, tag: schema.team.tag })
    .from(schema.slot)
    .innerJoin(schema.team, eq(schema.slot.teamId, schema.team.id))
    .all();
  const seeds = TEAMS.map((team) => ({
    slotId: slots.find((slot) => slot.tag === team.tag)?.id ?? 0,
  }));
  const created = createCup(
    db,
    { discordUserId: SANDBOX_USERS.staff.id, playerId: staffId },
    { orgSlug: 'mlb-group', compSlug: 'lfr', seasonId: season?.id ?? 0, staffIds: [] },
    {
      seeds,
      rounds: [
        { best_of: 1, starts_on: day(-7), ends_on: day(-3) },
        { best_of: 3, starts_on: day(-2), ends_on: day(3) },
        { best_of: 3, starts_on: day(4), ends_on: day(6) },
        { best_of: 3, starts_on: day(7), ends_on: day(9) },
        { best_of: 5, starts_on: day(11), ends_on: day(11), fixed_time: '20:00' },
      ],
    },
    now,
  );
  if (!created.ok) throw new Error(`The sandbox's cup: ${created.error}`);

  const actor: Actor = {
    guildId: SANDBOX_GUILD,
    user: SANDBOX_USERS.staff,
    memberRoleIds: [STAFF_ROLE],
  };
  const matchAt = (node: string): LeagueMatch => {
    const row = db.select().from(schema.match).where(eq(schema.match.bracketNode, node)).get();
    const [found] = row ? listLeagueMatches(db, { matchId: row.id }) : [];
    if (!found) throw new Error(`The sandbox's cup has no match ${node}`);
    return found;
  };
  const check = (reply: { ok: true } | { ok: false; error: string }) => {
    if (!reply.ok) throw new Error(`The sandbox's cup: ${reply.error}`);
  };
  const bracket = singleElimination(seeds.length);
  const nodes = bracket.ok ? bracket.matches : [];

  for (const { node, position } of nodes.filter((match) => match.round === 1)) {
    const { id: matchId } = matchAt(node);
    if (position === 3) {
      check(
        recordForfeit(
          db,
          actor,
          { matchId, side: 'b', warningReason: () => '', exclusionReason: () => '' },
          now,
        ),
      );
      continue;
    }
    // An upset now and then, so that the bracket does not read like the seeds.
    const upset = position % 5 === 0;
    const scores = { scoreA: upset ? 5 : 7, scoreB: upset ? 7 : 3 };
    check(recordResult(db, actor, { matchId, ...scores }, now));
  }
  for (const { node, position } of nodes.filter((match) => match.round === 2)) {
    const found = matchAt(node);
    const captains = [found.a.tag, found.b.tag].some((tag) => tag === 'ALPH' || tag === 'BRAV');
    if (captains || position === 4 || position === 6) {
      db.update(schema.match)
        .set({ scheduledAt: now + position * 3 * 3_600_000 })
        .where(eq(schema.match.id, found.id))
        .run();
      continue;
    }
    check(recordResult(db, actor, { matchId: found.id, scoreA: 0, scoreB: 0, maps: MAPS }, now));
  }
}
