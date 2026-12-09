import { schema, type Db } from '@ligo/db';
import { fakeObjectStore } from '@ligo/storage';
import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { leagueDatabase, playedMatch, TEST_STAFF_ROLE } from '../testing.ts';
import { ANA, testSite } from './testing.ts';

// Linking the accounts of a match's replays to its players (M-64, maintainer, 10 December 2026),
// on the staff's replay page. Match 3 is Bravo v Charlie, its replay read by the server: none of
// the ten players had declared their Ubisoft account.

const LEA = { id: '222222222222222222', displayName: 'Léa Staff' };
const PAGE = '/matches/3/staff/replays';

async function site(verified: 'verified' | 'unverified' | 'mismatch' = 'verified') {
  const db = leagueDatabase();
  const browser = testSite({
    db,
    users: { 'code-lea': LEA },
    replays: { objects: fakeObjectStore(), parserVersion: null, uploadOrigin: null },
  });
  const players = playedMatch(db, 3, false);
  const accounts = db.select().from(schema.gameAccount).all();
  const accountOf = (playerId: number) =>
    accounts.find((row) => row.playerId === playerId)?.externalId ?? '';
  db.update(schema.gameAccount).set({ externalId: null }).run();
  db.update(schema.replayFile).set({ verified }).run();
  browser.setRoles([TEST_STAFF_ROLE], LEA.id);
  await browser.logIn(PAGE, 'code-lea');
  const act = async (fields: Record<string, string>) =>
    (await browser.post(PAGE, { action: 'accounts', ...fields })).headers.get('location');
  const page = async () => (await browser.request(PAGE)).text();
  const stored = (playerId: number) =>
    db.select().from(schema.gameAccount).where(eq(schema.gameAccount.playerId, playerId)).get();
  const [one = 0, two = 0] = players.a;
  return { ...browser, db, accountOf, act, page, stored, one, two };
}
const jobs = (db: Db) =>
  db.select({ kind: schema.job.kind, payload: schema.job.payloadJson }).from(schema.job).all();

describe('linking a match’s accounts', () => {
  it('suggests the player by name, and links them once staff say so', async () => {
    const { db, one, two, accountOf, act, page, stored } = await site();
    const before = await page();
    expect(before).toContain(`account_${accountOf(one)}`);
    expect(before).toMatch(new RegExp(`value="${String(one)}"\\s+selected`));
    // The page alone changes nothing.
    expect(stored(one)).toMatchObject({ externalId: null, verified: false });

    const done = await act({
      [`account_${accountOf(one)}`]: String(one),
      [`account_${accountOf(two)}`]: '',
    });
    expect(done).toBe(`${PAGE}?done=linked`);
    expect(stored(one)).toMatchObject({ externalId: accountOf(one), verified: true });
    expect(stored(two)).toMatchObject({ externalId: null });
    expect(jobs(db)).toEqual([{ kind: 'stitch_game', payload: { matchId: 3 } }]);
    const [audited] = db
      .select()
      .from(schema.auditLog)
      .where(eq(schema.auditLog.action, 'player.account_link'))
      .all();
    expect(audited).toMatchObject({
      entityId: String(one),
      afterJson: { profileId: accountOf(one), matchId: 3 },
    });
    // Linked already: the page they had was out of date.
    expect(await act({ [`account_${accountOf(one)}`]: String(two) })).toBe(
      `${PAGE}?error=wrong_status`,
    );
  });

  it('creates the account of a player who had none, without a rank', async () => {
    const { db, one, accountOf, act, stored } = await site();
    db.delete(schema.gameAccount).where(eq(schema.gameAccount.playerId, one)).run();
    await act({ [`account_${accountOf(one)}`]: String(one) });
    expect(stored(one)).toMatchObject({
      externalId: accountOf(one),
      displayName: accountOf(one).slice(0, 4),
      rank: null,
      verified: true,
    });
  });

  it('undoes a wrong link', async () => {
    const { one, two, accountOf, act, page, stored } = await site();
    await act({ [`account_${accountOf(one)}`]: String(two) });
    expect(await page()).toContain('Délier');
    expect(await act({ unlink: accountOf(one) })).toBe(`${PAGE}?done=unlinked`);
    expect(stored(two)).toMatchObject({ externalId: null, verified: false });
    expect(await act({ unlink: accountOf(one) })).toBe(`${PAGE}?error=wrong_status`);
  });

  it('refuses the same player twice, nobody, and a player or an account of elsewhere', async () => {
    const { db, one, two, accountOf, act } = await site();
    expect(
      await act({
        [`account_${accountOf(one)}`]: String(one),
        [`account_${accountOf(two)}`]: String(one),
      }),
    ).toBe(`${PAGE}?error=same_player`);
    expect(await act({})).toBe(`${PAGE}?error=no_links`);
    const org = db.select().from(schema.org).get();
    const stranger = db
      .insert(schema.player)
      .values({ orgId: org?.id ?? 0, slug: 'etranger', displayName: 'Étranger', createdAt: 0 })
      .returning()
      .get();
    expect(await act({ [`account_${accountOf(one)}`]: String(stranger.id) })).toBe(
      `${PAGE}?error=wrong_status`,
    );
    expect(await act({ account_unseen: String(one) })).toBe(`${PAGE}?error=wrong_status`);
    expect(jobs(db)).toEqual([]);
  });

  it.each(['unverified', 'mismatch'] as const)(
    'never offers an account only a browser read (%s)',
    async (verified) => {
      const { one, accountOf, act, page } = await site(verified);
      expect(await page()).not.toContain(accountOf(one));
      expect(await act({ [`account_${accountOf(one)}`]: String(one) })).toBe(
        `${PAGE}?error=wrong_status`,
      );
    },
  );

  it('is for staff only', async () => {
    const { one, accountOf, logIn, post, stored } = await site();
    await logIn('/');
    const reply = await post(PAGE, {
      action: 'accounts',
      [`account_${accountOf(one)}`]: String(one),
    });
    expect(ANA.id).not.toBe(LEA.id);
    expect(reply.status).toBe(403);
    expect(stored(one)).toMatchObject({ externalId: null });
  });
});
