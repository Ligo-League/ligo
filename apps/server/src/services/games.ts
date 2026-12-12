import { schema, type Db } from '@ligo/db';
import { GAMES, gameInfo, TITLES, type GameInfo, type Title } from '@ligo/titles';
import { eq } from 'drizzle-orm';

// What a competition's game has (`packages/titles`, design doc section 12), for the services that
// used R6's constants: a side's size, the ranks, the account form.

const { competition } = schema;

/** A side's size for a game Ligo does not describe yet: the R6 and Valorant team of five. */
const DEFAULT_PLAYERS_PER_SIDE = 5;

/** The game a competition plays, if Ligo describes it. */
export function competitionGame(db: Pick<Db, 'select'>, competitionId: number): GameInfo | null {
  const row = db
    .select({ title: competition.title })
    .from(competition)
    .where(eq(competition.id, competitionId))
    .get();
  return row ? gameInfo(row.title) : null;
}

/** How many players each side fields in a competition's games. */
export function playersPerSide(db: Pick<Db, 'select'>, competitionId: number): number {
  return competitionGame(db, competitionId)?.playersPerSide ?? DEFAULT_PLAYERS_PER_SIDE;
}

/**
 * Whether a competition's matches have replays to send (R6). Without (Valorant), the match's
 * upload page takes MOSS files only, and no replay route or review exists for it.
 */
export function competitionHasReplays(db: Pick<Db, 'select'>, competitionId: number): boolean {
  return competitionGame(db, competitionId)?.hasReplays ?? false;
}

/**
 * The games a player may need an account for: those Ligo describes that some competition plays,
 * in Ligo's order. An instance with only R6 leagues asks for no Valorant account.
 */
export function gamesInUse(db: Pick<Db, 'select'>): GameInfo[] {
  const titles = new Set<Title>(
    db
      .select({ title: competition.title })
      .from(competition)
      .all()
      .map((row) => row.title),
  );
  return GAMES.filter((game) => titles.has(game.title));
}

/** The games some competition plays, in Ligo's order: the website's tabs (section 7). */
export function titlesInUse(db: Pick<Db, 'select'>): Title[] {
  const titles = new Set<Title>(
    db
      .select({ title: competition.title })
      .from(competition)
      .all()
      .map((row) => row.title),
  );
  return TITLES.filter((title) => titles.has(title));
}

/**
 * The game `/` opens on: the one the viewer chose last, if some competition plays it; else the
 * first whose league is running; else the first one.
 */
export function homeGame(
  titles: readonly Title[],
  running: (title: Title) => boolean,
  chosen: Title | null,
): Title | null {
  if (chosen !== null && titles.includes(chosen)) return chosen;
  return titles.find(running) ?? titles[0] ?? null;
}
