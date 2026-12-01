import { schema } from '@ligo/db';
import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { registrationDatabase, TEST_STAFF_ROLE } from '../testing.ts';
import { ANA, TEST_ORIGIN, testSite } from './testing.ts';

// A season's cup on the website (Coupe de France, maintainer, 1 and 2 December 2026): LFR's staff
// (Ana) seed Season 3's five teams, inviting one by its team, set the rounds and create it; the
// public bracket page then shows the first matches.

const SEASON_3 = '/admin/mlb-group/lfr/seasons/1';
const CUP = `${SEASON_3}/cup`;
const BRACKET = '/mlb-group/lfr/saison-3/bracket';
const where = (response: Response) => response.headers.get('location');

const ROUNDS: [string, string][] = [
  ['best_of[]', '1'],
  ['starts_on[]', '2026-12-02'],
  ['ends_on[]', '2026-12-06'],
  ['agree_days[]', '3'],
  ['fixed_time[]', ''],
  ['best_of[]', '3'],
  ['starts_on[]', '2026-12-07'],
  ['ends_on[]', '2026-12-10'],
  ['agree_days[]', '3'],
  ['fixed_time[]', ''],
  ['best_of[]', '5'],
  ['starts_on[]', '2026-12-20'],
  ['ends_on[]', '2026-12-20'],
  ['agree_days[]', '3'],
  ['fixed_time[]', '20:00'],
];

function site() {
  const db = registrationDatabase();
  const browser = testSite({ db });
  const postAll = async (path: string, fields: [string, string][]) => {
    const page = await (await browser.request('/me')).text();
    const token = /name="_csrf" value="([^"]+)"/.exec(page)?.[1] ?? '';
    return browser.request(path, {
      method: 'POST',
      headers: { Origin: TEST_ORIGIN, 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams([['_csrf', token], ...fields]),
    });
  };
  const asStaff = async () => {
    browser.setRoles([TEST_STAFF_ROLE], ANA.id);
    await browser.logIn(CUP);
  };
  const tagged = (tag: string) => {
    const row = db.select().from(schema.team).where(eq(schema.team.tag, tag)).get();
    if (!row) throw new Error(`no team ${tag}`);
    const placed = db.select().from(schema.slot).where(eq(schema.slot.teamId, row.id)).get();
    return { team: `team:${String(row.id)}`, slot: `slot:${String(placed?.id ?? 0)}` };
  };
  /** ALP, CHA, BRV, XRA by their places, and YAN invited by its team. */
  const seeds = (): [string, string][] => [
    ...['ALP', 'CHA', 'BRV', 'XRA'].map((tag): [string, string] => ['seed[]', tagged(tag).slot]),
    ['seed[]', tagged('YAN').team],
    ['seed[]', ''],
  ];
  return { ...browser, db, postAll, asStaff, seeds };
}

describe('the cup admin page', () => {
  it('is linked from the season page, refused to who is not staff, and suggests the tables', async () => {
    const { request, logIn, setRoles } = site();
    expect(where(await request(CUP))).toBe(`/auth/login?next=${encodeURIComponent(CUP)}`);
    await logIn(CUP);
    expect((await request(CUP)).status).toBe(403);
    setRoles([TEST_STAFF_ROLE], ANA.id);
    expect(await (await request(SEASON_3)).text()).toContain(`href="${CUP}"`);
    const page = await (await request(CUP)).text();
    expect(page).toContain('Têtes de série');
    expect(page).toContain('Alpha Esport (Ligue 1, 1e)');
    // Five teams: a preliminary round, the semi-finals and the final.
    expect(page).toContain('Tour préliminaire');
    expect(page).toContain('Demi-finales');
    expect(page).toContain('Créer la coupe');
  });

  it('creates the cup, then shows it as created, with its bracket public', async () => {
    const { request, postAll, asStaff, seeds, db } = site();
    await asStaff();
    expect(where(await postAll(CUP, [...seeds(), ...ROUNDS]))).toBe(CUP);
    expect(
      db.select().from(schema.stage).where(eq(schema.stage.kind, 'single_elim')).all(),
    ).toHaveLength(1);
    const page = await (await request(CUP)).text();
    expect(page).toContain('La coupe de cette saison est créée.');
    expect(page).toContain(`href="${BRACKET}"`);

    const bracket = await (await request(BRACKET)).text();
    expect(bracket).toContain('LFR · Coupe : Saison 3');
    // Seeds 4 and 5 open; seed 1 waits for their winner, 2 and 3 play.
    expect(bracket).toContain('Xray');
    expect(bracket).toContain('Yankee');
    expect(bracket).toContain('Vainqueur du match 1');
    expect(bracket).toContain('Tour préliminaire');
    expect(bracket).toContain('date fixe');
    expect(await (await request('/mlb-group/lfr/saison-3')).text()).toContain(`href="${BRACKET}"`);
    // Its first match's page names the cup and links back to the bracket.
    const first = db.select().from(schema.match).where(eq(schema.match.bracketNode, 'r1-1')).get();
    const matchPage = await (await request(`/matches/${String(first?.id)}`)).text();
    expect(matchPage).toContain('LFR · Saison 3 · Coupe');
    expect(matchPage).toContain(`href="${BRACKET}"`);
  });

  it('offers a random draw of the seeds, kept in the audit', async () => {
    const { request, postAll, asStaff, seeds, db } = site();
    await asStaff();
    expect(await (await request(CUP)).text()).toContain('Tirage au sort des têtes de série');
    expect(where(await postAll(CUP, [...seeds(), ['draw', '1'], ...ROUNDS]))).toBe(CUP);
    const audit = db.select().from(schema.auditLog).all().at(-1);
    expect(audit).toMatchObject({ action: 'cup.create', afterJson: { draw: true } });
    // The same five teams, whatever order the draw gave.
    const cup = db.select().from(schema.stage).where(eq(schema.stage.kind, 'single_elim')).get();
    expect(
      db
        .select()
        .from(schema.stageEntry)
        .where(eq(schema.stageEntry.stageId, cup?.id ?? 0))
        .all(),
    ).toHaveLength(5);
  });

  it('takes more teams than suggested: the seed rows and the rounds follow the number asked', async () => {
    const { request, asStaff } = site();
    await asStaff();
    // Five teams suggested, so five rows and two spare by default.
    expect((await (await request(CUP)).text()).match(/name="seed\[\]"/g)).toHaveLength(7);
    const page = await (await request(`${CUP}?teams=24`)).text();
    expect(page.match(/name="seed\[\]"/g)).toHaveLength(24);
    // 24 teams: a preliminary round, then the round of 16, quarter-finals, semi-finals, final.
    expect(page.match(/name="best_of\[\]"/g)).toHaveLength(5);
    expect(page).toContain('1/8 de finale');
    // Out of range: the default.
    expect(
      (await (await request(`${CUP}?teams=999`)).text()).match(/name="seed\[\]"/g),
    ).toHaveLength(7);
  });

  it('keeps what was typed when the form is refused', async () => {
    const { postAll, asStaff, seeds } = site();
    await asStaff();
    const refused = await postAll(CUP, [...seeds(), ...ROUNDS.slice(5)]);
    expect(refused.status).toBe(200);
    const page = await refused.text();
    expect(page).toContain('a changé le nombre de tours');
    expect(page).toMatch(/value="2026-12-07"/);
  });

  it('shows no bracket for a season without a cup', async () => {
    const { request } = site();
    expect((await request(BRACKET)).status).toBe(404);
  });
});
