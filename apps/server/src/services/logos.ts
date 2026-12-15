import type { Db } from '@ligo/db';
import type { ImageLook } from '@ligo/render';
import type { AssetStore, StoredImage } from '../assets/store.ts';
import { darkLogoFor, logoReadableOn } from './logo.ts';

/**
 * The logo a page or a picture shows in this look (M-65): on a dark background the version its
 * team or club sent for it, else the logo itself, adapted when it would vanish there. `db` knows
 * the versions sent. Null when the logo is missing or unreadable.
 */
export async function readLogo(
  assets: Pick<AssetStore, 'read'>,
  key: string,
  look: ImageLook,
  db: Db | null,
): Promise<StoredImage | null> {
  const darkKey = look === 'dark' && db !== null ? darkLogoFor(db, key) : null;
  const dark = darkKey === null ? null : await assets.read(darkKey);
  if (dark) return dark;
  const logo = await assets.read(key);
  return logo && { type: 'image/png', data: logoReadableOn(look, key, logo.data) };
}

/**
 * The logos behind these keys, each read once, for a picture of this look. A missing or
 * unreadable logo is simply absent: the image then shows the team's colours, and the rest of the
 * reply goes on.
 */
export async function loadLogos(
  assets: AssetStore,
  keys: readonly (string | null)[],
  look: ImageLook = 'light',
  db: Db | null = null,
): Promise<Map<string, StoredImage>> {
  const wanted = [...new Set(keys.filter((key): key is string => key !== null))];
  const found = await Promise.all(
    wanted.map(async (key) => [key, await readLogo(assets, key, look, db)] as const),
  );
  return new Map(found.flatMap(([key, image]) => (image ? [[key, image] as const] : [])));
}
