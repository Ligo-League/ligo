import { listLeagueMatches, schema, type Db } from '@ligo/db';
import { fakeObjectStore } from '@ligo/storage';
import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { accountKey } from '../services/replay-accounts.ts';
import { leagueDatabase, playedMatch, TEST_STAFF_ROLE } from '../testing.ts';
import { ANA, testSite } from './testing.ts';

// A team says which of its own players a match's replays show (M-64, maintainer, 10 December
// 2026), on the page it sends them from. Match 3 is Bravo v Charlie, its replay read by the
// server; none of the ten players had declared their Ubisoft account. Ana is on Bravo's roster.

const LEA = { id: '222222222222222222', displayName: 'Léa Staff' };
const CHLOE = { id: '700000000000000003', displayName: 'Chloé' };
const PAGE = '/matches/3/replays';
const POST = `${PAGE}/players`;

async function site() {
  const db = leagueDatabase();
  const browser = testSite({
    db,
    users: { 'code-lea': LEA, 'code-chloe': CHLOE },
    replays: { objects: fakeObjectStore(), parserVersion: null, uploadOrigin: null },
  });
  const players = playedMatch(db, 3, false);
  const accounts = db.select().from(schema.gameAccount).all();
  const accountOf = (playerId: number) =>
    accounts.find((row) => row.playerId === playerId)?.externalId ?? '';
  /** The form's field for the account that is really that player's. */
  const field = (playerId: number) => `player_${accountKey(accountOf(playerId))}`;
  db.update(schema.gameAccount).set({ externalId: null }).run();
  db.update(schema.replayFile).set({ verified: 'verified' }).run();
  browser.setRoles([TEST_STAFF_ROLE], LEA.id);
  await browser.logIn('/');
  const [found] = listLeagueMatches(db, { matchId: 3 });
  if (!found) throw new Error('No match 3');
  const join = (discordUserId: string, teamId: number) => {
    const row = db
      .select()
      .from(schema.player)
      .where(eq(schema.player.discordUserId, discordUserId))
      .get();
    db.insert(schema.rosterPlayer)
      .values({ teamId, playerId: row?.id ?? 0, joinedAt: 0 })
      .run();
  };
  join(ANA.id, found.a.teamId);
  const link = async (fields: Record<string, string>) =>
    (await browser.post(POST, fields)).headers.get('location');
  const page = async () => (await browser.request(PAGE)).text();
  const stored = (playerId: number) =>
    db.select().from(schema.gameAccount).where(eq(schema.gameAccount.playerId, playerId)).get();
  const [a1 = 0, a2 = 0] = players.a;
  const [b1 = 0, b2 = 0] = players.b;
  return { ...browser, db, found, join, accountOf, field, link, page, stored, a1, a2, b1, b2 };
}
const jobs = (db: Db) =>
  db.select({ kind: schema.job.kind, payload: schema.job.payloadJson }).from(schema.job).all();
const ok = `${PAGE}?done=linked#players`;
const refused = (error: string) => `${PAGE}?error=${error}#players`;

describe('a team linking its own players', () => {
  it('offers its players only, and never shows a profile ID', async () => {
    const { page, field, accountOf, a1, b1 } = await site();
    const shown = await page();
    expect(shown).toContain('Qui a joué');
    // Nobody is known yet: every account may be a teammate's.
    expect(shown).toContain(`name="${field(a1)}"`);
    expect(shown).toContain(`name="${field(b1)}"`);
    expect(shown).toMatch(new RegExp(`<option\\s+value="${String(a1)}"`));
    expect(shown).not.toContain(`value="${String(b1)}"`);
    expect(shown).not.toContain(accountOf(a1));
  });

  it('links them, unconfirmed, and then leaves the other team’s accounts alone', async () => {
    const { db, page, link, stored, field, accountOf, a1, a2, b1 } = await site();
    expect(await link({ [field(a1)]: String(a1), [field(a2)]: '' })).toBe(ok);
    // As if the player had typed it: they may still change it, and staff undo it.
    expect(stored(a1)).toMatchObject({ externalId: accountOf(a1), verified: false });
    expect(stored(a2)).toMatchObject({ externalId: null });
    expect(jobs(db)).toEqual([{ kind: 'stitch_game', payload: { matchId: 3 } }]);
    expect(
      db
        .select()
        .from(schema.auditLog)
        .where(eq(schema.auditLog.action, 'player.account_link'))
        .all(),
    ).toMatchObject([
      { entityId: String(a1), afterJson: { profileId: accountOf(a1), matchId: 3, by: 'team' } },
    ]);
    const shown = await page();
    expect(shown).toContain(`name="${field(a2)}"`);
    expect(shown).not.toContain(`name="${field(a1)}"`);
    expect(shown).not.toContain(`name="${field(b1)}"`);
    expect(await link({ [field(b1)]: String(a2) })).toBe(refused('wrong_status'));
    expect(stored(a2)).toMatchObject({ externalId: null });
  });

  it('refuses an opponent, both sides at once, the same player twice, and nobody', async () => {
    const { db, link, field, a1, a2, b1 } = await site();
    expect(await link({ [field(a1)]: String(b1) })).toBe(refused('wrong_status'));
    expect(await link({ [field(a1)]: String(a1), [field(b1)]: String(a2) })).toBe(
      refused('two_teams'),
    );
    expect(await link({ [field(a1)]: String(a1), [field(a2)]: String(a1) })).toBe(
      refused('same_player'),
    );
    expect(await link({})).toBe(refused('no_links'));
    expect(await link({ [`player_${'0'.repeat(64)}`]: String(a1) })).toBe(refused('wrong_status'));
    expect(jobs(db)).toEqual([]);
  });

  it('never replaces an account a player declared', async () => {
    const { db, page, link, stored, field, a1 } = await site();
    db.update(schema.gameAccount)
      .set({ externalId: 'declared' })
      .where(eq(schema.gameAccount.playerId, a1))
      .run();
    expect(await page()).not.toMatch(new RegExp(`<option\\s+value="${String(a1)}"`));
    expect(await link({ [field(a1)]: String(a1) })).toBe(refused('wrong_status'));
    expect(stored(a1)).toMatchObject({ externalId: 'declared' });
  });

  it('leaves it to staff where the league says so', async () => {
    const { db, page, link, stored, field, a1 } = await site();
    const league = db.select().from(schema.competition).get();
    if (!league) throw new Error('No league');
    const { rulesetJson } = league;
    db.update(schema.competition)
      .set({
        rulesetJson: { ...rulesetJson, replays: { ...rulesetJson.replays, linked_by: 'staff' } },
      })
      .run();
    expect(await page()).not.toContain('Qui a joué');
    expect(await link({ [field(a1)]: String(a1) })).toBe(refused('wrong_status'));
    expect(stored(a1)).toMatchObject({ externalId: null });
  });

  it('is for that team: the other links its own, and anyone else nothing', async () => {
    const { post, link, logIn, join, found, stored, field, a1, b1 } = await site();
    await logIn('/', 'code-chloe');
    expect((await post(POST, { [field(a1)]: String(a1) })).status).toBe(403);
    join(CHLOE.id, found.b.teamId);
    expect(await link({ [field(a1)]: String(a1) })).toBe(refused('wrong_status'));
    expect(await link({ [field(b1)]: String(b1) })).toBe(ok);
    expect(stored(a1)).toMatchObject({ externalId: null });
  });

  it('is told apart from staff’s own links, which staff may undo', async () => {
    const { request, post, logIn, link, page, stored, field, accountOf, a1 } = await site();
    await link({ [field(a1)]: String(a1) });
    await logIn('/', 'code-lea');
    const staffPage = `/matches/3/staff/replays`;
    expect(await (await request(staffPage)).text()).toContain(
      'déclaré par le joueur ou son équipe',
    );
    expect(await page()).toContain(`href="${staffPage}"`);
    await post(staffPage, { action: 'accounts', unlink: accountOf(a1) });
    expect(stored(a1)).toMatchObject({ externalId: null });
  });
});
