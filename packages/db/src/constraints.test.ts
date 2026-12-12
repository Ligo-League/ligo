import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { orgSettingsSchema } from './json.ts';
import { auditLog, club, gameAccount, org, player } from './schema/index.ts';
import { openTestDatabase } from './testing.ts';

function seededDatabase() {
  const db = openTestDatabase();
  const lfr = db
    .insert(org)
    .values({ name: 'LFR', slug: 'lfr', settingsJson: orgSettingsSchema.parse({}) })
    .returning()
    .get();
  const alice = db
    .insert(player)
    .values({ orgId: lfr.id, slug: 'alice', displayName: 'Alice', createdAt: 1 })
    .returning()
    .get();
  return { db, lfr, alice };
}

describe('*_json columns', () => {
  it('return the stored value as an object', () => {
    const { db, lfr } = seededDatabase();
    const colors = ['#112233', '#AABBCC'];
    const socials = [{ label: 'X', url: 'https://x.com/example' }];
    db.insert(club)
      .values({
        orgId: lfr.id,
        name: 'Example',
        slug: 'example',
        colorsJson: colors,
        socialsJson: socials,
      })
      .run();
    const stored = db.select().from(club).get();
    expect(stored?.colorsJson).toEqual(colors);
    expect(stored?.socialsJson).toEqual(socials);
  });

  it.each([
    ['a value that is not a colour', { colorsJson: ['red'], socialsJson: [] }],
    [
      'an unknown key',
      { colorsJson: [], socialsJson: [{ label: 'X', url: 'https://x.com', x: 1 }] },
    ],
    [
      'a link that is not http(s)',
      { colorsJson: [], socialsJson: [{ label: 'X', url: 'javascript:alert(1)' }] },
    ],
  ])('refuse to write %s', (_label, json) => {
    const { db, lfr } = seededDatabase();
    const row = { orgId: lfr.id, name: 'Example', slug: 'example' };
    expect(() =>
      db
        .insert(club)
        .values({ ...row, ...json })
        .run(),
    ).toThrow();
    expect(db.select().from(club).all()).toEqual([]);
  });

  it.each([
    ['text that is not JSON', 'not json'],
    ['JSON of the wrong shape', '{"primary":"#112233"}'],
  ])('refuse to read %s written behind their back', (_label, raw) => {
    const { db, lfr } = seededDatabase();
    db.$client
      .prepare(
        `insert into club (org_id, name, slug, colors_json, socials_json)
         values (?, 'Example', 'example', ?, '[]')`,
      )
      .run(lfr.id, raw);
    expect(() => db.select().from(club).all()).toThrow();
  });

  it('keep NULL as NULL when the column is optional', () => {
    const { db, lfr } = seededDatabase();
    db.insert(auditLog)
      .values({
        actorKind: 'system',
        action: 'org.create',
        entity: 'org',
        entityId: String(lfr.id),
        afterJson: { name: 'LFR' },
        at: 1,
      })
      .run();
    const row = db.select().from(auditLog).get();
    expect(row?.beforeJson).toBeNull();
    expect(row?.afterJson).toEqual({ name: 'LFR' });
  });
});

describe('database constraints', () => {
  it('refuse a second account with the same title and external id', () => {
    const { db, alice } = seededDatabase();
    const account = {
      playerId: alice.id,
      title: 'r6' as const,
      externalId: 'uuid-1',
      displayName: 'A',
    };
    db.insert(gameAccount).values(account).run();
    expect(() => db.insert(gameAccount).values(account).run()).toThrow(/UNIQUE/);
    // The same external id under another title is a different account.
    db.insert(gameAccount)
      .values({ ...account, title: 'valorant' })
      .run();
    expect(
      db.select().from(gameAccount).where(eq(gameAccount.playerId, alice.id)).all(),
    ).toHaveLength(2);
  });

  describe('dispute', () => {
    // Only the CHECK constraints are under test: parents are left out on purpose.
    function insert(columns: string, values: string) {
      const { db } = seededDatabase();
      db.$client.pragma('foreign_keys = OFF');
      return () =>
        db.$client
          .prepare(
            `insert into dispute (match_id, evidence_id, reason, raised_by, at${columns})
             values (1, 1, 'wrong_score', 1, 10${values})`,
          )
          .run();
    }

    it('accepts an open dispute and a settled one', () => {
      expect(insert('', '')).not.toThrow();
      expect(
        insert(', resolution, resolved_by, resolved_at', ", 'validated', 1, 20"),
      ).not.toThrow();
    });

    it.each([
      ['an unknown resolution', ', resolution, resolved_by, resolved_at', ", 'forgotten', 1, 20"],
      ['a resolution without who settled it', ', resolution, resolved_at', ", 'rejected', 20"],
      ['who settled it without a resolution', ', resolved_by, resolved_at', ', 1, 20'],
    ])('refuses %s', (_label, columns, values) => {
      expect(insert(columns, values)).toThrow(/CHECK/);
    });
  });

  describe('reserved_place', () => {
    // Only the CHECK constraints and the unique index are under test: parents are left out.
    function database() {
      const { db } = seededDatabase();
      db.$client.pragma('foreign_keys = OFF');
      return (columns: string, values: string, options: { team?: number; outcome?: string } = {}) =>
        () =>
          db.$client
            .prepare(
              `insert into reserved_place (season_id, division_id, team_id, outcome, created_at${columns})
               values (1, 1, ?, ?, 10${values})`,
            )
            .run(options.team ?? 1, options.outcome ?? 'promoted');
    }

    it('accepts a reserved place, a taken one and a freed one', () => {
      const insert = database();
      expect(insert('', '', { team: 1 })).not.toThrow();
      expect(insert(', status, slot_id', ", 'taken', 7", { team: 2 })).not.toThrow();
      expect(
        insert(', status, released_reason', ", 'released', 'did not come back'", { team: 3 }),
      ).not.toThrow();
    });

    it('refuses an unknown outcome', () => {
      expect(database()('', '', { outcome: 'lucky' })).toThrow(/CHECK/);
    });

    it.each([
      ['an unknown status', ', status', ", 'kept'"],
      ['a taken place without its slot', ', status', ", 'taken'"],
      ['a slot on a place still reserved', ', slot_id', ', 7'],
      ['a freed place without a reason', ', status', ", 'released'"],
      ['a reason on a place still reserved', ', released_reason', ", 'why'"],
    ])('refuses %s', (_label, columns, values) => {
      expect(database()(columns, values)).toThrow(/CHECK/);
    });

    it('keeps one place per team and season, freed ones aside', () => {
      const insert = database();
      insert(', status, released_reason', ", 'released', 'moved'")();
      expect(insert('', '')).not.toThrow();
      expect(insert('', '')).toThrow(/UNIQUE/);
    });
  });

  describe('discord_object', () => {
    // What the reconciler created or staff linked in a league's server (phase 4; M-46).
    const GUILD = '900000000000000000';
    function insert(kind: string, key: string, discordId: string, guild = GUILD) {
      const { db } = seededDatabase();
      const run = (k: string, ky: string, id: string, g: string) =>
        db.$client
          .prepare(
            `insert into discord_object (guild_id, kind, key, discord_id, created_by_ligo, created_at)
             values (?, ?, ?, ?, 1, 10)`,
          )
          .run(g, k, ky, id);
      run('team_role', 'team:1', '800000000000000001', GUILD);
      return () => run(kind, key, discordId, guild);
    }

    it('keeps one object per kind and key in a server, and the same key in another server', () => {
      expect(insert('team_role', 'team:1', '800000000000000002')).toThrow(/UNIQUE/);
      expect(
        insert('team_role', 'team:1', '800000000000000002', '900000000000000009'),
      ).not.toThrow();
      expect(insert('match_channel', 'team:1', '800000000000000002')).not.toThrow();
    });

    it('refuses one Discord object for two keys, such as one role linked to two teams', () => {
      expect(insert('team_role', 'team:2', '800000000000000001')).toThrow(/UNIQUE/);
    });

    it('refuses an unknown kind', () => {
      expect(insert('voice_channel', 'match:1', '800000000000000002')).toThrow(/CHECK/);
      // MOSS channels are gone (M-47): MOSS files go on the website.
      expect(insert('moss_channel', 'team:1', '800000000000000002')).toThrow(/CHECK/);
    });
  });

  describe('veto_step', () => {
    function insert(seq: number, values: string) {
      const { db } = seededDatabase();
      db.$client.pragma('foreign_keys = OFF');
      const statement = (n: number, rest: string) =>
        `insert into veto_step (match_id, seq, side, action, map, start_side, at) values (1, ${n}, ${rest}, 10)`;
      db.$client.exec(statement(0, "'a', 'ban', 'Bank', null"));
      return () => db.$client.exec(statement(seq, values));
    }

    it('accepts a side step and the decider, which has no team', () => {
      expect(insert(1, "'b', 'side', null, 'attack'")).not.toThrow();
      expect(insert(1, "null, 'decider', 'Villa', null")).not.toThrow();
    });

    it('refuses a second step with the same number, so a double click plays once', () => {
      expect(insert(0, "'b', 'ban', 'Villa', null")).toThrow(/UNIQUE|PRIMARY/);
    });

    it.each([
      ['an unknown action', "'b', 'protect', 'Villa', null"],
      ['an unknown side', "'b', 'side', null, 'middle'"],
    ])('refuses %s', (_label, values) => {
      expect(insert(1, values)).toThrow(/CHECK/);
    });
  });

  describe('request', () => {
    // Only the CHECK constraints are under test: parents are left out on purpose.
    function insert(columns: string, values: string) {
      const { db } = seededDatabase();
      db.$client.pragma('foreign_keys = OFF');
      return () =>
        db.$client
          .prepare(
            `insert into request (competition_id, kind, payload_json, approval, requested_by,
               requested_at${columns})
             values (1, 'team_member_add', '{"playerId":2,"role":"coach"}', 'staff', 1, 10${values})`,
          )
          .run();
    }

    it('accepts a pending request, an approved one and a refused one with its reason', () => {
      expect(insert('', '')).not.toThrow();
      expect(insert(', status, decided_by, decided_at', ", 'approved', 1, 20")).not.toThrow();
      expect(
        insert(', status, decided_by, decided_at, reason', ", 'rejected', 1, 20, 'Hors mercato'"),
      ).not.toThrow();
    });

    it.each([
      ['a refusal without a reason', ', status, decided_by, decided_at', ", 'rejected', 1, 20"],
      ['a decision without its time', ', status, decided_by', ", 'approved', 1"],
      ['a pending request with a decision time', ', decided_at', ', 20'],
    ])('refuses %s', (_label, columns, values) => {
      expect(insert(columns, values)).toThrow(/CHECK/);
    });
  });

  it('refuse a row pointing at a missing parent', () => {
    const { db } = seededDatabase();
    const orphan = { orgId: 999, slug: 'bob', displayName: 'Bob', createdAt: 1 };
    expect(() => db.insert(player).values(orphan).run()).toThrow(/FOREIGN KEY/);
  });

  it('refuse deleting a parent that still has children', () => {
    const { db, lfr } = seededDatabase();
    expect(() => db.delete(org).where(eq(org.id, lfr.id)).run()).toThrow(/FOREIGN KEY/);
  });

  it.each([
    [
      'an unknown title',
      `insert into game_account (player_id, title, external_id, display_name) values (1, 'chess', 'x', 'x')`,
    ],
    [
      'an unknown locale',
      `insert into org (name, slug, locale, settings_json) values ('X', 'x', 'de', '{}')`,
    ],
    [
      'an unknown match status',
      `insert into match (stage_id, best_of, status, window_start, window_end) values (1, 1, 'played', 0, 1)`,
    ],
    [
      'a season date that is not YYYY-MM-DD',
      `insert into season (competition_id, name, starts_on, ends_on, settings_json, status)
       values (1, 'S', '19/10/2026', '2026-12-20', '{}', 'active')`,
    ],
    [
      'a stage entry with neither slot nor player',
      `insert into stage_entry (stage_id, seed) values (1, 1)`,
    ],
    [
      'a stage entry with both slot and player',
      `insert into stage_entry (stage_id, slot_id, player_id, seed) values (1, 1, 1, 1)`,
    ],
    [
      'evidence with neither a stored object nor a link',
      `insert into evidence (match_id, kind, uploaded_by, at) values (1, 'score_screenshot', 1, 1)`,
    ],
  ])('refuse %s', (_label, statement) => {
    const { db } = seededDatabase();
    // Foreign keys are switched off so that only the CHECK under test can refuse the row.
    db.$client.pragma('foreign_keys = OFF');
    expect(() => db.$client.exec(statement)).toThrow(/CHECK/);
  });
});

describe('replay constraints (phase 5)', () => {
  // Only the CHECK constraints are under test: parents are left out on purpose.
  function run(sql: string) {
    const { db } = seededDatabase();
    db.$client.pragma('foreign_keys = OFF');
    return () => db.$client.prepare(sql).run();
  }

  it.each([
    ['a counted round from a replay', `'replay', 1, 1, 3, 'a'`, true],
    ['a round awarded by staff', `'awarded', null, null, 4, 'b'`, true],
    ['a void round', `'void', 1, 2, null, null`, true],
    ['a replay round without its lobby', `'replay', null, null, 3, 'a'`, false],
    ['an awarded round without a winner', `'awarded', null, null, 4, null`, false],
    ['a void round with a number', `'void', 1, 2, 5, null`, false],
  ])('game_round: %s', (_label, values, ok) => {
    const insert = run(
      `insert into game_round (game_id, kind, segment_id, local_n, n, winner_side)
       values (1, ${values})`,
    );
    if (ok) expect(insert).not.toThrow();
    else expect(insert).toThrow(/CHECK/);
  });

  it.each([
    ['a lobby in a game', `1, '["a","b"]', 'ok', null`, true],
    ['a lobby left to staff', `null, null, 'unassigned', 'unknown_map'`, true],
    ['a lobby said to be in a game without one', `null, null, 'ok', null`, false],
    ['a lobby in a game without its teams', `1, null, 'ok', null`, false],
  ])('replay_segment: %s', (_label, values, ok) => {
    const insert = run(
      `insert into replay_segment (match_id, lobby_id, started_at, game_id, team_map_json, status, issue)
       values (1, 'L1', 1, ${values})`,
    );
    if (ok) expect(insert).not.toThrow();
    else expect(insert).toThrow(/CHECK/);
  });

  it('evidence: a MOSS file names its player', () => {
    const insert = (player: string) =>
      run(
        `insert into evidence (match_id, kind, object_key, uploaded_by, player_id, at)
         values (1, 'moss', 'evidence/1.moss', 1, ${player}, 1)`,
      );
    expect(insert('null')).toThrow(/CHECK/);
    expect(insert('2')).not.toThrow();
  });

  it('replay_file: a stored raw file has its key, and a file is stored once', () => {
    const { db } = seededDatabase();
    db.$client.pragma('foreign_keys = OFF');
    const insert = (sha: string, status: string, key: string) =>
      db.$client
        .prepare(
          `insert into replay_file (match_id, uploader_player_id, title, file_name, size, sha256,
             lobby_id, unit_number, parser_version, parsed_json, raw_status, raw_key, created_at)
           values (1, 1, 'r6', 'R01.rec', 10, ?, 'L1', 0, 'r6-x', '{}', ?, ${key}, 1)`,
        )
        .run(sha, status);
    expect(() => insert('aa', 'stored', 'null')).toThrow(/CHECK/);
    insert('aa', 'stored', `'replays/1/aa'`);
    expect(() => insert('aa', 'none', 'null')).toThrow(/UNIQUE/);
  });
});
