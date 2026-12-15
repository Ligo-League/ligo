import { schema } from '@ligo/db';
import { and, eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { leagueDatabase, mercatoLineups } from '../testing.ts';
import { testSite } from './testing.ts';

// A team's past seasons on its page (maintainer, 15 December 2026): Alpha finished first of
// Ligue 1 with P1 to P5 starting, and P2 is in the team no more.

describe('the past seasons of a team', () => {
  it('appear once the season is closed, with the starters still there', async () => {
    const db = leagueDatabase();
    const [, p2 = 0] = mercatoLineups(db);
    const { request } = testSite({ db });
    const read = async () =>
      (await (await request('/teams/alpha-esport')).text()).replace(/<[^>]+>/g, ' ');
    expect(await read()).not.toContain('Saisons passées');

    db.update(schema.season).set({ status: 'closed' }).where(eq(schema.season.id, 1)).run();
    db.update(schema.rosterPlayer)
      .set({ leftAt: 5 })
      .where(and(eq(schema.rosterPlayer.teamId, 1), eq(schema.rosterPlayer.playerId, p2)))
      .run();
    const page = (await read()).replace(/\s+/g, ' ');
    expect(page).toMatch(/Saisons passées .*LFR · Saison 3 .*Division Ligue 1 Classement 1 /);
    expect(page).toContain('Titulaires en fin de saison P1 , P2 , P3 , P4 , P5');
    expect(page).toContain('Remplaçants P6');
    expect(page).toContain('Toujours dans l’équipe 4 sur 5 · P1 , P3 , P4 , P5');
  });
});
