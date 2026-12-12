import { FRAME_NAMES, type FrameName, type ImageLook } from '@ligo/render';
import { html } from 'hono/html';
import { t, type Locale, type MessageKey } from '../../i18n/index.ts';
import {
  CAPTION_NETWORKS,
  type CaptionNetwork,
  type SocialImage,
  type SocialImages,
} from '../../services/social-images.ts';
import { panel, type Html, type Page } from '../layout.ts';
import { NETWORK_NAMES } from './register.ts';

// The images page in `manual` mode (design doc section 11, "Social posting"): each social image
// of the current season in the frame chosen, with its caption, and buttons to download it, copy
// the caption, or share both through the browser's share sheet (`/static/share.js`).

const FRAME_KEYS = {
  square: 'images.frame.square',
  portrait: 'images.frame.portrait',
  landscape: 'images.frame.landscape',
} as const satisfies Record<FrameName, MessageKey>;

export interface ImagesPageData {
  org: { name: string; slug: string };
  competition: { name: string; slug: string };
  images: SocialImages;
  frame: FrameName;
  /** Whether the results show the players' stats. */
  stats: boolean;
  /** The network the captions mention the teams on. */
  network: CaptionNetwork;
  /** Light or dark pictures (M-65): the league's setting unless changed here. */
  look: ImageLook;
}

type Choices = Pick<ImagesPageData, 'frame' | 'stats' | 'network' | 'look'>;

function card(
  locale: Locale,
  base: string,
  { frame, stats, look }: Choices,
  image: SocialImage,
): Html {
  // Only a result has players' stats to show or leave out.
  const withStats = stats && image.kind === 'result';
  const query = `?look=${look}${withStats ? '&stats=1' : ''}`;
  const src = `${base}/images/${image.kind}/${String(image.id)}/${frame}.png${query}`;
  const file = `${image.kind}-${String(image.id)}-${frame}${withStats ? '-stats' : ''}${look === 'dark' ? '-dark' : ''}.png`;
  const captionId = `caption-${image.kind}-${String(image.id)}`;
  return html`<li class="img-card">
    <a href="${src}" target="_blank" rel="noopener"
      ><img class="img-prev img-${frame}" src="${src}" alt="${image.label}" loading="lazy"
    /></a>
    <div class="img-body">
      <strong>${image.label}</strong>
      <textarea id="${captionId}" rows="3" readonly>${image.caption}</textarea>
      <div class="acts">
        <a class="btn" href="${src}" download="${file}">${t(locale, 'images.download')}</a>
        <button type="button" class="btn" data-copy="${captionId}">
          ${t(locale, 'images.copy')}
        </button>
        <button
          type="button"
          class="btn btn-p"
          data-share="${src}"
          data-file="${file}"
          data-caption="${captionId}"
          hidden
        >
          ${t(locale, 'images.share')}
        </button>
      </div>
    </div>
  </li>`;
}

function group(
  locale: Locale,
  base: string,
  choices: Choices,
  title: string,
  images: readonly SocialImage[],
  empty: string,
): Html {
  return panel(
    title,
    images.length > 0
      ? html`<ul class="img-grid">
          ${images.map((image) => card(locale, base, choices, image))}
        </ul>`
      : html`<p class="muted">${empty}</p>`,
  );
}

/** `/admin/:org/:comp/images`. */
export function imagesPageView(locale: Locale, data: ImagesPageData): Page {
  const { org, competition, images, frame, stats, network, look } = data;
  const base = `/admin/${org.slug}/${competition.slug}`;
  const title = t(locale, 'images.title');
  const address = (change: Partial<Choices>) => {
    const chosen = { frame, stats, network, look, ...change };
    const wanted = chosen.network === 'x' ? '' : `&network=${chosen.network}`;
    return `${base}/images?frame=${chosen.frame}${chosen.stats ? '&stats=1' : ''}${wanted}&look=${chosen.look}`;
  };
  const looks = html`<span class="seg">
    ${(['light', 'dark'] as const).map((name) => {
      const label = t(locale, `images.look.${name}`);
      return name === look
        ? html`<span aria-current="true">${label}</span>`
        : html`<a href="${address({ look: name })}">${label}</a>`;
    })}
  </span>`;
  const networks = html`<span class="seg">
    ${CAPTION_NETWORKS.map((name) => {
      const label = name === 'none' ? t(locale, 'images.mention.none') : NETWORK_NAMES[name];
      return name === network
        ? html`<span aria-current="true">${label}</span>`
        : html`<a href="${address({ network: name })}">${label}</a>`;
    })}
  </span>`;
  const unknown =
    network === 'none' || images.unknownTeams.length === 0
      ? ''
      : html`<p class="muted">
          ${t(locale, 'images.mention.unknown', { network: NETWORK_NAMES[network] })}
          ${images.unknownTeams.map(
            (team, index) =>
              html`${index > 0 ? ', ' : ''}<a href="/teams/${team.slug}/manage#handle_${network}"
                  >${team.name}</a
                >`,
          )}
        </p>`;
  const statModes = html`<span class="seg">
    ${[false, true].map((mode) => {
      const label = t(locale, mode ? 'images.stats.with' : 'images.stats.without');
      return mode === stats
        ? html`<span aria-current="true">${label}</span>`
        : html`<a href="${address({ stats: mode })}">${label}</a>`;
    })}
  </span>`;
  const frames = html`<span class="seg">
    ${FRAME_NAMES.map((name) =>
      name === frame
        ? html`<span aria-current="true">${t(locale, FRAME_KEYS[name])}</span>`
        : html`<a href="${address({ frame: name })}">${t(locale, FRAME_KEYS[name])}</a>`,
    )}
  </span>`;
  const body = html`<div class="head">
      <h1>${title}</h1>
      <div class="sub">
        ${
          images.season
            ? t(locale, 'images.intro', { season: images.season.name })
            : t(locale, 'images.noSeason')
        }
      </div>
    </div>
    <section class="panel">
      <div class="filters">
        <label class="f">${t(locale, 'images.frame')} ${frames}</label>
        <span class="faint">${t(locale, 'images.frameHelp')}</span>
      </div>
      <div class="filters">
        <label class="f">${t(locale, 'images.look')} ${looks}</label>
        <span class="faint">${t(locale, 'images.lookHelp')}</span>
      </div>
      <div class="filters">
        <label class="f">${t(locale, 'images.stats')} ${statModes}</label>
        <span class="faint">${t(locale, 'images.statsHelp')}</span>
      </div>
      <div class="filters">
        <label class="f">${t(locale, 'images.mention')} ${networks}</label>
        <span class="faint">${t(locale, 'images.mentionHelp')}</span>
      </div>
      ${unknown}
    </section>
    ${
      images.cup.length > 0
        ? group(locale, base, data, t(locale, 'images.cup'), images.cup, '')
        : ''
    }
    ${group(locale, base, data, t(locale, 'images.results'), images.results, t(locale, 'images.none'))}
    ${group(locale, base, data, t(locale, 'images.times'), images.times, t(locale, 'images.none'))}
    ${group(locale, base, data, t(locale, 'images.tables'), images.tables, t(locale, 'images.none'))}
    <script src="/static/share.js" defer></script>`;
  return {
    title,
    body,
    crumbs: [
      [org.name, `/admin/${org.slug}`],
      [competition.name, base],
      [title, null],
    ],
  };
}
