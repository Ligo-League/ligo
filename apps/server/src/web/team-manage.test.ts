import { rulesetSchema } from '@ligo/core';
import { schema } from '@ligo/db';
import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { pngForTests } from '../services/logo.ts';
import type { Actor } from '../services/permissions.ts';
import { addTeamMember, listTeamStaff, setTeamOwner } from '../services/team-staff.ts';
import { leagueDatabase, TEST_GUILD, TEST_STAFF_ROLE } from '../testing.ts';
import { ANA, testSite } from './testing.ts';

// `/teams/:slug/manage`: what `/team` does, on the website (phase 3e). Bravo (team 2) is owned
// by Ana; Ben is one of its managers. League staff change the team directly.

const QUEUE = '800000000000000001';
const LEA = { id: '222222222222222222', displayName: 'Léa Staff' };
const BEN = { id: '700000000000000002', displayName: 'Ben' };
const CHLOE = { id: '700000000000000003', displayName: 'Chloé' };
const STRANGER = { id: '700000000000000004', displayName: 'Stranger' };
const STAFF: Actor = { guildId: TEST_GUILD, user: LEA, memberRoleIds: [TEST_STAFF_ROLE] };

function site() {
  const db = leagueDatabase();
  setTeamOwner(db, STAFF, { teamId: 2, member: ANA }, 100);
  addTeamMember(db, STAFF, { teamId: 2, member: BEN, role: 'manager' }, 100);
  db.update(schema.leagueGuild).set({ alertsChannelId: QUEUE }).run();
  const browser = testSite({
    db,
    users: { 'code-lea': LEA, 'code-ben': BEN, 'code-chloe': CHLOE, 'code-stranger': STRANGER },
  });
  browser.setRoles([TEST_STAFF_ROLE], LEA.id);
  browser.gateway.usernames.set(`${TEST_GUILD}:chloe`, CHLOE);
  const officials = () => listTeamStaff(db, 2).map((member) => [member.displayName, member.role]);
  const requests = () => db.select().from(schema.request).all();
  return { ...browser, officials, requests };
}
const where = (response: Response) => response.headers.get('location');

describe('/teams/:slug/manage', () => {
  it('shows the roster’s officials and the forms its owner may use', async () => {
    const { request, logIn } = site();
    await logIn('/teams/bravo/manage');
    const page = await (await request('/teams/bravo/manage/officials')).text();
    expect(page).toContain('Gérer Bravo');
    expect(page).toMatch(/Ben\s*<span class="muted">· Manager/);
    expect(page).toContain('action="/teams/bravo/manage/add"');
    expect(page).toContain('action="/teams/bravo/manage/owner"');
    // The owner hands the club over before leaving: no leave form.
    expect(page).not.toContain('action="/teams/bravo/manage/leave"');
    // /me links to it.
    expect(await (await request('/me')).text()).toContain('href="/teams/bravo/manage"');
  });

  it('opens on the team’s identity, with a tab for each part of its settings', async () => {
    const { request, logIn } = site();
    await logIn('/teams/bravo/manage');
    const page = await (await request('/teams/bravo/manage')).text();
    expect(page).toMatch(/href="\/teams\/bravo\/manage"\s+aria-current="page"/);
    for (const tab of ['players', 'officials', 'requests']) {
      expect(page).toContain(`href="/teams/bravo/manage/${tab}"`);
    }
    // The forms are on their own tabs.
    expect(page).not.toContain('action="/teams/bravo/manage/add"');
    const players = await (await request('/teams/bravo/manage/players')).text();
    expect(players).toMatch(/href="\/teams\/bravo\/manage\/players"\s+aria-current="page"/);
  });

  it('shows the season’s lineup and where the mercato stands, with the way to change it', async () => {
    const { request, logIn, db } = site();
    await logIn('/teams/bravo/manage');
    const before = await (await request('/teams/bravo/manage/players')).text();
    expect(before).toContain('Aucun joueur enregistré pour cette équipe.');
    const seasonId = db.select().from(schema.season).get()?.id ?? 0;
    const playerId = db.select().from(schema.player).get()?.id ?? 0;
    db.insert(schema.rosterEntry)
      .values({ seasonId, teamId: 2, playerId, role: 'player', captain: true, validFrom: 0 })
      .run();
    const row = db.select().from(schema.competition).get();
    if (!row) throw new Error('No competition in the test league');
    const ruleset = rulesetSchema.parse(row.rulesetJson);
    const mode = (to: 'open' | 'windows') =>
      db
        .update(schema.competition)
        .set({ rulesetJson: { ...ruleset, mercato: { ...ruleset.mercato, mode: to } } })
        .run();
    // A league whose mercato is open all season: the lineup changes now.
    mode('open');
    const page = await (await request('/teams/bravo/manage/players')).text();
    expect(page).toMatch(/Ana\s*<span class="muted"\s*>·\s*titulaire · capitaine/);
    expect(page).toContain('Le mercato de cette ligue est ouvert toute la saison.');
    expect(page).toMatch(/href="\/teams\/bravo\/mercato"\s*>Changer l’effectif de la saison →/);
    expect(page).not.toContain('<fieldset disabled>');
    // With windows and none open, it says so, and offers no way in.
    mode('windows');
    const closed = await (await request('/teams/bravo/manage/players')).text();
    expect(closed).toContain('Pas de fenêtre de mercato ouverte');
    expect(closed).not.toContain('Changer l’effectif de la saison');
  });

  it('is for the roster’s officials and league staff only', async () => {
    const { request, logIn, jar } = site();
    const loggedOut = await request('/teams/bravo/manage');
    expect(where(loggedOut)).toBe('/auth/login?next=%2Fteams%2Fbravo%2Fmanage');
    await logIn('/teams/bravo/manage', 'code-stranger');
    expect((await request('/teams/bravo/manage')).status).toBe(403);
    expect((await request('/teams/nobody/manage')).status).toBe(404);
    jar.clear();
    await logIn('/teams/bravo/manage', 'code-lea');
    const page = await (await request('/teams/bravo/manage')).text();
    expect(page).toContain('tes changements s’appliquent tout de suite');
  });

  it('files an addition by Discord username, posted to the staff queue, and withdraws it', async () => {
    const { request, logIn, post, gateway, requests } = site();
    await logIn('/teams/bravo/manage');
    const unknown = await post('/teams/bravo/manage/add', { username: 'nobody', role: 'coach' });
    expect(where(unknown)).toBe('/teams/bravo/manage/officials?error=member_not_found');
    expect(requests()).toEqual([]);

    const filed = await post('/teams/bravo/manage/add', {
      username: 'Chloe',
      role: 'coach',
      note: 'Notre nouveau coach',
    });
    expect(where(filed)).toBe('/teams/bravo/manage/officials?done=filed');
    expect(requests()).toMatchObject([{ kind: 'team_member_add', status: 'pending' }]);
    expect(gateway.posted).toMatchObject([{ channelId: QUEUE, edits: 0 }]);
    const page = await (await request('/teams/bravo/manage/requests')).text();
    expect(page).toContain('Ajouter Chloé comme coach.');

    const withdrawn = await post('/teams/bravo/manage/requests/1/withdraw', {});
    expect(where(withdrawn)).toBe('/teams/bravo/manage/requests?done=withdrawn');
    expect(requests()).toMatchObject([{ status: 'withdrawn' }]);
    // The staff queue's post says so, as after the bot's Withdraw button.
    expect(gateway.posted[0]?.edits).toBe(1);
  });

  it('follows the core rules: a manager may not hand the club over', async () => {
    const { logIn, post, requests } = site();
    await logIn('/teams/bravo/manage', 'code-ben');
    const refused = await post('/teams/bravo/manage/owner', { username: 'chloe' });
    expect(where(refused)).toBe('/teams/bravo/manage/officials?error=owner_only');
    expect(requests()).toEqual([]);
  });

  it('lets an official leave at once, after confirming', async () => {
    const { logIn, post, officials } = site();
    await logIn('/teams/bravo/manage', 'code-ben');
    expect(where(await post('/teams/bravo/manage/leave', {}))).toBe(
      '/teams/bravo/manage/officials?',
    );
    expect(officials()).toContainEqual(['Ben', 'manager']);
    expect(where(await post('/teams/bravo/manage/leave', { confirm: 'yes' }))).toBe('/me?left=1');
    expect(officials()).not.toContainEqual(['Ben', 'manager']);
  });

  it('lets the owner remove an official, found by the database and not the form', async () => {
    const { logIn, post, officials, db } = site();
    await logIn('/teams/bravo/manage');
    const stranger = await post('/teams/bravo/manage/remove', { member: STRANGER.id });
    expect(where(stranger)).toBe('/teams/bravo/manage/officials?error=not_on_team');
    const removed = await post('/teams/bravo/manage/remove', { member: BEN.id, name: '<b>x</b>' });
    expect(where(removed)).toBe('/teams/bravo/manage/officials?done=applied');
    expect(officials()).toEqual([['Ana', 'owner']]);
    const ben = db.select().from(schema.player).where(eq(schema.player.discordUserId, BEN.id));
    expect(ben.get()?.displayName).toBe('Ben');
  });

  it('lets league staff change the team directly', async () => {
    const { logIn, post, officials, requests } = site();
    await logIn('/teams/bravo/manage', 'code-lea');
    const added = await post('/teams/bravo/manage/add', { username: 'chloe', role: 'coach' });
    expect(where(added)).toBe('/teams/bravo/manage/officials?done=changed');
    expect(officials()).toContainEqual(['Chloé', 'coach']);
    expect(requests()).toEqual([]);
  });

  it('asks Discord for a username only for the roster’s officials', async () => {
    const { logIn, post } = site();
    await logIn('/teams/bravo/manage', 'code-stranger');
    const probe = await post('/teams/bravo/manage/add', { username: 'chloe', role: 'coach' });
    expect(probe.status).toBe(403);
    expect(
      await (await post('/teams/bravo/manage/add', { username: 'x', role: 'coach' })).text(),
    ).not.toContain('member_not_found');
  });

  it('refuses a form from another site', async () => {
    const { logIn, post, requests } = site();
    await logIn('/teams/bravo/manage');
    const forged = await post(
      '/teams/bravo/manage/add',
      { username: 'chloe', role: 'coach' },
      { Origin: 'https://evil.example' },
    );
    expect(forged.status).toBe(403);
    expect(requests()).toEqual([]);
  });

  it('lists what the roster still has to do, on its settings and on its officials’ /me (M-58)', async () => {
    const { request, logIn, db } = site();
    await logIn('/teams/bravo/manage');
    const page = await (await request('/teams/bravo/manage/officials')).text();
    expect(page).toContain('À faire');
    expect(page).toMatch(
      /href="\/teams\/bravo\/manage\/players"\s*>L&#39;effectif de la saison compte 0 joueur\(s\) sur les 5/,
    );
    // Ben is its manager: nothing advised about managers.
    expect(page).not.toContain('pas de manager');
    expect(await (await request('/me')).text()).toMatch(
      /À faire[\s\S]*Bravo[\s\S]*compte 0 joueur/,
    );
    // A full lineup with its captain: nothing left, and no box.
    const seasonId = db.select().from(schema.season).get()?.id ?? 0;
    for (let n = 0; n < 5; n += 1) {
      const playerId = db
        .insert(schema.player)
        .values({ orgId: 1, slug: `p${String(n)}`, displayName: `P${String(n)}`, createdAt: 0 })
        .returning({ id: schema.player.id })
        .get().id;
      db.insert(schema.rosterEntry)
        .values({ seasonId, teamId: 2, playerId, role: 'player', captain: n === 0, validFrom: 0 })
        .run();
    }
    expect(await (await request('/teams/bravo/manage/officials')).text()).not.toContain('À faire');
  });
});

describe('/teams/:slug', () => {
  it('shows the way to the settings to the owner and the managers only', async () => {
    const { db, request, logIn, jar } = site();
    addTeamMember(db, STAFF, { teamId: 2, member: CHLOE, role: 'coach' }, 100);
    const button = 'href="/teams/bravo/manage"';
    const seen = async () => (await (await request('/teams/bravo')).text()).includes(button);
    expect(await seen()).toBe(false);
    await logIn('/teams/bravo');
    expect(await seen()).toBe(true);
    for (const [code, shown] of [
      ['code-ben', true],
      ['code-chloe', false],
      ['code-stranger', false],
    ] as const) {
      jar.clear();
      await logIn('/teams/bravo', code);
      expect([code, await seen()]).toEqual([code, shown]);
    }
    // The coach is an official, who opens the settings from /me, without the button.
    jar.clear();
    await logIn('/teams/bravo', 'code-chloe');
    expect((await request('/teams/bravo/manage')).status).toBe(200);
  });
});

describe('/teams/:slug/history', () => {
  it('lists the staff’s changes for everyone, and names neither who made them nor a private detail', async () => {
    const { request } = site();
    const page = await (await request('/teams/bravo/history')).text();
    expect(page).toContain('Ana devient propriétaire du club');
    expect(page).toContain('Ben devient manager');
    for (const secret of [LEA.displayName, LEA.id, ANA.id, BEN.id]) {
      expect(page).not.toContain(secret);
    }
    expect(await (await request('/teams/bravo')).text()).toContain('href="/teams/bravo/history"');
  });

  it('says so when nothing is recorded, and finds no unknown team', async () => {
    const { request, db } = site();
    const clubId = db
      .insert(schema.club)
      .values({ orgId: 1, name: 'Zulu', slug: 'zulu', colorsJson: [], socialsJson: [] })
      .returning({ id: schema.club.id })
      .get().id;
    db.insert(schema.team)
      .values({ orgId: 1, clubId, title: 'r6', name: 'Zulu', tag: 'ZUL', slug: 'zulu' })
      .run();
    expect(await (await request('/teams/zulu/history')).text()).toContain(
      'Aucun changement enregistré.',
    );
    expect(await (await request('/teams/zulu')).text()).not.toContain('<h2>Historique</h2>');
    expect((await request('/teams/nobody/history')).status).toBe(404);
  });

  it('is found from the address the team had before a rename', async () => {
    const { request, logIn, post } = site();
    await logIn('/teams/bravo/manage');
    await post('/teams/bravo/manage/identity', {
      name: 'Bravo Academy',
      tag: 'bra',
      color_1: '#ff0000',
      color_2: '#000000',
    });
    expect(where(await request('/teams/bravo/history'))).toBe('/teams/bravo-academy/history');
    const page = await (await request('/teams/bravo-academy/history')).text();
    expect(page).toContain('Nouveau nom : Bravo → Bravo Academy');
    expect(page).toContain('Place en Ligue 1 (LFR · Saison 3)');
  });
});

describe('/teams/:slug/manage, the identity', () => {
  const bravo = (db: ReturnType<typeof site>['db']) =>
    db.select().from(schema.team).where(eq(schema.team.id, 2)).get();

  it('renames the team at once, tells league staff, and leads the old address to the new', async () => {
    const { request, logIn, post, gateway, db } = site();
    await logIn('/teams/bravo/manage');
    const page = await (await request('/teams/bravo/manage')).text();
    expect(page).toContain('action="/teams/bravo/manage/identity"');
    const saved = await post('/teams/bravo/manage/identity', {
      name: 'Bravo Academy',
      tag: 'bra',
      color_1: '#ff0000',
      color_2: '#000000',
    });
    expect(where(saved)).toBe('/teams/bravo-academy/manage?done=identity');
    expect(bravo(db)).toMatchObject({ name: 'Bravo Academy', tag: 'BRA', slug: 'bravo-academy' });
    expect(gateway.posted).toMatchObject([
      {
        channelId: QUEUE,
        message: {
          content:
            '✏️ Bravo (BRV) s’appelle désormais Bravo Academy (BRA) : changé par Ana sur le site.',
        },
      },
    ]);
    const old = await request('/teams/bravo');
    expect([old.status, where(old)]).toEqual([302, '/teams/bravo-academy']);
    expect(where(await request('/teams/bravo/manage/players?x=1'))).toBe(
      '/teams/bravo-academy/manage/players?x=1',
    );
    expect((await request('/teams/bravo-academy')).status).toBe(200);
    // Colours alone: saved, and no notice.
    await post('/teams/bravo-academy/manage/identity', {
      name: 'Bravo Academy',
      tag: 'BRA',
      club_colors: '1',
    });
    expect(bravo(db)?.colorsJson).toBeNull();
    expect(gateway.posted).toHaveLength(1);
  });

  it('shows what to fix, keeping what was typed', async () => {
    const { logIn, post, db } = site();
    await logIn('/teams/bravo/manage');
    const refused = await post('/teams/bravo/manage/identity', {
      name: 'Bravo Academy',
      tag: 'CHA',
      club_colors: '1',
    });
    expect(refused.status).toBe(400);
    const page = await refused.text();
    expect(page).toContain('value="Bravo Academy"');
    expect(page).toContain('class="field-error"');
    expect(bravo(db)).toMatchObject({ name: 'Bravo', tag: 'BRV' });
  });

  it('takes a logo, shows it, and goes back to the club’s', async () => {
    const { request, logIn, post, postFile, db } = site();
    await logIn('/teams/bravo/manage');
    const png = new Uint8Array(pngForTests({ width: 256, height: 256, colorType: 6 }));
    const sent = await postFile(
      '/teams/bravo/manage/logo',
      {},
      { logo: new File([png], 'logo.png', { type: 'image/png' }) },
    );
    expect(where(sent)).toBe('/teams/bravo/manage?done=logo');
    const key = bravo(db)?.logoKey ?? '';
    expect(key).toMatch(/^logos\/bravo-[0-9a-f]{8}\.png$/);
    const page = await (await request('/teams/bravo/manage')).text();
    expect(page).toContain(`src="/${key.replace('logos/', 'logos/light/')}"`);
    expect(page).toContain('name="club_logo"');
    const opaque = new Uint8Array(pngForTests({ width: 256, height: 256, colorType: 2 }));
    const refused = await postFile(
      '/teams/bravo/manage/logo',
      {},
      { logo: new File([opaque], 'logo.png', { type: 'image/png' }) },
    );
    expect(where(refused)).toBe('/teams/bravo/manage?error=logo_not_transparent');
    expect(where(await post('/teams/bravo/manage/logo', { club_logo: '1' }))).toBe(
      '/teams/bravo/manage?done=logo',
    );
    expect(bravo(db)?.logoKey).toBeNull();
  });

  it('takes a version of its own logo for dark backgrounds, and removes it (M-65)', async () => {
    const { request, logIn, post, postFile, db } = site();
    await logIn('/teams/bravo/manage');
    const png = new Uint8Array(pngForTests({ width: 256, height: 256, colorType: 6 }));
    const file = () => ({ logo: new File([png], 'logo.png', { type: 'image/png' }) });
    // With its club's logo, the dark version is the club's to give.
    expect(await (await request('/teams/bravo/manage')).text()).not.toContain('/logo-dark');
    expect(where(await postFile('/teams/bravo/manage/logo-dark', {}, file()))).toBe(
      '/teams/bravo/manage?error=no_own_logo',
    );
    await postFile('/teams/bravo/manage/logo', {}, file());
    const page = await (await request('/teams/bravo/manage')).text();
    expect(page).toContain('action="/teams/bravo/manage/logo-dark"');
    expect(page).not.toContain('name="remove"');
    expect(where(await postFile('/teams/bravo/manage/logo-dark', {}, file()))).toBe(
      '/teams/bravo/manage?done=logo_dark',
    );
    expect(bravo(db)?.logoDarkKey).toMatch(/^logos\/bravo-dark-[0-9a-f]{8}\.png$/);
    expect(await (await request('/teams/bravo/manage')).text()).toContain('name="remove"');
    expect(where(await post('/teams/bravo/manage/logo-dark', { remove: '1' }))).toBe(
      '/teams/bravo/manage?done=logo_dark',
    );
    expect(bravo(db)?.logoDarkKey).toBeNull();
  });

  it('says a few lines about the team and where it streams, on its page', async () => {
    const { request, logIn, post } = site();
    await logIn('/teams/bravo/manage');
    const saved = await post('/teams/bravo/manage/profile', {
      description: 'Basée à Lyon.\n<script>alert(1)</script>',
      can_stream: '1',
      stream_url: 'https://twitch.tv/bravo',
    });
    expect(where(saved)).toBe('/teams/bravo/manage?done=profile');
    const page = await (await request('/teams/bravo')).text();
    expect(page).toContain('Basée à Lyon.\n&lt;script&gt;alert(1)&lt;/script&gt;');
    expect(page).toContain('href="https://twitch.tv/bravo"');
    const refused = await post('/teams/bravo/manage/profile', { stream_url: 'ftp://x' });
    expect(where(refused)).toBe('/teams/bravo/manage?error=invalid_stream_url');
    // Not streaming: no link, even with a channel.
    await post('/teams/bravo/manage/profile', { stream_url: 'https://twitch.tv/bravo' });
    expect(await (await request('/teams/bravo')).text()).not.toContain('twitch.tv');
  });

  it('keeps the team’s own accounts, its club’s shown where it gives none', async () => {
    const { db, request, logIn, post } = site();
    db.update(schema.club)
      .set({
        socialsJson: [
          { label: 'x.com', url: 'https://x.com/BravoClub' },
          { label: 'instagram.com', url: 'https://www.instagram.com/bravo.club' },
        ],
      })
      .where(eq(schema.club.id, bravo(db)?.clubId ?? 0))
      .run();
    await logIn('/teams/bravo/manage');
    const saved = await post('/teams/bravo/manage/profile', {
      handle_x: 'https://x.com/BravoR6',
      handle_instagram: '',
      handle_bluesky: '',
    });
    expect(where(saved)).toBe('/teams/bravo/manage?done=profile');
    const page = await (await request('/teams/bravo/manage')).text();
    expect(page).toMatch(/id="handle_x"[^>]*placeholder="@BravoClub"[^>]*value="BravoR6"/);
    expect(page).toMatch(/id="handle_instagram"[^>]*placeholder="@bravo\.club"[^>]*value=""/);
    const refused = await post('/teams/bravo/manage/profile', { handle_x: 'two words' });
    expect(where(refused)).toBe('/teams/bravo/manage?error=invalid_handle');
  });

  it('shows the form closed to a coach, and refuses theirs', async () => {
    const { db, request, logIn, post } = site();
    addTeamMember(db, STAFF, { teamId: 2, member: CHLOE, role: 'coach' }, 100);
    await logIn('/teams/bravo/manage', 'code-chloe');
    const page = await (await request('/teams/bravo/manage')).text();
    expect(page).toMatch(/<fieldset\s+disabled>/);
    const refused = await post('/teams/bravo/manage/identity', {
      name: 'Coached',
      tag: 'BRV',
      club_colors: '1',
    });
    expect(refused.status).toBe(403);
    expect(bravo(db)?.name).toBe('Bravo');
  });

  it('shows the name the team’s Discord role takes, where Ligo runs the server', async () => {
    const { db, request, logIn } = site();
    for (const row of db.select().from(schema.competition).all()) {
      const ruleset = rulesetSchema.parse(row.rulesetJson);
      db.update(schema.competition)
        .set({
          rulesetJson: {
            ...ruleset,
            discord: { ...ruleset.discord, manage: true, team_role_template: '🔥 {tag} • {name}' },
          },
        })
        .where(eq(schema.competition.id, row.id))
        .run();
    }
    await logIn('/teams/bravo/manage');
    const page = await (await request('/teams/bravo/manage')).text();
    expect(page).toContain('« 🔥 BRV • Bravo »');
  });
});
