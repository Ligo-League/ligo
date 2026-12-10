// Ligo's patch notes (maintainer, 10 December 2026): one file per version, which the bot posts
// once in the channel a league chose. A version's number is all that counts: a file edited after
// it was posted is not posted again.

const NUMBER = '(?:0|[1-9]\\d*)';
const FILE = new RegExp(`^(${NUMBER}\\.${NUMBER}\\.${NUMBER})\\.md$`);

/** The version a file holds the notes of (`0.1.0.md`), or null for any other file. */
export const patchVersionOf = (fileName: string): string | null => FILE.exec(fileName)?.[1] ?? null;

function compare(a: string, b: string): number {
  const x = a.split('.').map(Number);
  const y = b.split('.').map(Number);
  for (let i = 0; i < 3; i += 1) {
    const difference = (x[i] ?? 0) - (y[i] ?? 0);
    if (difference !== 0) return difference;
  }
  return 0;
}

/** The versions, oldest first. */
export const sortPatchVersions = (versions: readonly string[]): string[] =>
  [...versions].sort(compare);

/**
 * The versions to post now, oldest first: those newer than the last one the league had. A league
 * that never had any gets the latest only, not the whole history.
 */
export function duePatchNotes(versions: readonly string[], posted: readonly string[]): string[] {
  const sorted = sortPatchVersions(versions);
  const last = sortPatchVersions(posted).at(-1);
  return last === undefined
    ? sorted.slice(-1)
    : sorted.filter((version) => compare(version, last) > 0);
}
