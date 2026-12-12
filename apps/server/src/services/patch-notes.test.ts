import { mkdtemp, readdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { patchVersionOf } from '@ligo/core';
import { describe, expect, it } from 'vitest';
import { patchNoteMessages } from '../discord/patch-note-posts.ts';
import { loadPatchNotes } from './patch-notes.ts';

// The patch notes' files, and the ones the repository ships.

describe('loadPatchNotes', () => {
  it('reads the versions, oldest first, and leaves other files alone', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'ligo-notes-'));
    await writeFile(join(dir, '0.10.0.md'), '# Ten\n');
    await writeFile(join(dir, '0.9.0.md'), '# Nine\n');
    await writeFile(join(dir, 'README.md'), 'Not a version');
    expect(await loadPatchNotes(dir)).toEqual([
      { version: '0.9.0', markdown: '# Nine' },
      { version: '0.10.0', markdown: '# Ten' },
    ]);
  });

  it('has none without the folder', async () => {
    expect(await loadPatchNotes(join(tmpdir(), 'ligo-no-such-folder'))).toEqual([]);
  });
});

describe('the patch notes of the repository', () => {
  const dir = join(import.meta.dirname, '../../../../patch-notes');

  it('are named after a version and open on it', async () => {
    for (const name of await readdir(dir)) expect(patchVersionOf(name), name).not.toBeNull();
    const notes = await loadPatchNotes(dir);
    expect(notes.length).toBeGreaterThan(0);
    for (const { version, markdown } of notes) {
      expect(markdown.split('\n')[0], version).toMatch(new RegExp(`^# Ligo ${version}( |$)`));
      // One embed per version: under 4096 characters, the link included.
      const messages = patchNoteMessages(
        'fr',
        { version, markdown },
        new URL('https://ligoleague.eu'),
      );
      expect(messages, version).toHaveLength(1);
    }
  });
});
