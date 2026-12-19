import { schema } from '@ligo/db';
import { eq } from 'drizzle-orm';
import { describe, expect, it, vi } from 'vitest';
import { fakeEvidenceStore } from '../assets/evidence-store.ts';
import { fakeAssetStore, PNG_HEADER_FOR_TESTS } from '../assets/store.ts';
import { pngForTests } from '../services/logo.ts';
import { fakeGateway } from '../discord/testing.ts';
import { setTeamOwner } from '../services/team-staff.ts';
import { cupMatchDatabase, leagueDatabase, TEST_GUILD, TEST_STAFF_ROLE } from '../testing.ts';
import { RESERVED_ORG_SLUGS } from '../services/paths.ts';
import { createWebApp, loadStaticFiles, type WebDeps } from './app.ts';

// The public pages through HTTP, against the league of leagueDatabase(): LFR's Saison 3, with
// Alpha Esport, Bravo and Charlie in Ligue 1, Xray and Yankee in Ligue 2.

const FILES = {
  css: 'body {}',
  htmx: '/* htmx */',
  colors: '/* colors */',
  statPaste: '/* paste */',
  theme: '/* theme */',
};

function site(overrides: Partial<WebDeps> = {}) {
  const db = leagueDatabase();
  const logger = { error: vi.fn() };
  const app = createWebApp({
    db,
    assets: fakeAssetStore(),
    evidence: fakeEvidenceStore(),
    locale: 'fr',
    files: FILES,
    logger,
    login: null,
    roles: () => Promise.resolve([]),
    gateway: fakeGateway(),
    botInstallUrl: null,
    discordReady: () => true,
    now: () => 1_800_000_000_000,
    ...overrides,
  });
  const get = async (path: string) => {
    const response = await app.request(path);
    return { status: response.status, headers: response.headers, text: await response.text() };
  };
  return { db, app, get, logger };
}

describe('the look chosen by hand (M-65)', () => {
  const withCookie = async (cookie: string | null) => {
    const { app } = site();
    const response = await app.request('/', cookie ? { headers: { Cookie: cookie } } : {});
    return response.text();
  };
  const pressed = (page: string) =>
    [...page.matchAll(/data-theme-choice="(\w+)"\s+aria-pressed="true"/g)].map((m) => m[1]);

  it('follows the system setting without a choice, and offers the switch to the script', async () => {
    const page = await withCookie(null);
    expect(page).toContain('<html lang="fr">');
    expect(page).toMatch(/<script src="\/static\/theme\.js\?v=[0-9a-f]{10}" defer><\/script>/);
    expect(page).toMatch(/<div\s+class="theme"[^>]*\bhidden\b/);
    expect(pressed(page)).toEqual(['auto']);
  });

  it.each(['light', 'dark'] as const)('draws the page %s when the cookie says so', async (look) => {
    const page = await withCookie(`ligo_theme=${look}`);
    expect(page).toContain(`<html lang="fr" data-theme="${look}">`);
    expect(pressed(page)).toEqual([look]);
  });

  it('ignores any other value of the cookie', async () => {
    for (const value of ['blue', 'dark"><script>', 'DARK', '']) {
      const page = await withCookie(`ligo_theme=${encodeURIComponent(value)}`);
      expect(page).toContain('<html lang="fr">');
      expect(pressed(page)).toEqual(['auto']);
    }
  });
});

describe('the home page', () => {
  it('lists the leagues and links each season', async () => {
    const { get } = site();
    const page = await get('/');
    expect(page.status).toBe(200);
    expect(page.headers.get('content-type')).toContain('text/html');
    expect(page.text).toContain('<html lang="fr">');
    expect(page.text).toContain('<span class="cn">LFR</span>');
    expect(page.text).toMatch(/<a\s+href="\/mlb-group\/lfr\/saison-3"\s*>Saison 3<\/a/);
    expect(page.text).toContain('En cours');
  });

  it('sends the headers that keep it out of frames and type sniffing', async () => {
    const { headers } = await site().get('/');
    expect(headers.get('x-frame-options')).toBe('DENY');
    expect(headers.get('x-content-type-options')).toBe('nosniff');
  });

  it("gives the browser tab Ligo's mark as its icon", async () => {
    const { text } = await site().get('/');
    // Inline, so the policy's `img-src data:` must keep allowing it.
    expect(text).toMatch(
      /<link rel="icon" type="image\/svg\+xml" href="data:image\/svg\+xml,%3Csvg/,
    );
  });

  it('describes itself to link previews (Discord, X), with Ligo’s logo at a full address', async () => {
    const { text } = await site().get('/');
    const description =
      'Ligo, la plateforme des ligues esport : classements, calendriers, résultats et statistiques.';
    expect(text).toContain(`<meta name="description" content="${description}" />`);
    expect(text).toContain('<meta property="og:site_name" content="Ligo" />');
    expect(text).toContain('<meta property="og:type" content="website" />');
    expect(text).toContain('<meta property="og:locale" content="fr_FR" />');
    expect(text).toContain('<meta property="og:title" content="Les ligues" />');
    expect(text).toContain(`<meta property="og:description" content="${description}" />`);
    expect(text).toContain('<meta property="og:url" content="http://localhost/" />');
    // A crawler cannot resolve a relative address.
    expect(text).toContain(
      '<meta property="og:image" content="http://localhost/static/brand/ligo.png" />',
    );
    expect(text).toContain('<meta property="og:image:alt" content="Logo de Ligo" />');
    // A small picture beside the text, not a wide banner.
    expect(text).toContain('<meta name="twitter:card" content="summary" />');
    // Discord colours the preview's edge with it: Ligo's charcoal outside a league.
    expect(text).toContain('<meta name="theme-color" content="#222527" />');
  });
});

describe('link previews of a league', () => {
  it('name the league and its organisation', async () => {
    const { text } = await site().get('/mlb-group/lfr/saison-3');
    expect(text).toContain('<meta property="og:title" content="LFR — Saison 3" />');
    expect(text).toContain(
      '<meta property="og:description" content="LFR, par MLB Group : classement, calendrier, résultats et statistiques sur Ligo." />',
    );
    expect(text).toContain(
      '<meta property="og:url" content="http://localhost/mlb-group/lfr/saison-3" />',
    );
  });
});

describe('the logo for link previews', () => {
  it('is a PNG the server serves from the real static files', async () => {
    const { app, get } = site({ files: await loadStaticFiles() });
    const response = await app.request('/static/brand/ligo.png');
    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toBe('image/png');
    const bytes = new Uint8Array(await response.arrayBuffer());
    expect([...bytes.subarray(0, 4)]).toEqual([0x89, 0x50, 0x4e, 0x47]);
    expect((await get('/static/brand/other.png')).status).toBe(404);
  });
});

describe('a season page', () => {
  it('shows the standings of each division, the latest results and the matches to play', async () => {
    const { text, status } = await site().get('/mlb-group/lfr/saison-3');
    expect(status).toBe(200);
    expect(text).toContain('<title>LFR — Saison 3 · Ligo</title>');
    expect(text).toContain('<h2>Ligue 1</h2>');
    expect(text).toContain('<h2>Ligue 2</h2>');
    // Alpha first with 6 points, then Charlie and Bravo.
    expect(text.indexOf('Alpha Esport')).toBeLessThan(text.indexOf('Charlie'));
    expect(text).toMatch(/>7<\/span>–<span[^>]*>4</);
    expect(text).toContain('Forfait de Charlie');
    expect(text).toContain('Horaire à fixer');
    expect(text).toContain('href="/teams/bravo"');
    expect(text).toContain('href="/matches/3"');
    // The competition's bar, with its tabs.
    expect(text).toContain('href="/mlb-group/lfr/saison-3/standings"');
    expect(text).toContain('href="/mlb-group/lfr/saison-3/calendar"');
  });

  it('lists a cup result among the latest, on the home page too, marked with its round', async () => {
    // The semi-final between seeds 2 and 3.
    const { db, id } = cupMatchDatabase();
    db.update(schema.match)
      .set({
        status: 'validated',
        scheduledAt: Date.UTC(2026, 11, 8, 20),
        validatedAt: Date.UTC(2026, 11, 8, 22),
      })
      .where(eq(schema.match.id, id))
      .run();
    db.insert(schema.game)
      .values({ matchId: id, n: 1, bansJson: [], scoreA: 7, scoreB: 5, status: 'final' })
      .run();
    const { get } = site({ db });
    for (const path of ['/', '/mlb-group/lfr/saison-3']) {
      const { text } = await get(path);
      expect(text).toContain('<span class="mr-t">1/2</span>');
      expect(text).toContain(`href="/matches/${String(id)}"`);
    }
  });

  it('has a standings tab and a calendar tab, by week', async () => {
    const { get } = site();
    const standings = await get('/mlb-group/lfr/saison-3/standings');
    expect(standings.status).toBe(200);
    expect(standings.text).toContain('Forme');
    const calendar = await get('/mlb-group/lfr/saison-3/calendar');
    expect(calendar.text).toContain('Semaine 3');
    const one = await get('/mlb-group/lfr/saison-3/calendar?division=Ligue%202');
    expect(one.text).toContain('<span aria-current="true">Ligue 2</span>');
  });

  it('shows a forfeit by both teams without a winner', async () => {
    const db = leagueDatabase();
    db.update(schema.game).set({ forfeitSide: 'both' }).where(eq(schema.game.matchId, 2)).run();
    const { text } = await site({ db }).get('/mlb-group/lfr/saison-3/calendar');
    expect(text).toContain('Forfait des deux équipes');
    expect(text).not.toContain('Forfait de Charlie');
  });

  it('answers 404 for an unknown competition or season', async () => {
    const { get } = site();
    for (const path of ['/c/lfv/saison-3', '/mlb-group/lfr/saison-9']) {
      const page = await get(path);
      expect(page.status).toBe(404);
      expect(page.text).toContain('Page introuvable');
    }
  });
});

describe('a team page', () => {
  it('shows the team, its officials and its matches', async () => {
    const { db, get } = site();
    const staff = {
      guildId: TEST_GUILD,
      user: { id: '222222222222222222', displayName: 'Léa Staff' },
      memberRoleIds: [TEST_STAFF_ROLE],
    };
    setTeamOwner(
      db,
      staff,
      { teamId: 1, member: { id: '700000000000000001', displayName: 'Ana' } },
      1,
    );
    const { text, status } = await get('/teams/alpha-esport');
    expect(status).toBe(200);
    expect(text).toContain('Alpha Esport <span class="muted">(ALP)</span>');
    expect(text).toContain('Ana');
    expect(text).toContain('Propriétaire');
    expect(text).toMatch(/<a href="\/mlb-group\/lfr\/saison-3"\s*>LFR · Saison 3 · Ligue 1<\/a/);
    expect(text).toMatch(/>7<\/span>–<span[^>]*>4</);
    // No Discord ID on a public page.
    expect(text).not.toContain('700000000000000001');
  });

  it('links the club, and its other rosters', async () => {
    const { db, get } = site();
    // Bravo joins Alpha Esport's club: two rosters of one club.
    db.update(schema.team).set({ clubId: 1 }).where(eq(schema.team.tag, 'BRV')).run();
    const { text } = await get('/teams/alpha-esport');
    expect(text).toMatch(/Club :\s*<a href="\/clubs\/alpha-esport"\s*>Alpha Esport<\/a/);
    expect(text).toMatch(/<a class="tm" href="\/teams\/bravo"[\s\S]*?>Bravo<\/span/);
  });

  it('answers 404 for an unknown team', async () => {
    expect((await site().get('/teams/zulu')).status).toBe(404);
  });

  it('escapes every value from the database', async () => {
    const { db, get } = site();
    db.update(schema.team)
      .set({ name: '<script>alert(1)</script>' })
      .where(eq(schema.team.id, 1))
      .run();
    for (const path of ['/teams/alpha-esport', '/mlb-group/lfr/saison-3', '/matches/1']) {
      const { text } = await get(path);
      expect(text).not.toContain('<script>alert(1)</script>');
      expect(text).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
    }
  });
});

describe('a match page', () => {
  it('shows the result, the map and the bans', async () => {
    const { db, get } = site();
    db.update(schema.game)
      .set({ map: 'Villa', bansJson: [{ side: 'a', map: 'Bank' }] })
      .where(eq(schema.game.matchId, 1))
      .run();
    const { text, status } = await get('/matches/1');
    expect(status).toBe(200);
    expect(text).toContain('LFR · Saison 3 · Ligue 1 · semaine 1');
    expect(text).toContain('Carte 1 : Villa');
    // The ban, with its team, and the map's official picture.
    expect(text).toMatch(
      /<span class="vm-map">Bank<\/span\s*><span class="vm-who">Alpha Esport<\/span>/,
    );
    expect(text).toContain('src="/static/maps/villa.jpg"');
  });

  it('answers 404 for an unknown or malformed match ID', async () => {
    const { get } = site();
    for (const path of ['/matches/999', '/matches/abc', '/matches/0', '/matches/1e3']) {
      expect((await get(path)).status).toBe(404);
    }
  });
});

describe('files', () => {
  it('serves the stylesheet and htmx', async () => {
    const { get } = site();
    const css = await get('/static/site.css');
    expect(css.headers.get('content-type')).toContain('text/css');
    expect(css.text).toBe(FILES.css);
    expect((await get('/static/htmx.min.js')).headers.get('content-type')).toContain(
      'text/javascript',
    );
    const paste = await get('/static/stat-paste.js');
    expect(paste.headers.get('content-type')).toContain('text/javascript');
    expect(paste.text).toBe(FILES.statPaste);
    const theme = await get('/static/theme.js');
    expect(theme.headers.get('content-type')).toContain('text/javascript');
    expect(theme.text).toBe(FILES.theme);
  });

  it('names the stylesheet and scripts with their version, so a deploy is never cached away', async () => {
    const { get } = site();
    const page = (await get('/')).text;
    const version = /\/static\/site\.css\?v=([0-9a-f]{10})"/.exec(page)?.[1];
    expect(version).toBeDefined();
    expect(page).toContain(`/static/htmx.min.js?v=${String(version)}"`);
    expect(page).toContain(`/static/theme.js?v=${String(version)}"`);
    const css = await get(`/static/site.css?v=${String(version)}`);
    expect(css.text).toBe(FILES.css);
    // Another stylesheet, another version.
    const other = site({ files: { ...FILES, css: `${FILES.css} ` } });
    expect((await other.get('/')).text).not.toContain(`?v=${String(version)}`);
  });

  it('serves a prepared logo, and nothing else from the asset folder', async () => {
    const { get } = site({
      assets: fakeAssetStore({
        'logos/alp.png': PNG_HEADER_FOR_TESTS,
        'secret.png': PNG_HEADER_FOR_TESTS,
      }),
    });
    const logo = await get('/logos/alp.png');
    expect(logo.status).toBe(200);
    expect(logo.headers.get('content-type')).toBe('image/png');
    for (const path of [
      '/logos/bravo.png',
      '/logos/ALP.png',
      '/logos/..%2Fsecret.png',
      '/logos/alp.gif',
    ]) {
      expect((await get(path)).status).toBe(404);
    }
  });

  it('serves a logo for each look: its dark version, or itself adapted if it would vanish (M-65)', async () => {
    const logo = new Uint8Array(pngForTests({ width: 64, height: 64, colorType: 6, notch: true }));
    const dark = new Uint8Array(pngForTests({ width: 64, height: 32, colorType: 6 }));
    const { app, db } = site({
      assets: fakeAssetStore({
        'logos/alp.png': logo,
        'logos/alp-dark.png': dark,
        'logos/bravo.png': logo,
      }),
    });
    db.update(schema.team)
      .set({ logoKey: 'logos/alp.png', logoDarkKey: 'logos/alp-dark.png' })
      .where(eq(schema.team.id, 1))
      .run();
    const bytes = async (path: string) => {
      const response = await app.request(path);
      expect(response.status, path).toBe(200);
      expect(response.headers.get('content-type')).toBe('image/png');
      return new Uint8Array(await response.arrayBuffer());
    };
    // Pages carry both, and the stylesheet shows the one of the look.
    const home = await (await app.request('/')).text();
    expect(home).toMatch(/class="badge logo-l"\s+src="\/logos\/light\/alp\.png"/);
    expect(home).toMatch(/class="badge logo-d"\s+src="\/logos\/dark\/alp\.png"/);
    expect(await bytes('/logos/dark/alp.png')).toEqual(dark);
    // A white logo reads on a dark page as it is, and would vanish on a light one.
    expect(await bytes('/logos/dark/bravo.png')).toEqual(logo);
    const adapted = await bytes('/logos/light/bravo.png');
    expect(adapted).not.toEqual(logo);
    expect(new DataView(adapted.buffer).getUint32(16)).toBe(128);
    expect(await bytes('/logos/light/alp.png')).toEqual(adapted);
    for (const path of [
      '/logos/dark/nobody.png',
      '/logos/dark/..%2Falp.png',
      '/logos/dark/x.gif',
      '/logos/light/nobody.png',
      '/logos/light/..%2Falp.png',
    ]) {
      expect((await app.request(path)).status, path).toBe(404);
    }
  });

  it('reads the real stylesheet and the pinned htmx', async () => {
    const files = await loadStaticFiles();
    expect(files.css).toContain(':root');
    expect(files.htmx).toContain('htmx');
    expect(files.statPaste).toContain('data-stat-grid');
    expect(files.overlayBeta).toContain('obsSourceActiveChanged');
  });
});

describe('errors', () => {
  it('answers 404 for an unknown path, and a page that says nothing of a failure', async () => {
    const { get, logger, db } = site();
    expect((await get('/nowhere')).status).toBe(404);
    // A database fault while rendering a page.
    db.$client.close();
    const failed = await get('/');
    expect(failed.status).toBe(500);
    expect(failed.text).toContain('Le site a rencontré un problème');
    expect(failed.text).not.toContain('database');
    expect(logger.error).toHaveBeenCalledOnce();
  });
});

describe('a club page', () => {
  it('lists the club’s rosters and where each plays', async () => {
    const { db, get } = site();
    db.update(schema.team).set({ clubId: 1 }).where(eq(schema.team.tag, 'XRA')).run();
    const { text, status } = await get('/clubs/alpha-esport');
    expect(status).toBe(200);
    expect(text).toContain('<h1>Alpha Esport</h1>');
    expect(text).toMatch(/href="\/teams\/alpha-esport"[\s\S]*?>Alpha Esport<\/span/);
    expect(text).toMatch(/href="\/teams\/xray"[\s\S]*?>Xray<\/span/);
    expect(text).toMatch(/LFR · Saison 3 · Ligue 2/);
  });

  it('answers 404 for an unknown club', async () => {
    expect((await site().get('/clubs/zulu')).status).toBe(404);
  });
});

// Competitions live under their organisation since phase 3f-5 (design doc section 7).
describe('competition addresses', () => {
  it('serve a season under its organisation, and nothing under another', async () => {
    const { get } = site();
    expect((await get('/mlb-group/lfr/saison-3')).status).toBe(200);
    expect((await get('/other-group/lfr/saison-3')).status).toBe(404);
  });

  it('send the old /c/ addresses to the new ones for good, with the rest of the address', async () => {
    const { app } = site();
    const old = await app.request('/c/lfr/saison-3');
    expect(old.status).toBe(301);
    expect(old.headers.get('location')).toBe('/mlb-group/lfr/saison-3');
    const rules = await app.request('/c/lfr/rules/2?x=1');
    expect(rules.headers.get('location')).toBe('/mlb-group/lfr/rules/2?x=1');
    expect((await app.request('/c/nope/saison-3')).status).toBe(404);
  });

  it('send MBL Group’s addresses, a typo, to MLB Group’s for good (migration 0026)', async () => {
    const { app } = site();
    const old = await app.request('/mbl-group/lfr/rules/2?x=1');
    expect(old.status).toBe(301);
    expect(old.headers.get('location')).toBe('/mlb-group/lfr/rules/2?x=1');
  });

  it("keep every fixed first segment of the site's routes out of organisation slugs", () => {
    const { app } = site();
    const first = new Set(
      app.routes
        .map((route) => route.path.split('/')[1] ?? '')
        .filter((segment) => segment !== '' && !segment.startsWith(':') && segment !== '*'),
    );
    for (const segment of first) expect(RESERVED_ORG_SLUGS, segment).toContain(segment);
  });
});
