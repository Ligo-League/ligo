import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { duePatchNotes, patchVersionOf, sortPatchVersions } from './patch-notes.ts';

// Which patch notes a league has not had yet (maintainer, 10 December 2026): each version is
// posted once, whatever happens to its file later.

describe('patchVersionOf', () => {
  it('reads the version a file is named after', () => {
    expect(patchVersionOf('0.1.0.md')).toBe('0.1.0');
    expect(patchVersionOf('12.0.34.md')).toBe('12.0.34');
    for (const name of [
      'README.md',
      '0.1.md',
      '0.1.0.txt',
      'v0.1.0.md',
      '0.1.0-beta.md',
      '01.1.0.md',
    ])
      expect(patchVersionOf(name), name).toBeNull();
  });
});

describe('sortPatchVersions', () => {
  it('orders versions by their numbers, not as text', () => {
    expect(sortPatchVersions(['0.10.0', '0.2.0', '1.0.0', '0.2.10', '0.2.9'])).toEqual([
      '0.2.0',
      '0.2.9',
      '0.2.10',
      '0.10.0',
      '1.0.0',
    ]);
  });
});

describe('duePatchNotes', () => {
  it('gives a league that never had any the latest one only', () => {
    expect(duePatchNotes(['0.1.0', '0.2.0', '0.1.1'], [])).toEqual(['0.2.0']);
    expect(duePatchNotes([], [])).toEqual([]);
  });

  it('then gives every newer one, oldest first', () => {
    expect(duePatchNotes(['0.1.2', '0.1.0', '0.1.1'], ['0.1.0'])).toEqual(['0.1.1', '0.1.2']);
    expect(duePatchNotes(['0.1.10', '0.1.9'], ['0.1.9'])).toEqual(['0.1.10']);
  });

  it('gives nothing on a restart, nor an older version added late', () => {
    expect(duePatchNotes(['0.1.0', '0.1.1'], ['0.1.0', '0.1.1'])).toEqual([]);
    expect(duePatchNotes(['0.1.0', '0.1.1', '0.2.0'], ['0.2.0'])).toEqual([]);
    // A version removed since (a rollback) changes nothing.
    expect(duePatchNotes(['0.1.0'], ['0.1.1'])).toEqual([]);
  });

  it('never gives a version twice, however versions come and the bot restarts', () => {
    const version = fc.tuple(fc.nat(2), fc.nat(12), fc.nat(12)).map((parts) => parts.join('.'));
    fc.assert(
      fc.property(fc.array(fc.array(version), { maxLength: 8 }), (releases) => {
        const files = new Set<string>();
        const posted: string[] = [];
        for (const added of releases) {
          for (const one of added) files.add(one);
          posted.push(...duePatchNotes([...files], posted));
          expect(duePatchNotes([...files], posted)).toEqual([]);
        }
        expect(new Set(posted).size).toBe(posted.length);
        expect(sortPatchVersions(posted)).toEqual(posted);
      }),
    );
  });
});
