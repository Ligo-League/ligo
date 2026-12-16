import { schema } from '@ligo/db';
import { describe, expect, it } from 'vitest';
import { TEST_GUILD, TEST_STAFF_ROLE } from '../testing.ts';
import { ANA, TEST_ORIGIN, testSite } from './testing.ts';

// The league's Discord server on the website (maintainer, 15 November 2026): for whoever may
// manage the league's server.

const ADMINS_ROLE = '300000000000000003';
const INVITE = 'https://discord.gg/lfr';

function site() {
  const browser = testSite();
  browser.gateway.guilds.set(TEST_GUILD, {
    name: 'LFR Staging',
    roles: [
      { id: ADMINS_ROLE, name: 'Admins' },
      { id: TEST_STAFF_ROLE, name: 'Staff' },
    ],
    managers: [ANA.id],
  });
  browser.gateway.invites.set(INVITE, { guildId: TEST_GUILD, expiresAt: null });
  return browser;
}

describe('the league’s Discord settings', () => {
  it('asks to log in, then shows the server, its roles and the invitation to whoever manages it', async () => {
    const { request, logIn } = site();
    const anonymous = await request('/mlb-group/lfr/discord');
    expect(anonymous.headers.get('location')).toBe('/auth/login?next=%2Fmlb-group%2Flfr%2Fdiscord');
    await logIn('/mlb-group/lfr/discord');
    const page = await request('/mlb-group/lfr/discord');
    expect(page.status).toBe(200);
    const text = await page.text();
    expect(text).toContain('<h1>Serveur Discord — LFR</h1>');
    expect(text).toMatch(new RegExp(`<option\\s+value="${TEST_STAFF_ROLE}"\\s+selected`));
    expect(text).toContain('href="https://discord.com/oauth2/authorize?client_id=1"');
    // Their own page links to it.
    expect(await (await request('/me')).text()).toContain('<a href="/mlb-group/lfr/discord"');
  });

  it('saves the role and the invitation, and says what is wrong otherwise', async () => {
    const { db, request, logIn, post } = site();
    await logIn('/mlb-group/lfr/discord');
    const fields = { guild_id: TEST_GUILD, staff_role: ADMINS_ROLE };
    const refused = await post('/mlb-group/lfr/discord', {
      ...fields,
      invite_url: 'https://discord.gg/gone',
    });
    expect(refused.status).toBe(400);
    const text = await refused.text();
    expect(text).toContain('Ce lien n’est pas une invitation Discord valable.');
    expect(text).toContain('value="https://discord.gg/gone"');

    const saved = await post('/mlb-group/lfr/discord', {
      ...fields,
      invite_url: INVITE,
      'match_channel_roles[]': ADMINS_ROLE,
    });
    expect(saved.headers.get('location')).toBe('/mlb-group/lfr/discord?saved=1');
    // The staff role is in every match channel already: it is not kept twice.
    expect(db.select().from(schema.leagueGuild).get()).toMatchObject({
      staffRoleId: ADMINS_ROLE,
      inviteUrl: INVITE,
      matchChannelRoleIdsJson: [],
    });
    const after = await (await request('/mlb-group/lfr/discord?saved=1')).text();
    expect(after).toContain('Réglages enregistrés.');
    expect(after).toContain('Rôles ajoutés à chaque salon de match');

    // M-60: a role such as the commentators' is ticked, and stays ticked.
    await post('/mlb-group/lfr/discord', {
      guild_id: TEST_GUILD,
      staff_role: TEST_STAFF_ROLE,
      invite_url: INVITE,
      'match_channel_roles[]': ADMINS_ROLE,
    });
    expect(db.select().from(schema.leagueGuild).get()?.matchChannelRoleIdsJson).toEqual([
      ADMINS_ROLE,
    ]);
    expect(await (await request('/mlb-group/lfr/discord')).text()).toMatch(
      new RegExp(`name="match_channel_roles\\[\\]"\\s+value="${ADMINS_ROLE}"\\s+checked`),
    );
  });

  it('is closed to anyone who may not manage the server, and to forged forms', async () => {
    const { db, request, logIn, post, gateway } = site();
    await logIn('/mlb-group/lfr/discord');
    const fields = { guild_id: TEST_GUILD, staff_role: ADMINS_ROLE, invite_url: INVITE };
    expect(
      (
        await request('/mlb-group/lfr/discord', {
          method: 'POST',
          headers: { Origin: TEST_ORIGIN, 'Content-Type': 'application/x-www-form-urlencoded' },
          body: new URLSearchParams({ ...fields, _csrf: 'forged' }),
        })
      ).status,
    ).toBe(403);
    gateway.guilds.set(TEST_GUILD, { name: 'LFR Staging', roles: [], managers: [] });
    expect((await request('/mlb-group/lfr/discord')).status).toBe(403);
    expect((await post('/mlb-group/lfr/discord', fields)).status).toBe(403);
    expect(db.select().from(schema.leagueGuild).get()?.staffRoleId).toBe(TEST_STAFF_ROLE);
    expect(await (await request('/me')).text()).not.toContain('/mlb-group/lfr/discord');
    expect((await request('/c/nope/discord')).status).toBe(404);
    gateway.failing = true;
    expect((await request('/mlb-group/lfr/discord')).status).toBe(502);
  });

  it('lets the organisation’s owner link the first server', async () => {
    const { db, request, logIn, post, gateway } = site();
    db.delete(schema.leagueGuild).run();
    db.update(schema.org).set({ ownerDiscordUserId: ANA.id }).run();
    await logIn('/mlb-group/lfr/discord');
    const page = await (await request('/mlb-group/lfr/discord')).text();
    expect(page).toContain('n’a pas encore de serveur Discord');
    expect(page).not.toContain('La ligue quittera son serveur actuel');
    const saved = await post('/mlb-group/lfr/discord', {
      guild_id: TEST_GUILD,
      staff_role: TEST_STAFF_ROLE,
      invite_url: INVITE,
    });
    expect(saved.headers.get('location')).toBe('/mlb-group/lfr/discord?saved=1');
    expect(db.select().from(schema.leagueGuild).get()?.guildId).toBe(TEST_GUILD);

    // With no server to offer, the page still says how to add the bot.
    db.delete(schema.leagueGuild).run();
    gateway.guilds.clear();
    const empty = await request('/mlb-group/lfr/discord');
    expect(empty.status).toBe(200);
    const text = await empty.text();
    expect(text).toContain('Ajoute le bot');
    expect(text).not.toContain('name="staff_role"');
  });
});
