import { schema } from '@ligo/db';
import { and, eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { before, league } from '../services/late-entry-testing.ts';
import { publishLateEntry } from '../services/late-entry.ts';
import { TEST_STAFF_ROLE } from '../testing.ts';
import { ANA, testSite } from './testing.ts';

// A catch-up match on its page (M-68): the team asked to play it refuses it for a reason of the
// league's list, and staff answer on the same page.

const where = (response: Response) => response.headers.get('location');

async function site() {
  const context = league(10);
  const { db, owner, key, ids, matchesOf, late } = context;
  const entered = publishLateEntry(
    db,
    owner,
    key,
    ids,
    { addedWeeks: 0, seed: 1, reroll: false, acceptOverrun: false },
    before(3),
  );
  if (!entered.ok) throw new Error(entered.error);
  const target = matchesOf(late).find((m) => m.catchUp);
  if (!target?.catchUpSide) throw new Error('no catch-up match');
  const side = db
    .select()
    .from(schema.matchSlot)
    .where(
      and(eq(schema.matchSlot.matchId, target.id), eq(schema.matchSlot.side, target.catchUpSide)),
    )
    .get();
  const entry = db
    .select()
    .from(schema.stageEntry)
    .innerJoin(schema.slot, eq(schema.stageEntry.slotId, schema.slot.id))
    .where(eq(schema.stageEntry.id, side?.sourceRef ?? 0))
    .get();
  if (!entry) throw new Error('no opponent');
  const browser = testSite({ db });
  const page = `/matches/${String(target.id)}`;
  await browser.logIn(page);
  const ana = db.select().from(schema.player).where(eq(schema.player.discordUserId, ANA.id)).get();
  if (!ana) throw new Error('Ana did not log in');
  db.insert(schema.teamStaff)
    .values({ teamId: entry.slot.teamId, playerId: ana.id, role: 'manager', since: 0 })
    .run();
  return { ...browser, db, target, page };
}

describe('a catch-up match’s page', () => {
  it('lets the team refuse it, then staff cancel it', async () => {
    const { db, request, post, setRoles, target, page } = await site();
    const first = await (await request(page)).text();
    expect(first).toContain('Match de rattrapage');
    expect(first).toContain('Refuser ce match');
    expect(
      where(
        await post(`${page}/catch-up/refuse`, {
          reason: 'force_majeure',
          details: 'Deuil',
          another_week: '1',
        }),
      ),
    ).toBe(`${page}?refusal=filed#catch-up`);
    const filed = await (await request(page)).text();
    expect(filed).toContain('En attente du staff');
    expect(filed).not.toContain('Refuser ce match');
    // The team cannot answer its own refusal.
    expect(filed).not.toContain('Annuler le match');

    setRoles([TEST_STAFF_ROLE], ANA.id);
    const queue = await (await request('/staff')).text();
    expect(queue).toContain('Matchs de rattrapage refusés (1)');
    expect(queue).toContain(`href="${page}#catch-up"`);
    const staff = await (await request(page)).text();
    expect(staff).toContain('Reporter le match');
    expect(staff).toContain('« Deuil »');
    const refusal = db.select().from(schema.catchUpRefusal).get();
    expect(
      where(
        await post(`${page}/catch-up/${String(refusal?.id ?? 0)}/decide`, { decision: 'cancel' }),
      ),
    ).toBe(`${page}?refusal=decided#catch-up`);
    expect(db.select().from(schema.match).where(eq(schema.match.id, target.id)).get()?.status).toBe(
      'void',
    );
    expect(await (await request(page)).text()).toContain('Annulé à la demande de');
  });

  it('refuses a decision from someone who is not staff', async () => {
    const { db, post, page } = await site();
    await post(`${page}/catch-up/refuse`, { reason: 'technical' });
    const refusal = db.select().from(schema.catchUpRefusal).get();
    const response = await post(`${page}/catch-up/${String(refusal?.id ?? 0)}/decide`, {
      decision: 'cancel',
    });
    expect(response.status).toBe(403);
  });
});
