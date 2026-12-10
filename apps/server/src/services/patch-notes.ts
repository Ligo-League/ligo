import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { duePatchNotes, patchVersionOf, sortPatchVersions } from '@ligo/core';
import { schema, type Db } from '@ligo/db';
import { and, eq, isNotNull } from 'drizzle-orm';

// Ligo's patch notes (maintainer, 10 December 2026): `patch-notes/<version>.md`, written with
// each change and shipped with the server. The bot posts each version once in every league that
// chose a channel for them, and the website lists them all.

const { leagueGuild, patchNotePost } = schema;

export interface PatchNote {
  version: string;
  markdown: string;
}

/** The folder's notes, oldest version first; none when the folder does not exist. */
export async function loadPatchNotes(dir: string): Promise<PatchNote[]> {
  let names: string[];
  try {
    names = await readdir(dir);
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT') return [];
    throw error;
  }
  const versions = sortPatchVersions(
    names.map(patchVersionOf).filter((version) => version !== null),
  );
  return Promise.all(
    versions.map(async (version) => ({
      version,
      markdown: (await readFile(join(dir, `${version}.md`), 'utf8')).trim(),
    })),
  );
}

export interface DuePatchNote {
  competitionId: number;
  channelId: string;
  note: PatchNote;
}

/** What each league with a channel for them has not had yet, oldest version first. */
export function pendingPatchNotes(
  db: Pick<Db, 'select'>,
  notes: readonly PatchNote[],
): DuePatchNote[] {
  if (notes.length === 0) return [];
  const leagues = db
    .select({
      competitionId: leagueGuild.competitionId,
      channelId: leagueGuild.patchNotesChannelId,
    })
    .from(leagueGuild)
    .where(isNotNull(leagueGuild.patchNotesChannelId))
    .all();
  return leagues.flatMap(({ competitionId, channelId }) => {
    if (channelId === null) return [];
    const posted = db
      .select({ version: patchNotePost.version })
      .from(patchNotePost)
      .where(eq(patchNotePost.competitionId, competitionId))
      .all()
      .map((row) => row.version);
    const due = duePatchNotes(
      notes.map((note) => note.version),
      posted,
    );
    return due.flatMap((version) => {
      const note = notes.find((entry) => entry.version === version);
      return note ? [{ competitionId, channelId, note }] : [];
    });
  });
}

const rowOf = (due: DuePatchNote) =>
  and(
    eq(patchNotePost.competitionId, due.competitionId),
    eq(patchNotePost.version, due.note.version),
  );

/** Records the note as posted, before it is. False when it already was: then nothing is posted. */
export function claimPatchNote(db: Pick<Db, 'insert'>, due: DuePatchNote, now: number): boolean {
  const { competitionId, channelId, note } = due;
  return (
    db
      .insert(patchNotePost)
      .values({ competitionId, version: note.version, channelId, postedAt: now })
      .onConflictDoNothing()
      .run().changes > 0
  );
}

/** Forgets a claim whose post Discord refused, so that it is tried again. */
export function releasePatchNote(db: Pick<Db, 'delete'>, due: DuePatchNote): void {
  db.delete(patchNotePost).where(rowOf(due)).run();
}

export function setPatchNoteMessage(
  db: Pick<Db, 'update'>,
  due: DuePatchNote,
  messageId: string,
): void {
  db.update(patchNotePost).set({ messageId }).where(rowOf(due)).run();
}
