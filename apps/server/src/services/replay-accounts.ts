import { createHash } from 'node:crypto';
import { accountGroups, groupTeams, suggestLinks } from '@ligo/core';
import { enqueueJob, matchPlayers, schema, type Db, type LeagueMatch, type Tx } from '@ligo/db';
import { and, asc, eq, inArray, isNotNull, sql } from 'drizzle-orm';
import { z } from 'zod';

// The game accounts a match's replays show, and the players they belong to (M-64, maintainer,
// 10 December 2026). Few players declare their Ubisoft profileID, so replays are taken without
// it and staff, or the teams for their own players, say who each account is, once: every later
// replay then knows them. Only files the
// server has read again itself are used: a browser's JSON could put anyone's name on an account.

const { auditLog, competition, gameAccount, match, player, replayFile, stage } = schema;
const TITLE = 'r6';

type Side = 'a' | 'b';

/** A game account as the teams' pages name it: a hash, never the profile ID itself (M-42). */
export const accountKey = (account: string): string =>
  createHash('sha256').update(account.toLowerCase()).digest('hex');

const unitPlayers = z.object({
  players: z.array(
    z.object({
      account: z.string().nullable(),
      name: z.string(),
      side: z.union([z.literal(0), z.literal(1)]),
    }),
  ),
});

export interface ReplayAccount {
  account: string;
  /** Its name in the latest replay. */
  name: string;
  /** Accounts that played together have the same group. */
  group: 0 | 1;
  rounds: number;
  /**
   * The Ligo player it belongs to. `side`: theirs in this match, null for a player of neither.
   * `confirmed`: by staff; the player or their team says so otherwise.
   */
  linked: { playerId: number; name: string; side: Side | null; confirmed: boolean } | null;
  /** The player its name suggests. */
  suggested: number | null;
}

export interface ReplayAccounts {
  accounts: ReplayAccount[];
  /**
   * Each side's players with no confirmed account yet, who may be linked. `declared`: they gave
   * an account themselves, or their team did, which none of these replays shows.
   */
  players: Record<Side, { playerId: number; name: string; declared: boolean }[]>;
  /** Files the server has not read again yet: their accounts are not shown. */
  waiting: number;
}

type Reader = Pick<Db, 'select'>;

export function replayAccounts(db: Reader, found: LeagueMatch): ReplayAccounts {
  const files = db
    .select({ verified: replayFile.verified, parsed: replayFile.parsedJson })
    .from(replayFile)
    .where(and(eq(replayFile.matchId, found.id), eq(replayFile.title, TITLE)))
    .orderBy(asc(replayFile.id))
    .all();
  const seen = new Map<string, { name: string; rounds: number }>();
  const sides: [string[], string[]][] = [];
  for (const file of files) {
    const unit = unitPlayers.safeParse(file.parsed);
    if (file.verified !== 'verified' || !unit.success) continue;
    const own: [string[], string[]] = [[], []];
    for (const { account, name, side } of unit.data.players) {
      // A build that hides profile IDs names nobody: its players cannot be told apart.
      if (account === null) continue;
      own[side].push(account);
      seen.set(account, { name, rounds: (seen.get(account)?.rounds ?? 0) + 1 });
    }
    sides.push(own);
  }
  const groups = accountGroups(sides);

  const sideOf = matchPlayers(db, found);
  const listed = [...sideOf.keys()];
  const people =
    listed.length === 0
      ? []
      : db
          .select({
            playerId: player.id,
            name: player.displayName,
            gameName: gameAccount.displayName,
            account: gameAccount.externalId,
            verified: gameAccount.verified,
          })
          .from(player)
          .leftJoin(
            gameAccount,
            and(eq(gameAccount.playerId, player.id), eq(gameAccount.title, TITLE)),
          )
          .where(inArray(player.id, listed))
          .orderBy(asc(player.displayName))
          .all();
  const accounts = [...seen.keys()];
  const owners = new Map(
    accounts.length === 0
      ? []
      : db
          .select({
            account: gameAccount.externalId,
            playerId: player.id,
            name: player.displayName,
            confirmed: gameAccount.verified,
          })
          .from(gameAccount)
          .innerJoin(player, eq(gameAccount.playerId, player.id))
          .where(and(eq(gameAccount.title, TITLE), inArray(gameAccount.externalId, accounts)))
          .all()
          .map((row) => [row.account, row] as const),
  );
  // A player already known by one of these accounts, or confirmed by a replay, is nobody else's.
  const taken = new Set([...owners.values()].map((row) => row.playerId));
  const free = people.filter((row) => !taken.has(row.playerId) && row.verified !== true);
  const suggested = suggestLinks(
    accounts
      .filter((account) => !owners.has(account))
      .map((account) => ({ account, name: seen.get(account)?.name ?? '' })),
    free.map((row) => ({
      playerId: row.playerId,
      names: row.gameName === null ? [row.name] : [row.gameName, row.name],
    })),
  );
  const freeOf = (side: 'A' | 'B') =>
    free
      .filter((row) => sideOf.get(row.playerId) === side)
      .map(({ playerId, name, account }) => ({ playerId, name, declared: account !== null }));
  const sideOfPlayer = (playerId: number): Side | null => {
    const side = sideOf.get(playerId);
    return side === undefined ? null : side === 'A' ? 'a' : 'b';
  };

  return {
    accounts: [...seen.entries()]
      .map(([account, { name, rounds }]): ReplayAccount => {
        const owner = owners.get(account);
        return {
          account,
          name,
          group: groups.get(account) ?? 0,
          rounds,
          linked: owner
            ? {
                playerId: owner.playerId,
                name: owner.name,
                side: sideOfPlayer(owner.playerId),
                confirmed: owner.confirmed,
              }
            : null,
          suggested: suggested.get(account) ?? null,
        };
      })
      .sort((x, y) => x.group - y.group || x.name.localeCompare(y.name)),
    players: { a: freeOf('A'), b: freeOf('B') },
    waiting: files.filter((file) => file.verified === 'unverified').length,
  };
}

export interface AccountLink {
  account: string;
  playerId: number;
}

export type LinkError =
  /** No account was given a player. */
  | 'no_links'
  /** One player for two accounts. */
  | 'same_player'
  /** A team's players on both sides of the replays. */
  | 'two_teams'
  /** An account or a player that is no longer free: the page was out of date. */
  | 'wrong_status';

/** Says whose accounts these are. Everything is checked before anything is written. */
export function linkAccounts(
  tx: Tx,
  found: LeagueMatch,
  links: readonly AccountLink[],
  staffPlayerId: number,
  now: number,
): { ok: true } | { ok: false; error: LinkError } {
  if (links.length === 0) return { ok: false, error: 'no_links' };
  if (new Set(links.map((link) => link.playerId)).size < links.length) {
    return { ok: false, error: 'same_player' };
  }
  const state = replayAccounts(tx, found);
  const open = new Map(
    state.accounts.flatMap((row) => (row.linked === null ? [[row.account, row] as const] : [])),
  );
  const free = new Set([...state.players.a, ...state.players.b].map((row) => row.playerId));
  if (links.some((link) => !open.has(link.account) || !free.has(link.playerId))) {
    return { ok: false, error: 'wrong_status' };
  }
  writeLinks(tx, found, links, staffPlayerId, now, { by: 'staff', state });
  return { ok: true };
}

/** What a team sees of its match's accounts, to say who its own players are. */
export interface TeamAccounts {
  accounts: {
    /** `accountKey` of the account. */
    key: string;
    name: string;
    group: 0 | 1;
    rounds: number;
    /** The player already linked. */
    linked: string | null;
    suggested: number | null;
  }[];
  /** The team's players without an account yet. */
  players: { playerId: number; name: string }[];
  waiting: number;
}

/** The accounts of these sides, or of nobody yet: never those of a group known as the opponent. */
function ownAccounts(state: ReplayAccounts, sides: readonly Side[]): ReplayAccount[] {
  const teams = groupTeams(
    state.accounts.map((row) => ({ group: row.group, side: row.linked?.side ?? null })),
  );
  return state.accounts.filter((row) => {
    const team = teams[row.group];
    return team === null || sides.includes(team);
  });
}

/** A team fills in what is missing: an account already given is the player's own, or staff's. */
const missingPlayers = (state: ReplayAccounts, sides: readonly Side[]) =>
  sides.flatMap((side) => state.players[side].filter((row) => !row.declared));

/** The match's accounts for its teams (`sides`, the viewer's); null where only staff link them. */
export function teamAccounts(
  db: Reader,
  found: LeagueMatch,
  sides: readonly Side[],
): TeamAccounts | null {
  if (!teamsLink(db, found)) return null;
  const state = replayAccounts(db, found);
  const players = missingPlayers(state, sides).map(({ playerId, name }) => ({ playerId, name }));
  return {
    accounts: ownAccounts(state, sides).map((row) => ({
      key: accountKey(row.account),
      name: row.name,
      group: row.group,
      rounds: row.rounds,
      linked: row.linked?.name ?? null,
      suggested: players.some((entry) => entry.playerId === row.suggested) ? row.suggested : null,
    })),
    players,
    waiting: state.waiting,
  };
}

const teamsLink = (db: Reader, found: LeagueMatch): boolean =>
  db
    .select({ ruleset: competition.rulesetJson })
    .from(competition)
    .where(eq(competition.id, found.competitionId))
    .get()?.ruleset.replays.linked_by === 'teams';

/**
 * A team says which of its own players these accounts are (`replays.linked_by`). It is worth what
 * the player typing their profile ID is: not confirmed, so the player may still change it, and
 * staff undo it. `sides`: the ones the person acts for, read by the caller now.
 */
export function linkTeamAccounts(
  tx: Tx,
  found: LeagueMatch,
  sides: readonly Side[],
  wanted: readonly { key: string; playerId: number }[],
  playerId: number,
  now: number,
): { ok: true } | { ok: false; error: LinkError } {
  if (!teamsLink(tx, found)) return { ok: false, error: 'wrong_status' };
  if (wanted.length === 0) return { ok: false, error: 'no_links' };
  if (new Set(wanted.map((link) => link.playerId)).size < wanted.length) {
    return { ok: false, error: 'same_player' };
  }
  const state = replayAccounts(tx, found);
  const open = new Map(
    ownAccounts(state, sides).flatMap((row) =>
      row.linked === null ? [[accountKey(row.account), row] as const] : [],
    ),
  );
  const groups: Record<Side, Set<0 | 1>> = { a: new Set(), b: new Set() };
  const links: AccountLink[] = [];
  for (const link of wanted) {
    const row = open.get(link.key);
    const side = sides.find((entry) =>
      missingPlayers(state, [entry]).some((free) => free.playerId === link.playerId),
    );
    if (!row || !side) return { ok: false, error: 'wrong_status' };
    groups[side].add(row.group);
    links.push({ account: row.account, playerId: link.playerId });
  }
  // A team's players play together: one of them across is an opponent taken for a teammate.
  const both = groups.a.size > 0 && groups.b.size > 0 && [...groups.a].some((g) => groups.b.has(g));
  if (groups.a.size > 1 || groups.b.size > 1 || both) return { ok: false, error: 'two_teams' };
  writeLinks(tx, found, links, playerId, now, { by: 'team', state });
  return { ok: true };
}

function writeLinks(
  tx: Tx,
  found: LeagueMatch,
  links: readonly AccountLink[],
  byPlayerId: number,
  now: number,
  { by, state }: { by: 'staff' | 'team'; state: ReplayAccounts },
): void {
  // Staff's word is final: the player cannot change it on their page.
  const confirmed = by === 'staff' ? { verified: true } : {};
  const names = new Map(state.accounts.map((row) => [row.account, row.name]));
  for (const { account, playerId } of links) {
    const before = accountOf(tx, playerId);
    if (before) {
      tx.update(gameAccount)
        .set({ externalId: account, ...confirmed })
        .where(eq(gameAccount.id, before.id))
        .run();
    } else {
      // Their rank is still theirs to give on their own page.
      tx.insert(gameAccount)
        .values({
          playerId,
          title: TITLE,
          externalId: account,
          displayName: names.get(account) ?? '?',
          verified: false,
          ...confirmed,
        })
        .run();
    }
    audit(tx, 'player.account_link', playerId, byPlayerId, now, {
      before: before?.externalId ?? null,
      after: account,
      matchId: found.id,
      by,
    });
  }
  stitchAgain(
    tx,
    found,
    links.map((link) => link.account),
    now,
  );
}

/** Undoes a wrong link: the account is nobody's again, and its stats leave with the next stitch. */
export function unlinkAccount(
  tx: Tx,
  found: LeagueMatch,
  account: string,
  staffPlayerId: number,
  now: number,
): { ok: true } | { ok: false; error: LinkError } {
  const row = replayAccounts(tx, found).accounts.find((entry) => entry.account === account);
  if (!row?.linked) return { ok: false, error: 'wrong_status' };
  const { playerId } = row.linked;
  tx.update(gameAccount)
    .set({ externalId: null, verified: false })
    .where(
      and(
        eq(gameAccount.playerId, playerId),
        eq(gameAccount.title, TITLE),
        isNotNull(gameAccount.externalId),
      ),
    )
    .run();
  audit(tx, 'player.account_unlink', playerId, staffPlayerId, now, {
    before: account,
    after: null,
    matchId: found.id,
    by: 'staff',
  });
  stitchAgain(tx, found, [account], now);
  return { ok: true };
}

function accountOf(tx: Tx, playerId: number) {
  return tx
    .select()
    .from(gameAccount)
    .where(and(eq(gameAccount.playerId, playerId), eq(gameAccount.title, TITLE)))
    .get();
}

function audit(
  tx: Tx,
  action: string,
  playerId: number,
  byPlayerId: number,
  now: number,
  change: {
    before: string | null;
    after: string | null;
    matchId: number;
    by: 'staff' | 'team';
  },
) {
  tx.insert(auditLog)
    .values({
      actorPlayerId: byPlayerId,
      actorKind: 'user',
      action,
      entity: 'player',
      entityId: String(playerId),
      beforeJson: { profileId: change.before },
      afterJson: { profileId: change.after, matchId: change.matchId, by: change.by },
      at: now,
    })
    .run();
}

/** This match, and the season's others these accounts played, are stitched with the new reading. */
function stitchAgain(tx: Tx, found: LeagueMatch, accounts: readonly string[], now: number) {
  const ids = new Set([found.id]);
  for (const account of accounts) {
    const rows = tx
      .selectDistinct({ id: replayFile.matchId })
      .from(replayFile)
      .innerJoin(match, eq(replayFile.matchId, match.id))
      .innerJoin(stage, eq(match.stageId, stage.id))
      .where(
        and(
          eq(stage.seasonId, found.seasonId),
          sql`instr(${replayFile.parsedJson}, ${account}) > 0`,
        ),
      )
      .all();
    for (const row of rows) ids.add(row.id);
  }
  for (const matchId of ids) enqueueJob(tx, { kind: 'stitch_game', payload: { matchId } }, now);
}
