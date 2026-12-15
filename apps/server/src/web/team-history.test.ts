import { schema } from '@ligo/db';
import { and, eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import type { Actor } from '../services/permissions.ts';
import { updateTeamIdentity } from '../services/team-identity.ts';
import { setTeamOwner } from '../services/team-staff.ts';
import { leagueDatabase, TEST_GUILD, TEST_STAFF_ROLE } from '../testing.ts';
import { ANA, testSite } from './testing.ts';

// Staff hiding a line of a team's public history (maintainer, 15 December 2026): Bravo (team 2),
// owned by Ana, had an offensive name for a while. Léa is league staff.

const LEA = { id: '222222222222222222', displayName: 'Léa Staff' };
const STAFF: Actor = { guildId: TEST_GUILD, user: LEA, memberRoleIds: [TEST_STAFF_ROLE] };
const DAY = 86_400_000;
const PAGE = '/teams/bravo/history';
const RENAMED = 'Nouveau nom : Bravo → Insulte';

function site() {
  const db = leagueDatabase();
  setTeamOwner(db, STAFF, { teamId: 2, member: ANA }, 100);
  const by = { playerId: 1, staff: true };
  const rename = (name: string, at: number) =>
    updateTeamIdentity(db, by, 2, { name, tag: 'BRV', colors: ['#101010', '#202020'] }, at);
  if (!rename('Insulte', 20 * DAY).ok || !rename('Bravo', 30 * DAY).ok) throw new Error('rename');
  const browser = testSite({ db, users: { 'code-lea': LEA } });
  browser.setRoles([TEST_STAFF_ROLE], LEA.id);
  const read = async (path = PAGE) => (await browser.request(path)).text();
  /** The key of the line that shows `text`, from the staff's form on it. */
  const keyOf = async (text: string) => {
    const line = (await read()).split('<li>').find((one) => one.includes(text));
    return /name="line" value="([^"]+)"/.exec(line ?? '')?.[1] ?? '';
  };
  const audits = (action: string) =>
    db
      .select()
      .from(schema.auditLog)
      .where(and(eq(schema.auditLog.entity, 'team'), eq(schema.auditLog.action, action)))
      .all();
  return { ...browser, db, read, keyOf, audits };
}

describe('hiding a line of a team’s history', () => {
  it('lets league staff hide it from everyone and show it again, audited', async () => {
    const { logIn, post, read, keyOf, audits, jar, db } = site();
    expect(await read()).toContain(RENAMED);
    await logIn(PAGE, 'code-lea');
    const key = await keyOf(RENAMED);
    expect((await post(`${PAGE}/hide`, { line: key })).status).toBe(303);
    // Staff still see it, marked.
    expect(await read()).toMatch(/Bravo → Insulte · masqué/);
    expect(audits('team.history_hide')).toMatchObject([
      { entityId: '2', afterJson: { hidden: true, line: key } },
    ]);
    // Twice changes nothing more.
    await post(`${PAGE}/hide`, { line: key });
    expect(audits('team.history_hide')).toHaveLength(1);

    const staffSession = new Map(jar);
    jar.clear();
    for (const path of [PAGE, '/teams/bravo']) {
      const page = await read(path);
      expect(page).not.toContain(RENAMED);
      expect(page).toContain('Insulte → Bravo');
      expect(page).not.toContain('masqué');
    }
    for (const [name, value] of staffSession) jar.set(name, value);
    expect((await post(`${PAGE}/show`, { line: key })).status).toBe(303);
    expect(db.select().from(schema.teamHistoryHidden).all()).toEqual([]);
    expect(audits('team.history_show')).toHaveLength(1);
    jar.clear();
    expect(await read()).toContain(RENAMED);
  });

  it('is refused to the team’s own owner, and to anyone logged out', async () => {
    const { logIn, post, read, keyOf, db, jar } = site();
    await logIn(PAGE, 'code-lea');
    const key = await keyOf(RENAMED);
    jar.clear();
    expect((await post(`${PAGE}/hide`, { line: key })).status).toBe(403);
    await logIn('/teams/bravo/manage');
    expect(await read()).not.toContain('name="line"');
    expect((await post(`${PAGE}/hide`, { line: key })).status).toBe(403);
    expect(db.select().from(schema.teamHistoryHidden).all()).toEqual([]);
  });

  it('knows only the lines of that team', async () => {
    const { logIn, post, db } = site();
    await logIn(PAGE, 'code-lea');
    expect((await post(`${PAGE}/hide`, { line: '2026-01-01:name' })).status).toBe(404);
    expect((await post('/teams/nobody/history/hide', { line: 'x' })).status).toBe(404);
    expect(db.select().from(schema.teamHistoryHidden).all()).toEqual([]);
  });
});
