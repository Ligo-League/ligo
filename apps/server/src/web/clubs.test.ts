import { schema } from '@ligo/db';
import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { pngForTests } from '../services/logo.ts';
import { listTeamStaff } from '../services/team-staff.ts';
import { registrationDatabase, TEST_GUILD } from '../testing.ts';
import { testSite } from './testing.ts';

// Clubs and rosters before any competition (M-33): created on the website, owned by their
// creator, and managed by their own officials without league staff.

const BEN = { id: '700000000000000002', displayName: 'Ben' };
const STRANGER = { id: '700000000000000004', displayName: 'Stranger' };
const FORM = {
  org: '1',
  title: 'r6',
  club_name: 'Kairos Esport',
  club_city: 'Lyon',
  club_legal_status: '',
  club_socials: '',
  club_discord: '',
  roster_name: 'Kairos',
  roster_tag: 'KRS',
  color_1: '#112233',
  color_2: '#FFFFFF',
};

function site() {
  const browser = testSite({ users: { 'code-ben': BEN, 'code-stranger': STRANGER } });
  browser.gateway.usernames.set(`${TEST_GUILD}:ben`, BEN);
  const kairos = () =>
    browser.db.select().from(schema.team).where(eq(schema.team.slug, 'kairos')).get();
  const officials = () =>
    listTeamStaff(browser.db, kairos()?.id ?? 0).map((member) => [member.displayName, member.role]);
  return { ...browser, kairos, officials };
}
const where = (response: Response) => response.headers.get('location');

describe('/clubs/new', () => {
  it('asks to log in, then creates the club and its first roster, owned by the creator', async () => {
    const { request, logIn, post, kairos, officials } = site();
    expect(where(await request('/clubs/new'))).toBe('/auth/login?next=%2Fclubs%2Fnew');
    await logIn('/clubs/new');
    const form = await (await request('/clubs/new')).text();
    expect(form).toContain('Créer un club');
    expect(form).toContain('<input type="hidden" name="title" value="r6" />');

    // Straight to the players' tab: inviting them is the next step.
    expect(where(await post('/clubs/new', FORM))).toBe('/teams/kairos/manage/players?done=created');
    expect(kairos()).toMatchObject({ name: 'Kairos', tag: 'KRS', title: 'r6' });
    expect(officials()).toEqual([['Ana', 'owner']]);
    const page = await (await request('/teams/kairos/manage/players?done=created')).text();
    expect(page).toContain('C’est créé');
    expect(page).toContain('ne joue encore dans aucune compétition');
    expect(page).toContain('href="/clubs/kairos-esport/rosters/new"');
    // The club's public page still answers at its own address.
    expect((await request('/clubs/kairos-esport')).status).toBe(200);
  });

  it('is offered from the home page while a league takes registrations, and only then', async () => {
    const open = testSite({ db: registrationDatabase() });
    const home = await (await open.request('/')).text();
    expect(home).toContain('Inscriptions ouvertes');
    expect(home).toContain('href="/clubs/new"');
    expect(home).toContain('href="/mlb-group/lfr/register"');
    expect(await (await testSite().request('/')).text()).not.toContain('Inscriptions ouvertes');
  });

  it('shows the steps to register while its league takes registrations', async () => {
    const browser = testSite({ db: registrationDatabase(), users: { 'code-ben': BEN } });
    await browser.logIn('/clubs/new');
    await browser.post('/clubs/new', FORM);
    const page = await (await browser.request('/teams/kairos/manage/players')).text();
    expect(page).toContain('S’inscrire : LFR');
    expect(page).toContain('0 joueur(s), 5 au moins');
    expect(page).toContain('href="/mlb-group/lfr/register"');
  });

  it('shows what to fix, keeping what was typed', async () => {
    const { logIn, post, kairos } = site();
    await logIn('/clubs/new');
    const refused = await post('/clubs/new', { ...FORM, club_name: 'Bravo', roster_tag: 'BRV' });
    expect(refused.status).toBe(400);
    const page = await refused.text();
    expect(page).toContain('value="Kairos"');
    expect(kairos()).toBeUndefined();
    const reserved = await post('/clubs/new', { ...FORM, club_name: 'New' });
    expect(reserved.status).toBe(400);
  });
});

describe('a roster in no competition', () => {
  async function created() {
    const browser = site();
    await browser.logIn('/clubs/new');
    await browser.post('/clubs/new', FORM);
    return browser;
  }

  it('is changed at once by its officials, a username found on the group’s servers', async () => {
    const { post, request, officials, db } = await created();
    // No league staff, so no requests and no such tab.
    const page = await (await request('/teams/kairos/manage/officials')).text();
    expect(page).not.toContain('href="/teams/kairos/manage/requests"');
    expect((await request('/teams/kairos/manage/requests')).status).toBe(404);
    expect(
      where(await post('/teams/kairos/manage/add', { username: 'Ben', role: 'manager' })),
    ).toBe('/teams/kairos/manage/officials?done=changed');
    expect(officials()).toEqual([
      ['Ana', 'owner'],
      ['Ben', 'manager'],
    ]);
    expect(db.select().from(schema.request).all()).toEqual([]);
  });

  it('follows the core rules: a manager may not hand the club over, and may leave', async () => {
    const { post, jar, logIn, officials } = await created();
    await post('/teams/kairos/manage/add', { username: 'ben', role: 'manager' });
    jar.clear();
    await logIn('/teams/kairos/manage', 'code-ben');
    expect(where(await post('/teams/kairos/manage/owner', { username: 'ben' }))).toBe(
      '/teams/kairos/manage/officials?error=owner_only',
    );
    expect(where(await post('/teams/kairos/manage/leave', { confirm: 'yes' }))).toBe('/me?left=1');
    expect(officials()).toEqual([['Ana', 'owner']]);
  });

  it('is for its own officials only', async () => {
    const { request, post, jar, logIn, officials } = await created();
    jar.clear();
    await logIn('/teams/kairos/manage', 'code-stranger');
    expect((await request('/teams/kairos/manage')).status).toBe(403);
    expect(
      (await post('/teams/kairos/manage/add', { username: 'ben', role: 'coach' })).status,
    ).toBe(403);
    expect((await request('/clubs/kairos-esport/rosters/new')).status).toBe(403);
    expect(officials()).toEqual([['Ana', 'owner']]);
  });

  it('lets the club’s officials add another roster', async () => {
    const { request, post, db } = await created();
    expect((await request('/clubs/kairos-esport/rosters/new')).status).toBe(200);
    const added = await post('/clubs/kairos-esport/rosters', {
      title: 'r6',
      roster_name: 'Kairos Academy',
      roster_tag: 'KRSA',
      color_1: '#000000',
      color_2: '#FF0000',
    });
    expect(where(added)).toBe('/teams/kairos-academy/manage?done=created');
    expect(
      db.select().from(schema.team).where(eq(schema.team.slug, 'kairos-academy')).get(),
    ).toMatchObject({
      tag: 'KRSA',
      colorsJson: ['#000000', '#FF0000'],
    });
  });
});

describe('/clubs/:slug/manage', () => {
  async function created() {
    const browser = site();
    await browser.logIn('/clubs/new');
    await browser.post('/clubs/new', FORM);
    return browser;
  }
  const DETAILS = {
    club_name: 'Kairos Gaming',
    club_city: 'Lyon',
    club_legal_status: 'association_1901',
    club_handle_x: '@KairosGG',
    club_socials: 'https://twitch.tv/kairos',
    club_discord: 'https://discord.gg/kairos',
    color_1: '#FF0000',
    color_2: '#000000',
  };

  it('is reached from the club’s page by its officials only', async () => {
    const { request, jar, logIn } = await created();
    const button = 'href="/clubs/kairos-esport/manage"';
    expect(await (await request('/clubs/kairos-esport')).text()).toContain(button);
    expect(await (await request('/teams/kairos/manage')).text()).toContain(button);
    expect((await request('/clubs/kairos-esport/manage')).status).toBe(200);
    jar.clear();
    await logIn('/clubs/kairos-esport', 'code-stranger');
    expect(await (await request('/clubs/kairos-esport')).text()).not.toContain(button);
    expect((await request('/clubs/kairos-esport/manage')).status).toBe(403);
  });

  it('changes the club at once, and leads its old address to the new one', async () => {
    const { request, post, db } = await created();
    const saved = await post('/clubs/kairos-esport/manage', DETAILS);
    expect(where(saved)).toBe('/clubs/kairos-gaming/manage?done=details');
    expect(
      db.select().from(schema.club).where(eq(schema.club.slug, 'kairos-gaming')).get(),
    ).toMatchObject({
      name: 'Kairos Gaming',
      legalStatus: 'association_1901',
      colorsJson: ['#FF0000', '#000000'],
      discordUrl: 'https://discord.gg/kairos',
    });
    expect(where(await request('/clubs/kairos-esport'))).toBe('/clubs/kairos-gaming');
    const form = await (await request('/clubs/kairos-gaming/manage')).text();
    expect(form).toMatch(/name="club_handle_x"[^>]*value="KairosGG"/);
    expect(form).toMatch(/<textarea[^>]*>https:\/\/twitch\.tv\/kairos<\/textarea>/);
    // Its roster keeps its own name.
    expect((await request('/teams/kairos')).status).toBe(200);
    const refused = await post('/clubs/kairos-gaming/manage', { ...DETAILS, club_discord: 'x' });
    expect(refused.status).toBe(400);
    expect(await refused.text()).toContain('L’invitation Discord commence par https://.');
  });

  it('takes a new logo for the club', async () => {
    const { postFile, db } = await created();
    const png = new Uint8Array(pngForTests({ width: 256, height: 256, colorType: 6 }));
    const sent = await postFile(
      '/clubs/kairos-esport/manage/logo',
      {},
      { logo: new File([png], 'logo.png', { type: 'image/png' }) },
    );
    expect(where(sent)).toBe('/clubs/kairos-esport/manage?done=logo');
    expect(
      db.select().from(schema.club).where(eq(schema.club.slug, 'kairos-esport')).get()?.logoKey,
    ).toMatch(/^logos\/club-kairos-esport-[0-9a-f]{8}\.png$/);
  });

  it('takes a version of the club’s logo for dark backgrounds, and removes it (M-65)', async () => {
    const { postFile, post, request, db } = await created();
    const png = new Uint8Array(pngForTests({ width: 256, height: 256, colorType: 6 }));
    const file = () => ({ logo: new File([png], 'logo.png', { type: 'image/png' }) });
    const club = () =>
      db.select().from(schema.club).where(eq(schema.club.slug, 'kairos-esport')).get();
    await postFile('/clubs/kairos-esport/manage/logo', {}, file());
    expect(await (await request('/clubs/kairos-esport/manage')).text()).toContain(
      'action="/clubs/kairos-esport/manage/logo-dark"',
    );
    expect(where(await postFile('/clubs/kairos-esport/manage/logo-dark', {}, file()))).toBe(
      '/clubs/kairos-esport/manage?done=logo_dark',
    );
    expect(club()?.logoDarkKey).toMatch(/^logos\/club-kairos-esport-dark-[0-9a-f]{8}\.png$/);
    expect(where(await post('/clubs/kairos-esport/manage/logo-dark', { remove: '1' }))).toBe(
      '/clubs/kairos-esport/manage?done=logo_dark',
    );
    expect(club()?.logoDarkKey).toBeNull();
  });
});
