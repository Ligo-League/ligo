import { listLeagueMatches, schema } from '@ligo/db';
import { openTestDatabase } from '@ligo/db/testing';
import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { cupPage } from '../services/cup-page.ts';
import { replaySides } from '../services/replay-uploads.ts';
import { sandboxLogin, sandboxOAuth } from './login.ts';
import { SANDBOX_PATH, SANDBOX_USERS, seedSandbox } from './seed.ts';

// `pnpm sandbox`'s league: what its tester needs is there, and each person it lets in is someone.

function sandbox() {
  const db = openTestDatabase();
  seedSandbox(db, Date.parse('2026-12-11T18:00:00Z'));
  const playerOf = (discordUserId: string) =>
    db.select().from(schema.player).where(eq(schema.player.discordUserId, discordUserId)).get()
      ?.id ?? 0;
  return { db, playerOf };
}

describe('the sandbox', () => {
  it('has matches between the two captains, each sending their own side’s replays', () => {
    const { db, playerOf } = sandbox();
    const open = listLeagueMatches(db, { seasonId: 1 }).filter(
      (found) => found.stageKind === 'round_robin',
    );
    expect(open).toHaveLength(4);
    for (const found of open) {
      expect(found).toMatchObject({ status: 'scheduled', bestOf: 1 });
      expect([found.a.name, found.b.name].sort()).toEqual(['Alpha', 'Bravo']);
      const alpha = found.a.name === 'Alpha' ? 'a' : 'b';
      expect(replaySides(db, playerOf(SANDBOX_USERS.a.id), found)).toEqual([alpha]);
      expect(replaySides(db, playerOf(SANDBOX_USERS.b.id), found)).toEqual([
        alpha === 'a' ? 'b' : 'a',
      ]);
    }
  });

  it('has a 32-team cup in its round of 16, with four matches left in it', () => {
    const { db } = sandbox();
    const [, org = '', competition = '', season = ''] = SANDBOX_PATH.split('/');
    const page = cupPage(db, { org, competition }, season);
    if (!page.ok) throw new Error(page.error);
    expect(page.matches).toHaveLength(31);
    const left = (round: number) =>
      page.matches.filter((match) => match.round === round && match.result === null);
    expect(left(1)).toHaveLength(0);
    expect(left(2)).toHaveLength(4);
  });

  it('offers each of its people at login, and nobody else', async () => {
    const page = await (await sandboxLogin().request('/sandbox/login?state=x"y')).text();
    expect(page).not.toContain('x"y');
    for (const who of ['staff', 'a', 'b'] as const) {
      expect(page).toContain(`code=${who}&amp;state=x%22y`);
      expect(await sandboxOAuth.userFor(who)).toEqual(SANDBOX_USERS[who]);
    }
    expect(await sandboxOAuth.userFor('constructor')).toBeNull();
  });
});
