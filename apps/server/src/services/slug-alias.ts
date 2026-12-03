import { schema, type Db } from '@ligo/db';
import { and, asc, eq, gt } from 'drizzle-orm';

// A renamed team or club keeps its old address for a while (maintainer, 3 December 2026): it
// redirects to the new one for 30 days, or until another team or club takes the slug. A live
// team or club of that slug always wins over an alias, so taking a slug needs nothing here.

export const SLUG_ALIAS_DAYS = 30;
const DAY_MS = 24 * 60 * 60 * 1000;

type Reader = Pick<Db, 'select'>;
type Writer = Pick<Db, 'insert' | 'delete'>;

/** The slug an old address now leads to, while its alias lasts; null when it leads nowhere. */
export function aliasTarget(
  db: Reader,
  entity: schema.SlugAliasEntity,
  slug: string,
  now: number,
): string | null {
  const { slugAlias } = schema;
  const alias = db
    .select({ entityId: slugAlias.entityId })
    .from(slugAlias)
    .where(and(eq(slugAlias.entity, entity), eq(slugAlias.slug, slug), gt(slugAlias.until, now)))
    .orderBy(asc(slugAlias.id))
    .get();
  if (!alias) return null;
  const table = entity === 'team' ? schema.team : schema.club;
  const found = db
    .select({ slug: table.slug })
    .from(table)
    .where(eq(table.id, alias.entityId))
    .get();
  return found?.slug ?? null;
}

/**
 * In the rename's transaction: `from` now leads to the entity for `SLUG_ALIAS_DAYS`, and `to`,
 * its new slug, is no longer anyone's alias, its own included.
 */
export function moveSlug(
  tx: Writer,
  move: {
    orgId: number;
    entity: schema.SlugAliasEntity;
    entityId: number;
    from: string;
    to: string;
    now: number;
  },
): void {
  const { slugAlias } = schema;
  const { orgId, entity, entityId } = move;
  tx.delete(slugAlias)
    .where(
      and(eq(slugAlias.orgId, orgId), eq(slugAlias.entity, entity), eq(slugAlias.slug, move.to)),
    )
    .run();
  const until = move.now + SLUG_ALIAS_DAYS * DAY_MS;
  tx.insert(slugAlias)
    .values({ orgId, entity, entityId, slug: move.from, until })
    .onConflictDoUpdate({
      target: [slugAlias.orgId, slugAlias.entity, slugAlias.slug],
      set: { entityId, until },
    })
    .run();
}
