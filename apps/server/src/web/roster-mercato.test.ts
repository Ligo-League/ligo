import { rulesetSchema } from '@ligo/core';
import { schema } from '@ligo/db';
import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { openMercatoWindow } from '../services/mercato-windows.ts';
import type { Actor } from '../services/permissions.ts';
import { setTeamOwner } from '../services/team-staff.ts';
import { leagueDatabase, mercatoLineups, TEST_GUILD, TEST_STAFF_ROLE } from '../testing.ts';
import { TEST_NOW, testSite } from './testing.ts';

// A roster's mercato page (phase 3f-11, design doc section 7): its officials who manage its
// players file and withdraw moves and change roles and the captain; the staff queue hears of
// each move. Alpha (team 1) and its players as `mercatoLineups` sets them.

const HOUR = 3_600_000;
const QUEUE = '800000000000000001';
const PAGE = '/teams/alpha-esport/mercato';
const STAFF: Actor = {
  guildId: TEST_GUILD,
  user: { id: '222222222222222222', displayName: 'Léa Staff' },
  memberRoleIds: [TEST_STAFF_ROLE],
};
const MANAGER = { id: '700000000000000002', displayName: 'Manager' };
const LEA = { id: STAFF.user.id, displayName: 'Léa Staff' };
const MERCATO = '800000000000000004';

function site() {
  const db = leagueDatabase();
  setTeamOwner(db, STAFF, { teamId: 1, member: MANAGER }, 1);
  const ids = mercatoLineups(db);
  db.update(schema.leagueGuild).set({ alertsChannelId: QUEUE, mercatoChannelId: MERCATO }).run();
  const browser = testSite({ db, users: { 'code-man': MANAGER, 'code-lea': LEA } });
  browser.setRoles([TEST_STAFF_ROLE], LEA.id);
  // Every player is on the league's Discord server.
  for (let n = 1; n <= 9; n += 1) {
    browser.gateway.members.set(`${TEST_GUILD}:${`71000000000000000${String(n)}`.slice(-18)}`, []);
  }
  const openWindow = () =>
    openMercatoWindow(
      db,
      STAFF,
      {
        opensAt: TEST_NOW - HOUR,
        closesAt: TEST_NOW + 48 * HOUR,
        maxMovesPerTeam: 3,
        lockHours: 24,
      },
      TEST_NOW - 2 * HOUR,
    );
  const p = (n: number) => String(ids[n - 1] ?? 0);
  const moves = () =>
    db.select().from(schema.request).where(eq(schema.request.kind, 'roster_move')).all();
  return { ...browser, db, p, openWindow, moves };
}
const where = (response: Response) => response.headers.get('location');

describe('a roster’s mercato page', () => {
  it('shows the lineup and the window to the officials who manage its players', async () => {
    const { request, logIn, openWindow } = site();
    await logIn(PAGE, 'code-man');
    const closed = await (await request(PAGE)).text();
    expect(closed).toContain('Mercato — Alpha Esport');
    expect(closed).toContain('Pas de fenêtre de mercato ouverte');
    expect(closed).not.toContain('Demander un mouvement');
    openWindow();
    const open = await (await request(PAGE)).text();
    expect(open).toContain('Mouvements comptés : 0 sur 3.');
    expect(open).toMatch(/P1\s*<strong>\(capitaine\)<\/strong>/);
    expect(open).toContain('Demander un mouvement');
    // The manage page links to it.
    expect(await (await request('/teams/alpha-esport/manage')).text()).toContain(`href="${PAGE}"`);
  });

  it('says a move applies at once where the league approves moves automatically', async () => {
    const { request, post, logIn, openWindow, p, moves, db } = site();
    const row = db.select().from(schema.competition).get();
    if (!row) throw new Error('No competition in the test league');
    const ruleset = rulesetSchema.parse(row.rulesetJson);
    db.update(schema.competition)
      .set({
        rulesetJson: {
          ...ruleset,
          requests: {
            ...ruleset.requests,
            approval: { ...ruleset.requests.approval, roster_move: 'auto' },
          },
        },
      })
      .run();
    openWindow();
    await logIn(PAGE, 'code-man');
    const form = await (await request(PAGE)).text();
    expect(form).toContain('Le mouvement s’applique tout de suite');
    expect(form).not.toContain('Le staff de la ligue valide ou refuse');
    const filed = await post(`${PAGE}/move`, { out: p(5), in: p(7), role: 'player', note: '' });
    expect(where(filed)).toBe(`${PAGE}?done=applied`);
    expect(moves()).toMatchObject([{ status: 'approved' }]);
    expect(await (await request(`${PAGE}?done=applied`)).text()).toContain('Mouvement appliqué');
  });

  it('without mercato, shows the lineup in the team’s own list, with its roles, on the players’ tab', async () => {
    const { request, post, logIn, p, db } = site();
    const row = db.select().from(schema.competition).get();
    if (!row) throw new Error('No competition in the test league');
    const ruleset = rulesetSchema.parse(row.rulesetJson);
    db.update(schema.competition)
      .set({ rulesetJson: { ...ruleset, mercato: { ...ruleset.mercato, mode: 'none' } } })
      .run();
    await logIn(PAGE, 'code-man');
    const TAB = '/teams/alpha-esport/manage/players';
    const tab = await (await request(TAB)).text();
    expect(tab).toContain('Pas de mercato dans cette ligue');
    expect(tab).toMatch(/P1\s*<span class="muted"\s*>·\s*titulaire · capitaine<\/span/);
    expect(tab).toMatch(/P6\s*<span class="muted"\s*>·\s*remplaçant<\/span/);
    // No move to ask for, and no other page to go to.
    expect(tab).not.toContain('Changer l’effectif de la saison');
    expect(tab).not.toContain(`href="${PAGE}"`);
    expect(await (await request(PAGE)).text()).not.toContain('Demander un mouvement');
    // A starter made a substitute and a substitute a starter, from the tab, back to the tab.
    const role = (n: number, to: 'player' | 'sub') =>
      post(`${PAGE}/role`, { player: p(n), role: to, from: 'manage' });
    expect(where(await role(2, 'sub'))).toBe(`${TAB}?done=role`);
    expect(where(await role(6, 'player'))).toBe(`${TAB}?done=role`);
    expect(await (await request(`${TAB}?done=role`)).text()).toMatch(
      /P6\s*<span class="muted"\s*>·\s*titulaire<\/span/,
    );
    // A sixth starter: refused, said on the tab.
    expect(where(await role(2, 'player'))).toBe(`${TAB}?error=too_many_starters`);
    expect(await (await request(`${TAB}?error=too_many_starters`)).text()).toContain(
      'Il y aurait trop de titulaires',
    );
  });

  it('is refused to a player who does not manage the roster', async () => {
    const { request, logIn } = site();
    await logIn('/me');
    expect((await request(PAGE)).status).toBe(403);
  });

  it('files a swap, told to the staff queue with a link, then withdraws it', async () => {
    const { request, post, logIn, openWindow, p, moves, gateway } = site();
    openWindow();
    await logIn(PAGE, 'code-man');
    const filed = await post(`${PAGE}/move`, { out: p(5), in: p(7), role: 'player', note: '' });
    expect(where(filed)).toBe(`${PAGE}?done=filed`);
    expect(moves()).toMatchObject([{ status: 'pending', teamId: 1 }]);
    expect(gateway.posted.at(-1)).toMatchObject({ channelId: QUEUE });
    expect(gateway.posted.at(-1)?.message.content).toBe(
      `**Mercato — Alpha Esport** : P7 remplace P5. Demandé par Manager. Page de l'équipe : <http://localhost:3000${PAGE}>`,
    );
    const page = await (await request(`${PAGE}?done=filed`)).text();
    expect(page).toContain('Mouvements comptés : 1 sur 3.');
    expect(page).toContain('En attente du staff');

    const id = String(moves()[0]?.id);
    expect(where(await post(`${PAGE}/moves/${id}/withdraw`, {}))).toBe(`${PAGE}?done=withdrawn`);
    expect(moves()[0]?.status).toBe('withdrawn');
    expect(gateway.posted.at(-1)?.message.content).toBe(
      `**Mercato — Alpha Esport** : P7 remplace P5. Demandé par Manager. Page de l'équipe : <http://localhost:3000${PAGE}>\n↩️ Retiré par l'équipe.`,
    );
  });

  it('explains a refused move', async () => {
    const { post, logIn, openWindow, p, moves } = site();
    await logIn(PAGE, 'code-man');
    expect(where(await post(`${PAGE}/move`, { out: p(6), in: '', role: 'sub' }))).toBe(
      `${PAGE}?error=window_closed`,
    );
    openWindow();
    expect(where(await post(`${PAGE}/move`, { out: p(1), in: '', role: 'sub' }))).toBe(
      `${PAGE}?error=captain_leaving`,
    );
    expect(where(await post(`${PAGE}/move`, { out: '', in: '', role: 'sub' }))).toBe(
      `${PAGE}?error=empty_move`,
    );
    expect(moves()).toEqual([]);
  });

  it('changes a role and the captain at once', async () => {
    const { request, post, logIn, p } = site();
    await logIn(PAGE, 'code-man');
    expect(where(await post(`${PAGE}/role`, { player: p(5), role: 'sub' }))).toBe(
      `${PAGE}?done=role`,
    );
    expect(where(await post(`${PAGE}/role`, { captain: p(2) }))).toBe(`${PAGE}?done=role`);
    expect(where(await post(`${PAGE}/role`, { captain: p(6) }))).toBe(
      `${PAGE}?error=captain_not_starter`,
    );
    expect(await (await request(PAGE)).text()).toMatch(/P2\s*<strong>\(capitaine\)<\/strong>/);
  });

  it('refuses every POST from someone who does not manage the roster', async () => {
    const { post, logIn, openWindow, p, moves } = site();
    openWindow();
    await logIn('/me');
    expect((await post(`${PAGE}/move`, { out: p(6), in: '', role: 'sub' })).status).toBe(403);
    expect((await post(`${PAGE}/role`, { captain: p(2) })).status).toBe(403);
    expect(moves()).toEqual([]);
  });
});

describe('league staff and moves', () => {
  it('approve a move from /staff: the lineup changes and #mercato announces it', async () => {
    const { request, post, logIn, jar, openWindow, p, moves, gateway } = site();
    openWindow();
    await logIn(PAGE, 'code-man');
    await post(`${PAGE}/move`, { out: p(5), in: p(7), role: 'player', note: 'Blessure' });
    jar.clear();
    await logIn('/staff', 'code-lea');
    const queue = await (await request('/staff')).text();
    expect(queue).toContain('Mouvements de mercato (1)');
    expect(queue).toContain('P7 remplace P5');
    const id = String(moves()[0]?.id);
    expect(queue).toContain(`action="/staff/moves/${id}/approve"`);
    expect(where(await post(`/staff/moves/${id}/approve`, {}))).toBe(
      '/staff?league=1&done=move_approved',
    );
    expect(moves()[0]?.status).toBe('approved');
    expect(gateway.posted.find((entry) => entry.channelId === MERCATO)?.message.content).toMatch(
      /^\*\*LFR\*\* — Alpha Esport : P7 remplace P5\./,
    );
    expect(await (await request('/staff?done=move_approved')).text()).not.toContain(
      'Mouvements de mercato (',
    );
  });

  it('refuse a move from /staff with a reason, and say which rule a move now breaks', async () => {
    const { request, post, logIn, jar, openWindow, p, moves } = site();
    openWindow();
    await logIn(PAGE, 'code-man');
    await post(`${PAGE}/move`, { out: p(5), in: '', role: 'sub' });
    await post(`${PAGE}/move`, { out: p(6), in: '', role: 'sub' });
    // P5 becomes captain after the move was filed: it cannot leave any more.
    await post(`${PAGE}/role`, { captain: p(5) });
    jar.clear();
    await logIn('/staff', 'code-lea');
    const [first, second] = moves().map((row) => String(row.id));
    expect(where(await post(`/staff/moves/${String(first)}/approve`, {}))).toBe(
      '/staff?league=1&move_error=captain_leaving',
    );
    expect(await (await request('/staff?move_error=captain_leaving')).text()).toContain(
      'Le capitaine ne peut pas partir',
    );
    expect(where(await post(`/staff/moves/${String(second)}/reject`, { reason: '' }))).toBe(
      '/staff?league=1&error=reason_required',
    );
    expect(
      where(await post(`/staff/moves/${String(second)}/reject`, { reason: 'Hors délai' })),
    ).toBe('/staff?league=1&done=move_rejected');
    expect(moves().map((row) => row.status)).toEqual(['pending', 'rejected']);
  });

  it('apply an exception from the team’s page, without a window, not counted', async () => {
    const { request, post, logIn, p, moves, gateway } = site();
    await logIn(PAGE, 'code-lea');
    expect(await (await request(PAGE)).text()).toContain('Exception du staff');
    const applied = await post(`${PAGE}/exception`, {
      out: p(5),
      in: p(7),
      role: 'player',
      reason: 'Blessure longue durée',
    });
    expect(where(applied)).toBe(`${PAGE}?done=exception`);
    expect(moves()).toMatchObject([{ status: 'approved', payloadJson: { counted: false } }]);
    expect(gateway.posted.find((entry) => entry.channelId === QUEUE)?.message.content).toContain(
      '✅ Exception du staff (<@222222222222222222>) : Blessure longue durée',
    );
  });

  it('refuse every staff POST from someone who is not staff', async () => {
    const { post, logIn, openWindow, p, moves } = site();
    openWindow();
    await logIn(PAGE, 'code-man');
    await post(`${PAGE}/move`, { out: p(6), in: '', role: 'sub' });
    const id = String(moves()[0]?.id);
    expect((await post(`/staff/moves/${id}/approve`, {})).status).toBe(403);
    expect((await post(`${PAGE}/exception`, { out: p(5), in: '', reason: 'x' })).status).toBe(403);
    expect(moves()).toMatchObject([{ status: 'pending' }]);
  });
});

describe('the public history of moves', () => {
  it('shows approved moves on the season page and both teams’ histories, never the reason', async () => {
    const { request, post, logIn, p } = site();
    await logIn(PAGE, 'code-lea');
    await post(`${PAGE}/exception`, {
      out: p(5),
      in: p(9),
      role: 'player',
      reason: 'Motif privé',
    });
    const read = async (path: string) => {
      const page = await (await request(path)).text();
      expect(page).not.toContain('Motif privé');
      return page;
    };
    const season = await read('/mlb-group/lfr/saison-3');
    expect(season).toContain('<h2>Mercato</h2>');
    expect(season).toMatch(/Alpha Esport<\/a>\s*<span>P9 remplace P5 \(vient de Bravo\)/);
    for (const path of ['/teams/alpha-esport', '/teams/alpha-esport/history']) {
      const alpha = await read(path);
      expect(alpha).toMatch(/P5<\/a>\s+quitte l’effectif/);
      // The newcomer plays after the league's block, a day later: a line of its own.
      expect(alpha).toMatch(/P9<\/a>\s+rejoint l’effectif \(titulaire\) \(vient de Bravo\)/);
    }
    expect(await read('/teams/bravo')).toMatch(/P9<\/a>\s+quitte l’effectif/);
    expect(await read('/teams/charlie')).not.toContain('<h2>Historique</h2>');
  });
});
