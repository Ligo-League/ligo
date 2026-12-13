import { schema } from '@ligo/db';
import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { leagueDatabase, TEST_GUILD, TEST_STAFF_ROLE } from '../testing.ts';
import type { Actor } from './permissions.ts';
import {
  grantAccreditation,
  isCommentator,
  listAccreditations,
  revokeAccreditation,
} from './accreditations.ts';

const STAFF: Actor = {
  guildId: TEST_GUILD,
  user: { id: '222222222222222222', displayName: 'Léa Staff' },
  memberRoleIds: [TEST_STAFF_ROLE],
};
const PLAYER: Actor = { ...STAFF, memberRoleIds: [] };
const accreditationActions = (db: ReturnType<typeof leagueDatabase>) =>
  db
    .select()
    .from(schema.auditLog)
    .all()
    .map((row) => row.action)
    .filter((action) => action.startsWith('accreditation.'));

function setup() {
  const db = leagueDatabase();
  const competition = db.select().from(schema.competition).get();
  if (!competition) throw new Error('missing competition fixture');
  const player = db
    .insert(schema.player)
    .values({
      orgId: competition.orgId,
      slug: 'caster-player',
      displayName: 'Caster Player',
      discordUserId: '700000000000000099',
      createdAt: 1,
    })
    .returning()
    .get();
  return { db, competition, player };
}

describe('commentator accreditation', () => {
  it('grants one active accreditation per player, kind and competition, with an audit row', () => {
    const { db, competition, player } = setup();
    expect(
      grantAccreditation(
        db,
        STAFF,
        { competitionId: competition.id, playerId: player.id, kind: 'caster' },
        9,
      ),
    ).toEqual({ ok: false, error: 'invalid' });
    const first = grantAccreditation(
      db,
      STAFF,
      { competitionId: competition.id, playerId: player.id, kind: 'commentator' },
      10,
    );
    expect(first.ok).toBe(true);
    expect(
      grantAccreditation(
        db,
        STAFF,
        { competitionId: competition.id, playerId: player.id, kind: 'commentator' },
        11,
      ),
    ).toEqual({ ok: false, error: 'already_granted' });
    expect(isCommentator(db, competition.id, player.discordUserId ?? '')).toBe(true);
    expect(listAccreditations(db, competition.id)).toMatchObject([
      { playerId: player.id, displayName: player.displayName, kind: 'commentator', grantedAt: 10 },
    ]);
    expect(accreditationActions(db)).toEqual(['accreditation.grant']);
  });

  it('allows only league staff to grant and revoke, and revocation immediately removes access', () => {
    const { db, competition, player } = setup();
    expect(
      grantAccreditation(
        db,
        PLAYER,
        { competitionId: competition.id, playerId: player.id, kind: 'commentator' },
        10,
      ),
    ).toEqual({ ok: false, error: 'not_staff' });
    expect(
      grantAccreditation(
        db,
        { ...STAFF, guildId: '111111111111111111' },
        { competitionId: competition.id, playerId: player.id, kind: 'commentator' },
        10,
      ),
    ).toEqual({ ok: false, error: 'not_linked' });

    const granted = grantAccreditation(
      db,
      STAFF,
      { competitionId: competition.id, playerId: player.id, kind: 'commentator' },
      10,
    );
    if (!granted.ok) throw new Error(granted.error);
    expect(
      revokeAccreditation(
        db,
        PLAYER,
        { competitionId: competition.id, accreditationId: granted.accreditationId },
        11,
      ),
    ).toEqual({ ok: false, error: 'not_staff' });
    expect(isCommentator(db, competition.id, player.discordUserId ?? '')).toBe(true);

    expect(
      revokeAccreditation(
        db,
        STAFF,
        { competitionId: competition.id, accreditationId: granted.accreditationId },
        12,
      ),
    ).toEqual({ ok: true });
    expect(isCommentator(db, competition.id, player.discordUserId ?? '')).toBe(false);
    expect(
      db
        .select()
        .from(schema.accreditation)
        .where(eq(schema.accreditation.id, granted.accreditationId))
        .get()?.revokedAt,
    ).toBe(12);
    expect(accreditationActions(db)).toEqual(['accreditation.grant', 'accreditation.revoke']);
  });

  it('can grant the same player again after revocation and scopes access to one competition', () => {
    const { db, competition, player } = setup();
    const secondCompetition = db
      .insert(schema.competition)
      .values({
        orgId: competition.orgId,
        title: competition.title,
        name: 'Other league',
        slug: 'other-league',
        participantMode: competition.participantMode,
        rulesetJson: competition.rulesetJson,
        pointsJson: competition.pointsJson,
        tiebreakJson: competition.tiebreakJson,
        schedulingJson: competition.schedulingJson,
        statSchemaVersion: competition.statSchemaVersion,
        themeJson: competition.themeJson,
      })
      .returning()
      .get();
    const granted = grantAccreditation(
      db,
      STAFF,
      { competitionId: competition.id, playerId: player.id, kind: 'commentator' },
      10,
    );
    if (!granted.ok) throw new Error(granted.error);
    expect(isCommentator(db, secondCompetition.id, player.discordUserId ?? '')).toBe(false);
    expect(
      revokeAccreditation(
        db,
        STAFF,
        { competitionId: competition.id, accreditationId: granted.accreditationId },
        11,
      ),
    ).toEqual({ ok: true });
    expect(
      grantAccreditation(
        db,
        STAFF,
        { competitionId: competition.id, playerId: player.id, kind: 'commentator' },
        12,
      ).ok,
    ).toBe(true);
  });
});
