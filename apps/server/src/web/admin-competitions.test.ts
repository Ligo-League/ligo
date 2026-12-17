import { schema } from '@ligo/db';
import { and, eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { pngForTests } from '../services/logo.ts';
import { TEST_STAFF_ROLE, requireMoss, requireReplays } from '../testing.ts';
import { ANA, testSite } from './testing.ts';

// Competitions in the admin panel (phase 3h; M-20): MLB Group's owner creates one; the owner and
// LFR's staff (Ana, with the staff role) change LFR's general settings.

const OWNER = { id: '994597181476569170', displayName: 'Owner' };
const where = (response: Response) => response.headers.get('location');

function site() {
  const browser = testSite({ users: { 'code-owner': OWNER } });
  const lfr = () =>
    browser.db.select().from(schema.competition).where(eq(schema.competition.slug, 'lfr')).get();
  return { ...browser, lfr };
}

/** The general form as the page shows it, read back from the page's own inputs. */
async function formOf(page: string): Promise<Record<string, string>> {
  const fields: Record<string, string> = {};
  for (const match of page.matchAll(/<input\s+name="([^"]+)"\s+value="([^"]*)"/g)) {
    fields[match[1] ?? ''] = match[2] ?? '';
  }
  for (const match of page.matchAll(/<select name="([^"]+)">([\s\S]*?)<\/select>/g)) {
    fields[match[1] ?? ''] = /<option value="([^"]*)"\s+selected/.exec(match[2] ?? '')?.[1] ?? '';
  }
  return Promise.resolve(fields);
}

describe('creating a competition', () => {
  it('is for the organisation’s owner, and leads to the new competition’s page', async () => {
    const { request, logIn, post, jar, db } = site();
    await logIn('/admin/mlb-group/new');
    expect((await request('/admin/mlb-group/new')).status).toBe(403);
    jar.clear();
    await logIn('/admin/mlb-group/new', 'code-owner');
    expect(await (await request('/admin/mlb-group')).text()).toContain(
      'href="/admin/mlb-group/new"',
    );
    const create = (fields: Record<string, string>) =>
      post('/admin/mlb-group/new', {
        title: 'valorant',
        name: 'LFV',
        slug: 'lfv',
        participant_mode: 'team',
        ...fields,
      });
    const taken = await create({ slug: 'lfr' });
    expect(taken.status).toBe(400);
    expect(await taken.text()).toContain('Cette adresse est déjà prise.');
    expect(where(await create({}))).toBe('/admin/mlb-group/lfv?done=created');
    expect(
      db
        .select()
        .from(schema.competition)
        .where(and(eq(schema.competition.slug, 'lfv'), eq(schema.competition.title, 'valorant')))
        .get(),
    ).toBeDefined();
    const page = await (await request('/admin/mlb-group/lfv?done=created')).text();
    expect(page).toContain('Reliez maintenant son serveur Discord');
    expect(page).toContain('href="/mlb-group/lfv/discord"');
  });
});

describe('a competition’s general settings', () => {
  it('open to the competition’s staff, and save what they change', async () => {
    const { request, logIn, post, setRoles, lfr } = site();
    await logIn('/admin/mlb-group/lfr');
    expect((await request('/admin/mlb-group/lfr')).status).toBe(403);
    setRoles([TEST_STAFF_ROLE]);
    const response = await request('/admin/mlb-group/lfr');
    expect(response.status).toBe(200);
    const body = await response.text();
    // The name templates' help shows their placeholders as they are typed.
    expect(body).toContain('Serveur Discord');
    expect(body).toContain('{tagA}, {tagB} : les tags des équipes');
    const fields = await formOf(body);
    expect(fields).toMatchObject({
      name: 'LFR',
      'ruleset.result_validation': 'opponent',
      'scheduling.time_zone': 'Europe/Paris',
      'scheduling.auto_slot.weekday': '7',
      'ruleset.discord.channel_template': 'w{week}-{tagA}-{tagB}',
      // League roles (M-69), each colour with its swatch.
      'ruleset.discord.league_roles.division.colors': '#3498db #607d8b',
      'ruleset.discord.league_roles.captain.color': '#1abc9c',
    });
    expect(body).toContain('Salons des équipes');
    expect(body).toContain('Rôles de la ligue');
    expect(body).toContain('style="background: #607d8b"');
    // On by default (`formOf` reads no checkbox: the post below sends them all unticked).
    expect(body).toMatch(/name="ruleset\.discord\.team_channels"\s+value="1"\s+checked/);
    expect(body).toMatch(
      /name="ruleset\.discord\.league_roles\.captain\.on"\s+value="1"\s+checked/,
    );
    // Off by default: the box is not ticked.
    expect(fields['ruleset.discord.manage']).toBeUndefined();
    expect(
      where(
        await post('/admin/mlb-group/lfr', {
          ...fields,
          'ruleset.requests.answer_within_hours': '48',
          'scheduling.auto_slot.weekday': '',
        }),
      ),
    ).toBe('/admin/mlb-group/lfr?done=saved');
    expect(lfr()).toMatchObject({
      rulesetJson: { requests: { answer_within_hours: 48 } },
      schedulingJson: { auto_slot: null },
    });
    // The league roles' names and colours the form showed come back as they were.
    expect(lfr()?.rulesetJson.discord.league_roles).toMatchObject({
      division: { name: 'Équipes {division}', colors: ['#3498db', '#607d8b'] },
      captain: { name: 'Capitaines', color: '#1abc9c' },
      team_staff: { name: 'Staff Équipe', color: '#ffffff' },
    });
    // The admin home leads staff here.
    expect(await (await request('/admin')).text()).toContain('href="/admin/mlb-group/lfr"');
  });

  it('keeps what was typed and names each problem when nothing can be saved', async () => {
    const { request, logIn, post, setRoles, lfr } = site();
    setRoles([TEST_STAFF_ROLE], ANA.id);
    await logIn('/admin/mlb-group/lfr');
    const fields = await formOf(await (await request('/admin/mlb-group/lfr')).text());
    const before = lfr();
    const response = await post('/admin/mlb-group/lfr', {
      ...fields,
      'scheduling.time_zone': 'Mars/Olympus',
      'scheduling.rounds_per_week': '1.5',
    });
    expect(response.status).toBe(400);
    const page = await response.text();
    expect(page).toContain('Rien n’est enregistré');
    expect(page).toContain('value="Mars/Olympus"');
    expect(page).toContain('Un nombre entier.');
    expect(lfr()).toEqual(before);
  });
});

describe('a competition’s images', () => {
  it('take the league’s logo from its staff, show it, and take it away', async () => {
    const { request, logIn, postFile, post, setRoles, lfr, jar } = site();
    // A copy with its own ArrayBuffer, as File takes.
    const png = new Uint8Array(pngForTests({ width: 256, height: 256, colorType: 6 }));
    const upload = (data: Uint8Array) =>
      postFile(
        '/admin/mlb-group/lfr/logo',
        {},
        { logo: new File([new Uint8Array(data)], 'logo.png', { type: 'image/png' }) },
      );
    await logIn('/admin/mlb-group/lfr');
    // Ana is not staff yet.
    expect((await upload(png)).status).toBe(403);
    setRoles([TEST_STAFF_ROLE], ANA.id);
    expect(where(await upload(png))).toBe('/admin/mlb-group/lfr?done=logo');
    const key = lfr()?.logoKey ?? '';
    expect(key).toMatch(/^logos\/competition-\d+-[0-9a-f]{8}\.png$/);
    const page = await (await request('/admin/mlb-group/lfr?done=logo')).text();
    expect(page).toContain(`src="/${key}"`);
    expect(page).toContain('Logo enregistré.');
    expect(where(await upload(new Uint8Array([1, 2, 3])))).toBe(
      '/admin/mlb-group/lfr?error=invalid_logo',
    );
    expect(await (await request('/admin/mlb-group/lfr?error=invalid_logo')).text()).toContain(
      'class="card flash error"',
    );
    expect(lfr()?.logoKey).toBe(key);
    expect(where(await post('/admin/mlb-group/lfr/logo', { remove: '1' }))).toBe(
      '/admin/mlb-group/lfr?done=logo_removed',
    );
    expect(lfr()?.logoKey).toBeNull();
    jar.clear();
    expect((await post('/admin/mlb-group/lfr/logo', { remove: '1' })).status).not.toBe(303);
  });

  it('save whether match pictures show the cup seeds', async () => {
    const { request, logIn, post, setRoles, lfr } = site();
    setRoles([TEST_STAFF_ROLE], ANA.id);
    await logIn('/admin/mlb-group/lfr');
    const fields = await formOf(await (await request('/admin/mlb-group/lfr')).text());
    expect(fields['theme.seed_line']).toBeUndefined();
    await post('/admin/mlb-group/lfr', { ...fields, 'theme.seed_line': 'on' });
    expect(lfr()?.themeJson).toEqual({
      seed_line: true,
      strip_left: '#14306b',
      strip_middle: '#e6e8ea',
      strip_right: '#d3263a',
    });
    expect(await (await request('/admin/mlb-group/lfr')).text()).toMatch(
      /name="theme\.seed_line"[^>]*checked/,
    );
  });
});

describe('a competition’s rules page', () => {
  /** Every input of the page with its value, ticked boxes only, as a browser sends them. */
  const inputsOf = (page: string): Record<string, string> => {
    const fields: Record<string, string> = {};
    for (const match of page.matchAll(/<input\s+name="([^"]+)"\s+value="([^"]*)"/g)) {
      fields[match[1] ?? ''] = match[2] ?? '';
    }
    for (const match of page.matchAll(
      /<input\s+type="checkbox"\s+name="([^"]+)"\s+value="1"\s+checked/g,
    )) {
      fields[match[1] ?? ''] = '1';
    }
    for (const match of page.matchAll(/<select name="([^"]+)">([\s\S]*?)<\/select>/g)) {
      fields[match[1] ?? ''] = /<option value="([^"]*)"\s+selected/.exec(match[2] ?? '')?.[1] ?? '';
    }
    return fields;
  };

  it('shows the rules and saves a change, keeping everything else', async () => {
    const { request, logIn, post, setRoles, lfr, db } = site();
    // As the seed has it: LFR's MOSS players come from the replays, which it requires.
    requireReplays(db);
    setRoles([TEST_STAFF_ROLE], ANA.id);
    await logIn('/admin/mlb-group/lfr/rules');
    expect(await (await request('/admin/mlb-group/lfr')).text()).toContain(
      'href="/admin/mlb-group/lfr/rules"',
    );
    const page = await (await request('/admin/mlb-group/lfr/rules')).text();
    const fields = inputsOf(page);
    expect(fields).toMatchObject({
      'points.outcomes.win': '3',
      'points.forfeit.counts_as_played': '1',
      'tiebreak.criteria.0': 'points',
      'ruleset.mercato.mode': 'windows',
      'ruleset.dispute_reasons.0.key': 'wrong_score',
    });
    const before = lfr();
    expect(
      where(
        await post('/admin/mlb-group/lfr/rules', {
          ...fields,
          'ruleset.mercato.lock_hours': '48',
        }),
      ),
    ).toBe('/admin/mlb-group/lfr/rules?done=saved');
    const after = lfr();
    expect(after?.rulesetJson.mercato.lock_hours).toBe(48);
    expect({ ...after?.rulesetJson, mercato: null }).toEqual({
      ...before?.rulesetJson,
      mercato: null,
    });
    expect(after?.pointsJson).toEqual(before?.pointsJson);
  });

  it('sets the replays and MOSS rules: re-hosts per team, MOSS kept until a date', async () => {
    const { request, logIn, post, setRoles, lfr, db } = site();
    // The seed's LFR asks for both from Season 4 (M-47, M-49), and one re-host per team and game
    // (O-14); the test league turns both off, so they are turned back on here.
    requireMoss(db);
    requireReplays(db);
    setRoles([TEST_STAFF_ROLE], ANA.id);
    await logIn('/admin/mlb-group/lfr/rules');
    const fields = inputsOf(await (await request('/admin/mlb-group/lfr/rules')).text());
    expect(fields).toMatchObject({
      'ruleset.replays.required': '1',
      'ruleset.replays.rehosts_per_team': '1',
      'ruleset.moss.required': '1',
      'ruleset.moss.retention_days': '',
    });
    await post('/admin/mlb-group/lfr/rules', {
      ...fields,
      'ruleset.replays.rehosts_per_team': '2',
      'ruleset.moss.retention_days': '30',
    });
    expect(lfr()?.rulesetJson).toMatchObject({
      replays: { required: true, rehosts_per_team: 2 },
      moss: { required: true, retention_days: 30 },
    });
  });

  it('sets what each figure is worth in the MVP score', async () => {
    const { request, logIn, post, setRoles, lfr, db } = site();
    requireReplays(db);
    setRoles([TEST_STAFF_ROLE], ANA.id);
    await logIn('/admin/mlb-group/lfr/rules');
    const fields = inputsOf(await (await request('/admin/mlb-group/lfr/rules')).text());
    expect(fields).toMatchObject({ 'ruleset.mvp.kills': '1', 'ruleset.mvp.deaths': '-0.5' });
    const save = (values: Record<string, string>) =>
      post('/admin/mlb-group/lfr/rules', { ...fields, ...values });
    await save({ 'ruleset.mvp.kills': '1.5', 'ruleset.mvp.deaths': '-0,75' });
    expect(lfr()?.rulesetJson.mvp).toMatchObject({ kills: 1.5, deaths: -0.75, assists: 0.25 });
    await save({ 'ruleset.mvp.kills': '1.234' });
    await save({ 'ruleset.mvp.kills': 'deux' });
    expect(lfr()?.rulesetJson.mvp.kills).toBe(1.5);
  });

  it('takes MOSS players from the replays only where replays are required', async () => {
    const { request, logIn, post, setRoles, lfr } = site();
    setRoles([TEST_STAFF_ROLE], ANA.id);
    await logIn('/admin/mlb-group/lfr/rules');
    const fields = inputsOf(await (await request('/admin/mlb-group/lfr/rules')).text());
    // An unticked box is not sent.
    const withoutReplays = Object.fromEntries(
      Object.entries(fields).filter(([name]) => name !== 'ruleset.replays.required'),
    );
    const before = lfr()?.rulesetJson;
    await post('/admin/mlb-group/lfr/rules', {
      ...withoutReplays,
      'ruleset.moss.players_from': 'replays',
    });
    expect(lfr()?.rulesetJson).toEqual(before);
    await post('/admin/mlb-group/lfr/rules', {
      ...fields,
      'ruleset.replays.required': 'on',
      'ruleset.moss.players_from': 'replays',
    });
    expect(lfr()?.rulesetJson.moss.players_from).toBe('replays');
  });

  it('says what a veto sequence must hold, and saves nothing', async () => {
    const { request, logIn, post, setRoles, lfr } = site();
    setRoles([TEST_STAFF_ROLE], ANA.id);
    await logIn('/admin/mlb-group/lfr/rules');
    const fields = inputsOf(await (await request('/admin/mlb-group/lfr/rules')).text());
    const before = lfr();
    const response = await post('/admin/mlb-group/lfr/rules', {
      ...fields,
      'ruleset.veto.formats.bo3.sequence': 'A_ban B_ban A_pick',
    });
    expect(response.status).toBe(400);
    expect(await response.text()).toContain('En BO N, une séquence choisit N − 1 cartes');
    expect(lfr()).toEqual(before);
  });
});
