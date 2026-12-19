import { listLeagueMatches, schema, type Db } from '@ligo/db';
import { describe, expect, it } from 'vitest';
import clutch1v3 from '../../../../packages/titles/src/r6/golden/clutch-1v3.round.json' with { type: 'json' };
import { leagueDatabase, TEST_GUILD, TEST_STAFF_ROLE } from '../testing.ts';
import { grantAccreditation } from './accreditations.ts';
import {
  putOnAir,
  readBroadcast,
  recordBroadcastGame,
  setBroadcastSettings,
} from './broadcasts.ts';
import type { Actor } from './permissions.ts';
import { myRehearsal, rehearsalTeams, startRehearsal } from './rehearsals.ts';
import { eventsOf } from './stream-event-plan.ts';
import {
  controlStreamEvents,
  receiveStreamRound,
  setStreamEventSettings,
} from './stream-events.ts';

// The stream's events (beta, maintainer, 19 December 2026): league staff set them, casters
// sync, test, show and pause them, and the game computer sends each round's file.

const STAFF: Actor = {
  guildId: TEST_GUILD,
  user: { id: '200000000000000001', displayName: 'Régie' },
  memberRoleIds: [TEST_STAFF_ROLE],
};
const MATCH = 3;
const round = { raw: clutch1v3, writtenAt: null, sentAt: null, simulated: false };

function caster(db: Db): Actor {
  const competition = db.select().from(schema.competition).get();
  if (!competition) throw new Error('no competition');
  const player = db
    .insert(schema.player)
    .values({
      orgId: competition.orgId,
      slug: 'events-caster',
      displayName: 'Caster',
      discordUserId: '200000000000000005',
      createdAt: 1,
    })
    .returning()
    .get();
  const granted = grantAccreditation(
    db,
    STAFF,
    { competitionId: competition.id, playerId: player.id, kind: 'commentator' },
    2,
  );
  if (!granted.ok) throw new Error(granted.error);
  return {
    guildId: TEST_GUILD,
    user: { id: '200000000000000005', displayName: 'Caster' },
    memberRoleIds: [],
  };
}

const competitionId = (db: Db) => listLeagueMatches(db, { matchId: MATCH })[0]?.competitionId ?? 0;
const eventsNow = (db: Db) => eventsOf(readBroadcast(db, competitionId(db)).live);
const audits = (db: Db) =>
  db
    .select({ action: schema.auditLog.action })
    .from(schema.auditLog)
    .all()
    .map((row) => row.action);

function turnedOn(db: Db) {
  expect(
    setStreamEventSettings(db, STAFF, { matchId: MATCH, settings: { enabled: true } }, 5),
  ).toEqual({ ok: true });
}

describe('the stream’s events', () => {
  it('are set by league staff only, audited, and kept when the other settings are saved', () => {
    const db = leagueDatabase();
    const commentator = caster(db);
    expect(
      setStreamEventSettings(db, commentator, { matchId: MATCH, settings: { enabled: true } }, 5),
    ).toEqual({ ok: false, error: 'not_staff' });
    expect(
      setStreamEventSettings(db, STAFF, { matchId: MATCH, settings: { gap_s: 1 } }, 5),
    ).toEqual({ ok: false, error: 'invalid' });
    turnedOn(db);
    expect(setStreamEventSettings(db, STAFF, { matchId: MATCH, preset: 'all' }, 6)).toEqual({
      ok: true,
    });
    const { events } = readBroadcast(db, competitionId(db)).settings;
    expect(events).toMatchObject({ enabled: true, gap_s: 15, kinds: { trade: { on: true } } });
    expect(audits(db).filter((action) => action === 'broadcast.events')).toHaveLength(2);
    setBroadcastSettings(db, STAFF, { matchId: MATCH, settings: { caster_count: 1 } }, 7);
    expect(readBroadcast(db, competitionId(db)).settings.events.enabled).toBe(true);
  });

  it('take a round’s file from a caster, once on and the match on air', () => {
    const db = leagueDatabase();
    const commentator = caster(db);
    const send = () =>
      receiveStreamRound(
        db,
        commentator,
        { matchId: MATCH, scope: 'live', round, parser: 'p' },
        10,
      );
    expect(send()).toEqual({ ok: false, error: 'events_off' });
    turnedOn(db);
    expect(send()).toEqual({ ok: false, error: 'not_on_air' });
    putOnAir(db, STAFF, { matchId: MATCH, onAir: true }, 9);
    expect(send()).toEqual({ ok: true });
    expect(eventsNow(db).rounds).toHaveLength(1);
    expect(eventsNow(db).items.some((item) => item.status === 'planned')).toBe(true);
    // A round is a feed, not a change: no audit for it.
    expect(audits(db).filter((action) => action.startsWith('broadcast.events.'))).toEqual([]);
    expect(
      receiveStreamRound(
        db,
        commentator,
        { matchId: MATCH, scope: 'live', round: { ...round, raw: { nope: 1 } }, parser: 'p' },
        11,
      ),
    ).toEqual({ ok: false, error: 'invalid' });
  });

  it('show a result typed on the broadcast page, and a caster’s pause is audited', () => {
    const db = leagueDatabase();
    turnedOn(db);
    putOnAir(db, STAFF, { matchId: MATCH, onAir: true }, 9);
    recordBroadcastGame(
      db,
      STAFF,
      { matchId: MATCH, game: 1, winner: 'a', scoreA: 7, scoreB: 4 },
      20,
    );
    // A best-of-one: its map is the series, with the map's score.
    expect(eventsNow(db).items).toMatchObject([{ kind: 'series_won', side: 'a', how: '7 – 4' }]);
    expect(
      controlStreamEvents(
        db,
        caster(db),
        { matchId: MATCH, scope: 'live', control: { kind: 'pause', paused: true } },
        30,
      ),
    ).toEqual({ ok: true });
    expect(eventsNow(db).paused).toBe(true);
    expect(audits(db)).toContain('broadcast.events.pause');
  });

  it('go to the caster’s rehearsal, apart from the match on air', () => {
    const db = leagueDatabase();
    turnedOn(db);
    const test = {
      matchId: MATCH,
      scope: 'rehearsal' as const,
      control: {
        kind: 'test' as const,
        event: 'clutch' as const,
        form: 'corner' as const,
        player: 'X',
      },
    };
    expect(controlStreamEvents(db, STAFF, test, 40)).toEqual({
      ok: false,
      error: 'no_rehearsal',
    });
    const mine = myRehearsal(db, STAFF, MATCH);
    if (!mine.ok) throw new Error(mine.error);
    const [a, b] = rehearsalTeams(db, mine.found);
    if (!a || !b) throw new Error('no teams');
    startRehearsal(db, STAFF, { matchId: MATCH, teamA: a.teamId, teamB: b.teamId, bestOf: 1 }, 41);
    expect(controlStreamEvents(db, STAFF, test, 42)).toEqual({ ok: true });
    const rehearsal = myRehearsal(db, STAFF, MATCH);
    expect(rehearsal.ok && rehearsal.rehearsal?.live.events?.items).toMatchObject([
      { kind: 'clutch', form: 'corner' },
    ]);
    expect(eventsNow(db).items).toEqual([]);
  });
});
