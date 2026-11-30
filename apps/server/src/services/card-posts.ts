import { schema, type Db } from '@ligo/db';
import { and, eq, ne } from 'drizzle-orm';

// Result announcements carrying the match's picture (phase 5-12), kept so the server's clock
// can redraw the picture when stats arrive after the result was posted. Only the latest result's
// posts are kept for a match; posts of a closed season are left as they are.

const { cardPost, match, season, stage } = schema;

export interface NewCardPost {
  matchId: number;
  channelId: string;
  messageId: string;
  content: string;
  /** The scoreboard the picture shows, as `cardDrawn` writes it. */
  drawn: string;
}

/** Forgets the match's earlier result posts: they show an older score. */
export function forgetCardPosts(db: Pick<Db, 'delete'>, matchId: number): void {
  db.delete(cardPost).where(eq(cardPost.matchId, matchId)).run();
}

export function recordCardPost(db: Pick<Db, 'insert'>, post: NewCardPost, now: number): void {
  db.insert(cardPost)
    .values({ ...post, postedAt: now })
    .onConflictDoNothing()
    .run();
}

/** Posts of validated matches in seasons still open: the ones whose stats may still change. */
export function openCardPosts(db: Pick<Db, 'select'>) {
  return db
    .select({ post: cardPost })
    .from(cardPost)
    .innerJoin(match, eq(cardPost.matchId, match.id))
    .innerJoin(stage, eq(match.stageId, stage.id))
    .innerJoin(season, eq(stage.seasonId, season.id))
    .where(and(eq(match.status, 'validated'), ne(season.status, 'closed')))
    .all()
    .map((row) => row.post);
}

export function setCardDrawn(db: Pick<Db, 'update'>, id: number, drawn: string): void {
  db.update(cardPost).set({ drawn }).where(eq(cardPost.id, id)).run();
}
