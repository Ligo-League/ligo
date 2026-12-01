import { FRAME_NAMES, type FrameName } from '@ligo/render';
import { html } from 'hono/html';
import { t, type Locale, type MessageKey } from '../../i18n/index.ts';
import type { SocialImage, SocialImages } from '../../services/social-images.ts';
import { panel, type Html, type Page } from '../layout.ts';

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
}

function card(locale: Locale, base: string, frame: FrameName, image: SocialImage): Html {
  const src = `${base}/images/${image.kind}/${String(image.id)}/${frame}.png`;
  const file = `${image.kind}-${String(image.id)}-${frame}.png`;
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
  frame: FrameName,
  title: string,
  images: readonly SocialImage[],
  empty: string,
): Html {
  return panel(
    title,
    images.length > 0
      ? html`<ul class="img-grid">
          ${images.map((image) => card(locale, base, frame, image))}
        </ul>`
      : html`<p class="muted">${empty}</p>`,
  );
}

/** `/admin/:org/:comp/images`. */
export function imagesPageView(locale: Locale, data: ImagesPageData): Page {
  const { org, competition, images, frame } = data;
  const base = `/admin/${org.slug}/${competition.slug}`;
  const title = t(locale, 'images.title');
  const frames = html`<span class="seg">
    ${FRAME_NAMES.map((name) =>
      name === frame
        ? html`<span aria-current="true">${t(locale, FRAME_KEYS[name])}</span>`
        : html`<a href="${base}/images?frame=${name}">${t(locale, FRAME_KEYS[name])}</a>`,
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
    </section>
    ${group(locale, base, frame, t(locale, 'images.results'), images.results, t(locale, 'images.none'))}
    ${group(locale, base, frame, t(locale, 'images.times'), images.times, t(locale, 'images.none'))}
    ${group(locale, base, frame, t(locale, 'images.tables'), images.tables, t(locale, 'images.none'))}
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
