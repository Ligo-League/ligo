import { readFile } from 'node:fs/promises';
import { schema, type Db } from '@ligo/db';
import type { EmbeddedPhoto } from '@ligo/render';
import type { Title } from '@ligo/titles';
import { and, eq, inArray, isNotNull } from 'drizzle-orm';
import type { EvidenceStore } from '../assets/evidence-store.ts';
import { imageTypeOf } from './evidence.ts';
import { mapKey } from './game-maps.ts';

// The maps' pictures for the social images (maintainer, 17 December 2026): the same as the
// website's and the stream's, the Ligo admin's upload first, else the one the server ships.

const { gameMap } = schema;

function embeddable(data: Uint8Array | null): EmbeddedPhoto | null {
  const type = data && imageTypeOf(data);
  // The renderer cannot decode WebP: that map is drawn without its picture.
  return data && (type === 'image/png' || type === 'image/jpeg') ? { type, data } : null;
}

/** The picture the server ships for a map; null without one. A key is letters and digits only. */
async function shipped(key: string): Promise<EmbeddedPhoto | null> {
  try {
    const file = new URL(`../web/static/maps/${key}.jpg`, import.meta.url);
    return embeddable(new Uint8Array(await readFile(file)));
  } catch {
    return null;
  }
}

/** Each map's picture by its name as given; a map without a usable one is left out. */
export async function loadMapPhotos(
  db: Pick<Db, 'select'>,
  store: Pick<EvidenceStore, 'read'> | undefined,
  title: Title,
  names: readonly string[],
): Promise<Map<string, EmbeddedPhoto>> {
  const keys = new Map([...new Set(names)].map((name) => [name, mapKey(name)] as const));
  const uploaded = new Map(
    db
      .select({ key: gameMap.key, pictureKey: gameMap.pictureKey })
      .from(gameMap)
      .where(
        and(
          eq(gameMap.title, title),
          inArray(gameMap.key, [...keys.values()]),
          isNotNull(gameMap.pictureKey),
        ),
      )
      .all()
      .map((row) => [row.key, row.pictureKey]),
  );
  const found = await Promise.all(
    [...keys].map(async ([name, key]) => {
      if (key === '') return [];
      const picture = uploaded.get(key);
      const own = picture && store ? embeddable(await store.read(picture).catch(() => null)) : null;
      const photo = own ?? (title === 'r6' ? await shipped(key) : null);
      return photo ? [[name, photo] as const] : [];
    }),
  );
  return new Map(found.flat());
}
