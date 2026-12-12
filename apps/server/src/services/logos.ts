import type { Db } from '@ligo/db';
import type { AssetStore, StoredImage } from '../assets/store.ts';
import { darkLogoFor, logoOnTile } from './logo.ts';

/**
 * The logos behind these keys, each read once. A missing or unreadable logo is simply absent:
 * the image then shows the team's colours, and the rest of the reply goes on.
 *
 * For a dark image (M-65), `dark` is the database that knows each logo's dark version: a logo
 * without one comes on its light tile, as on the website.
 */
export async function loadLogos(
  assets: AssetStore,
  keys: readonly (string | null)[],
  dark: Db | null = null,
): Promise<Map<string, StoredImage>> {
  const wanted = [...new Set(keys.filter((key): key is string => key !== null))];
  const read = async (key: string): Promise<StoredImage | null> => {
    if (dark === null) return assets.read(key);
    const darkKey = darkLogoFor(dark, key);
    const darkLogo = darkKey === null ? null : await assets.read(darkKey);
    if (darkLogo) return darkLogo;
    const logo = await assets.read(key);
    return logo && { type: 'image/png', data: logoOnTile(key, logo.data) };
  };
  const found = await Promise.all(wanted.map(async (key) => [key, await read(key)] as const));
  return new Map(found.flatMap(([key, image]) => (image ? [[key, image] as const] : [])));
}
