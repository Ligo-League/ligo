import { schema, type Db } from '@ligo/db';
import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { leagueDatabase } from '../testing.ts';
import { pastResults, savePastResults, type PastResultsDraft } from './past-results.ts';
import { pastSeasons } from './team-results.ts';

// The results of a season played before Ligo, typed by league staff (maintainer, 15 December
// 2026), such as LFR's Season 2: one line per team. Alpha is team 1, Bravo 2, Charlie 3.

const STAFF = { playerId: 1, discordUserId: '222222222222222222' };
const KEY = { orgSlug: 'mlb-group', compSlug: 'lfr', staffIds: [1] };
const NOW = 5000;
const ALPHA = { teamId: 1, division: 'Ligue 1', rank: '2', cup: 'semi' };
const BRAVO = { teamId: 2, division: 'Ligue 2', rank: '1', cup: '' };

function league() {
  const db = leagueDatabase();
  db.insert(schema.player)
    .values({ id: 1, orgId: 1, slug: 'lea', displayName: 'Léa', createdAt: 0 })
    .run();
  const save = (draft: Partial<PastResultsDraft>, key = KEY) =>
    savePastResults(db, STAFF, key, { was: '', season: 'Saison 2', rows: [], ...draft }, NOW);
  return { db, save };
}
const rows = (db: Db) =>
  db
    .select()
    .from(schema.pastResult)
    .all()
    .map((row) => [row.seasonName, row.teamId, row.division, row.rank, row.cup]);
const audits = (db: Db) =>
  db
    .select()
    .from(schema.auditLog)
    .where(eq(schema.auditLog.action, 'past_result.save'))
    .all()
    .map((row) => ({ team: row.entityId, before: row.beforeJson, after: row.afterJson }));

describe('savePastResults', () => {
  it('keeps the lines with something in them, each audited', () => {
    const { db, save } = league();
    const empty = { teamId: 3, division: ' ', rank: '', cup: '' };
    expect(save({ rows: [ALPHA, BRAVO, empty] })).toEqual({ ok: true, season: 'Saison 2' });
    expect(rows(db)).toEqual([
      ['Saison 2', 1, 'Ligue 1', 2, 'semi'],
      ['Saison 2', 2, 'Ligue 2', 1, null],
    ]);
    expect(audits(db)).toHaveLength(2);
    expect(audits(db)[0]).toMatchObject({
      team: '1',
      before: null,
      after: { season: 'Saison 2', division: 'Ligue 1', rank: 2, cup: 'semi' },
    });
  });

  it('corrects, removes and renames, auditing only what changed', () => {
    const { db, save } = league();
    save({ rows: [ALPHA, BRAVO] });
    save({ was: 'Saison 2', rows: [{ ...ALPHA, cup: 'won' }, BRAVO] });
    expect(audits(db)).toHaveLength(3);
    save({
      was: 'Saison 2',
      rows: [
        { ...ALPHA, cup: 'won' },
        { ...BRAVO, division: '', rank: '' },
      ],
    });
    expect(rows(db)).toEqual([['Saison 2', 1, 'Ligue 1', 2, 'won']]);
    expect(audits(db).at(-1)).toMatchObject({ team: '2', after: null });
    const renamed = { was: 'Saison 2', season: 'Saison 2 (2025)' };
    expect(save({ ...renamed, rows: [{ ...ALPHA, cup: 'won' }] }).ok).toBe(true);
    expect(rows(db)).toEqual([['Saison 2 (2025)', 1, 'Ligue 1', 2, 'won']]);
  });

  it('leaves alone a team the form did not list', () => {
    const { db, save } = league();
    save({ rows: [ALPHA, BRAVO] });
    save({ was: 'Saison 2', rows: [ALPHA] });
    expect(rows(db)).toHaveLength(2);
  });

  it('refuses a season that Ligo has, or one already typed', () => {
    const { db, save } = league();
    expect(save({ season: ' saison 3 ', rows: [ALPHA] })).toEqual({ ok: false, error: 'on_ligo' });
    save({ rows: [ALPHA] });
    expect(save({ rows: [BRAVO] })).toEqual({ ok: false, error: 'season_exists' });
    expect(save({ season: 'saison 2', rows: [BRAVO] })).toMatchObject({ error: 'season_exists' });
    expect(rows(db)).toHaveLength(1);
  });

  it('refuses what it cannot read, saving nothing', () => {
    const { db, save } = league();
    for (const bad of [
      { rank: '0' },
      { rank: '2e' },
      { cup: 'champion' },
      { division: 'x'.repeat(41) },
    ]) {
      expect(save({ rows: [BRAVO, { ...ALPHA, ...bad }] })).toEqual({
        ok: false,
        error: 'invalid_row',
        team: 'Alpha Esport',
      });
    }
    expect(save({ season: '  ', rows: [ALPHA] })).toEqual({ ok: false, error: 'no_name' });
    expect(save({})).toEqual({ ok: false, error: 'empty' });
    expect(save({ rows: [{ ...ALPHA, teamId: 99 }] })).toEqual({ ok: false, error: 'empty' });
    expect(rows(db)).toEqual([]);
  });

  it('is for the competition’s staff and the organisation’s owner', () => {
    const { db, save } = league();
    const outsider = { ...KEY, staffIds: [] };
    expect(save({ rows: [ALPHA] }, outsider)).toEqual({ ok: false, error: 'not_allowed' });
    expect(pastResults(db, STAFF, outsider, null)).toEqual({ ok: false, error: 'not_allowed' });
    expect(rows(db)).toEqual([]);
  });
});

describe('pastResults', () => {
  it('gives every team of the league’s game, with what was typed', () => {
    const { db, save } = league();
    save({ rows: [ALPHA] });
    db.update(schema.team).set({ title: 'valorant' }).where(eq(schema.team.id, 3)).run();
    const view = pastResults(db, STAFF, KEY, 'Saison 2');
    if (!view.ok) throw new Error(view.error);
    expect(view.seasons).toEqual(['Saison 2']);
    expect(view.season).toBe('Saison 2');
    expect(view.rows.map((row) => [row.team, row.rank])).toEqual([
      ['Alpha Esport', '2'],
      ['Bravo', ''],
      ['Xray', ''],
      ['Yankee', ''],
    ]);
    const other = pastResults(db, STAFF, KEY, 'Saison 9');
    expect(other.ok && other.season).toBeNull();
  });
});

describe('pastSeasons, with typed results', () => {
  it('puts them after the seasons played on Ligo, the latest name first, marked', () => {
    const { db, save } = league();
    save({ rows: [ALPHA] });
    save({ season: 'Saison 10', rows: [{ ...ALPHA, division: '', rank: '', cup: 'preliminary' }] });
    db.update(schema.season).set({ status: 'closed' }).run();
    const past = pastSeasons(db, { teamId: 1, slug: 'alpha-esport' });
    expect(past.map((one) => [one.season, one.typed])).toEqual([
      ['Saison 3', false],
      ['Saison 10', true],
      ['Saison 2', true],
    ]);
    expect(past[1]).toMatchObject({
      division: null,
      cup: { won: false, round: { partial: true } },
    });
    expect(past[2]).toEqual({
      competition: 'LFR',
      season: 'Saison 2',
      path: null,
      typed: true,
      division: { name: 'Ligue 1', rank: { place: 2, shared: false, excluded: false } },
      cup: { won: false, round: { fromEnd: 1, partial: false } },
      lineup: null,
    });
    expect(pastSeasons(db, { teamId: 2, slug: 'bravo' })).toHaveLength(1);
  });
});
