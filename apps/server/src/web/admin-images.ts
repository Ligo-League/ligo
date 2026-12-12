import { isFrame, renderStandingsFramePng, type FrameName, type ImageLook } from '@ligo/render';
import { findLeague, schema } from '@ligo/db';
import { eq } from 'drizzle-orm';
import type { Context, Hono } from 'hono';
import { drawCard } from '../discord/match-card.ts';
import { standingsImageInput } from '../discord/commands/standings.ts';
import { CUP_IMAGE_KINDS, drawCupImage } from '../services/cup-images.ts';
import { cupPage } from '../services/cup-page.ts';
import { seasonSlug } from '../services/paths.ts';
import { openCompetition } from '../services/admin-competitions.ts';
import { currentSeasonOf } from '../services/site.ts';
import { CAPTION_NETWORKS, socialImages } from '../services/social-images.ts';
import { leagueStandings } from '../services/standings.ts';
import type { Env, Viewer } from './app.ts';
import { imagesPageView } from './pages/admin-images.ts';
import type { RouteKit } from './route-kit.ts';
import { staffCompetitions } from './roles.ts';

// The images page (design doc section 11, `manual` mode; look phase, 2 December 2026), for the
// organisation's owner and the competition's staff: `/admin/:org/:comp/images` lists the current
// season's social images; each image is drawn on request, in the frame asked for.

const ID = /^\d{1,9}$/;

/** The look asked for (M-65), else the one the league's bot posts in. */
const lookOf = (asked: string | undefined, league: ImageLook | undefined): ImageLook =>
  asked === 'light' || asked === 'dark' ? asked : (league ?? 'light');
const KINDS = ['result', 'time', 'standings', ...CUP_IMAGE_KINDS] as const;

export function adminImagesRoutes(app: Hono<Env>, kit: RouteKit): void {
  const { deps, render, notFound, forbidden } = kit;
  const { db, locale } = deps;
  const access = async (c: Context<Env>, viewer: Viewer) =>
    openCompetition(
      db,
      { playerId: viewer.playerId, discordUserId: viewer.discordUserId },
      c.req.param('org') ?? '',
      c.req.param('comp') ?? '',
      (await staffCompetitions(db, deps.roles, viewer, deps.now())).map((entry) => entry.id),
    );

  app.get('/admin/:org/:comp/images', async (c) => {
    const viewer = c.get('viewer');
    if (!deps.login) return notFound(c);
    if (!viewer) return c.redirect(`/auth/login?next=${encodeURIComponent(c.req.path)}`, 303);
    const found = await access(c, viewer);
    if (!found.ok) return found.error === 'not_found' ? notFound(c) : forbidden(c);
    const asked = c.req.query('frame');
    const frame: FrameName = isFrame(asked) ? asked : 'square';
    // Without stats by default: a result is often posted before every player's figures are in.
    const stats = c.req.query('stats') === '1';
    // X first: it is where a league posts every result.
    const network = CAPTION_NETWORKS.find((name) => name === c.req.query('network')) ?? 'x';
    const look = lookOf(c.req.query('look'), found.row.themeJson.look);
    const images = socialImages(
      db,
      {
        id: found.row.id,
        name: found.row.name,
        slug: found.row.slug,
        orgSlug: found.orgRow.slug,
        timeZone: found.row.schedulingJson.time_zone,
      },
      locale,
      deps.now(),
      network,
    );
    c.header('Cache-Control', 'private, no-store');
    return render(
      c,
      imagesPageView(locale, {
        org: found.orgRow,
        competition: found.row,
        images,
        frame,
        stats,
        network,
        look,
      }),
    );
  });

  app.get('/admin/:org/:comp/images/:kind/:id/:file', async (c) => {
    const viewer = c.get('viewer');
    if (!deps.login || !viewer) return notFound(c);
    const kind = KINDS.find((entry) => entry === c.req.param('kind'));
    const id = c.req.param('id');
    const frame = c.req.param('file').replace(/\.png$/, '');
    if (!kind || !ID.test(id) || !isFrame(frame) || !c.req.param('file').endsWith('.png'))
      return notFound(c);
    const found = await access(c, viewer);
    if (!found.ok) return found.error === 'not_found' ? notFound(c) : forbidden(c);
    const look = lookOf(c.req.query('look'), found.row.themeJson.look);
    let png: Uint8Array | null = null;
    if (kind === 'standings') {
      const season = currentSeasonOf(db, found.row.id);
      const league = season ? findLeague(db, found.row.id, season.id) : undefined;
      const standings = league ? leagueStandings(db, league) : null;
      const table = standings?.ok ? standings.tables[Number(id)] : undefined;
      if (standings?.ok && table) {
        png = await renderStandingsFramePng(
          await standingsImageInput(locale, standings, table, deps.assets, { look, db }),
          frame,
        );
      }
    } else if (kind === 'result' || kind === 'time') {
      // A match of another competition is not this page's to draw.
      const { match, season, stage } = schema;
      const owner = db
        .select({ competitionId: season.competitionId })
        .from(match)
        .innerJoin(stage, eq(match.stageId, stage.id))
        .innerJoin(season, eq(stage.seasonId, season.id))
        .where(eq(match.id, Number(id)))
        .get();
      const drawn =
        owner?.competitionId === found.row.id
          ? await drawCard({ db, assets: deps.assets, locale }, Number(id), kind, {
              frame,
              stats: c.req.query('stats') === '1',
              look,
            })
          : null;
      png = drawn?.file.data ?? null;
    } else {
      const season = currentSeasonOf(db, found.row.id);
      const page =
        season &&
        cupPage(db, { org: found.orgRow.slug, competition: found.row.slug }, seasonSlug(season));
      if (page?.ok) {
        png = await drawCupImage(
          deps,
          page,
          { theme: found.row.themeJson, logoKey: found.row.logoKey },
          { kind, round: Number(id) },
          frame,
          look,
        );
      }
    }
    if (!png) return notFound(c);
    return c.body(new Uint8Array(png), 200, {
      'Content-Type': 'image/png',
      'Cache-Control': 'private, max-age=60',
    });
  });
}
