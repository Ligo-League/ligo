import type { Title } from '@ligo/titles';
import { html } from 'hono/html';
import { t, type Locale, type MessageKey } from '../../i18n/index.ts';
import type { GameMapView } from '../../services/game-maps.ts';
import { MAP_VIDEO_MAX_BYTES } from '../../services/map-videos.ts';
import type { AdminChange } from '../../services/ligo-admin.ts';
import {
  OPERATOR_ART_MAX_BYTES,
  OPERATOR_ICON_MAX_BYTES,
  type OperatorIconView,
} from '../../services/operator-icons.ts';
import { csrfField, formatWhen, pageOf, type Html, type Page } from '../layout.ts';
import { gameName, mapPicture } from '../parts.ts';

// `/admin/ligo` (M-57): what the Ligo admin changed, read from the audit log, and each game's
// maps (12 December 2026), for the admin only.

const snapshot = (value: unknown): string =>
  value === null ? '—' : JSON.stringify(value, null, 1);

export function ligoAdminPage(
  locale: Locale,
  changes: readonly AdminChange[],
  games: readonly Title[],
): Page {
  return pageOf(
    t(locale, 'web.ligoAdmin.title'),
    html`<h1>${t(locale, 'web.ligoAdmin.title')}</h1>
      <h2>${t(locale, 'web.ligoAdmin.games')}</h2>
      <ul>
        ${games.map(
          (title) =>
            html`<li><a href="/admin/ligo/games/${title}">${gameName(locale, title)}</a></li>`,
        )}
      </ul>
      <h2>${t(locale, 'web.ligoAdmin.changes')}</h2>
      <p class="muted">${t(locale, 'web.ligoAdmin.intro')}</p>
      ${
        changes.length === 0
          ? html`<p class="muted">${t(locale, 'web.ligoAdmin.none')}</p>`
          : html`<ul class="card queue">
              ${changes.map(
                (change) =>
                  html`<li>
                    <strong>${change.action}</strong> · ${change.entity} ${change.entityId}
                    <span class="muted">· ${formatWhen(locale, change.at, 'Europe/Paris')}</span>
                    <details>
                      <summary>${t(locale, 'web.ligoAdmin.details')}</summary>
                      <p>${t(locale, 'web.ligoAdmin.before')}</p>
                      <pre>${snapshot(change.before)}</pre>
                      <p>${t(locale, 'web.ligoAdmin.after')}</p>
                      <pre>${snapshot(change.after)}</pre>
                    </details>
                  </li>`,
              )}
            </ul>`
      }`,
  );
}

const DONE = {
  add: 'web.ligoGame.done.add',
  known: 'web.ligoGame.done.known',
  rename: 'web.ligoGame.done.rename',
  retire: 'web.ligoGame.done.retire',
  restore: 'web.ligoGame.done.restore',
  picture: 'web.ligoGame.done.picture',
  icon_removed: 'web.ligoGame.done.iconRemoved',
  art_removed: 'web.ligoGame.done.artRemoved',
  video: 'web.ligoGame.done.video',
  video_removed: 'web.ligoGame.done.videoRemoved',
} as const satisfies Record<string, MessageKey>;
const ERRORS = {
  not_allowed: 'web.ligoGame.error.not_allowed',
  not_found: 'web.ligoGame.error.not_found',
  unknown_game: 'web.ligoGame.error.unknown_game',
  invalid_name: 'web.ligoGame.error.invalid_name',
  taken: 'web.ligoGame.error.taken',
  invalid_picture: 'web.ligoGame.error.invalid_picture',
  picture_too_big: 'web.ligoGame.error.picture_too_big',
  no_icons: 'web.ligoGame.error.no_icons',
  icon_not_found: 'web.ligoGame.error.icon_not_found',
  invalid_video: 'web.ligoGame.error.invalid_video',
  video_too_big: 'web.ligoGame.error.video_too_big',
  video_missing: 'web.ligoGame.error.video_missing',
  storage: 'web.ligoGame.error.storage',
} as const satisfies Record<string, MessageKey>;

/** A message from the address's `done` or `error`, only for the ones this page sends. */
const flashOf = <K extends string>(
  table: Record<K, MessageKey>,
  value: string | null,
): MessageKey | null => (value !== null && Object.hasOwn(table, value) ? table[value as K] : null);

/** What went wrong with a video, for the script that sends it (`static/map-video.js`). */
export const ligoGameError = (locale: Locale, error: string): string =>
  t(locale, flashOf(ERRORS, error) ?? 'web.ligoGame.error.storage');

/** `/admin/ligo/games/:title`: a game's maps, their names, pictures and retirement. */
export function ligoGamePage(
  locale: Locale,
  data: {
    title: Title;
    maps: readonly GameMapView[];
    /** The maps whose picture the server ships, not in the list yet. */
    known: readonly string[];
    pictures: Readonly<Record<string, string>>;
    /** The operator icons uploaded, and the operators the replays name that still have none. */
    operators: readonly OperatorIconView[];
    withoutIcon: readonly string[];
    /** The large pictures of the stream's MVP scenes, the same way. */
    art: readonly OperatorIconView[];
    withoutArt: readonly string[];
    csrf: string;
    done: string | null;
    error: string | null;
    /** What the last upload of icons kept and left out, from the address. */
    uploaded: { saved: number; skipped: number };
  },
): Page {
  const base = `/admin/ligo/games/${data.title}`;
  const game = gameName(locale, data.title);
  const done = flashOf(DONE, data.done);
  const error = flashOf(ERRORS, data.error);
  return pageOf(
    t(locale, 'web.ligoGame.title', { game }),
    html`<h1>${t(locale, 'web.ligoGame.title', { game })}</h1>
      <p class="muted">${t(locale, 'web.ligoGame.intro')}</p>
      <p>
        <a href="#maps">${t(locale, 'web.ligoGame.maps')}</a> ·
        <a href="#operators">${t(locale, characters(data.title).title)}</a>
      </p>
      ${done ? html`<p class="flash">${t(locale, done)}</p>` : ''}
      ${
        data.done === 'icons' || data.done === 'art'
          ? html`<p class="flash">
              ${t(locale, data.done === 'art' ? 'web.ligoGame.done.art' : 'web.ligoGame.done.icons', { n: String(data.uploaded.saved) })}
            </p>`
          : ''
      }
      ${
        (data.done === 'icons' || data.done === 'art') && data.uploaded.skipped > 0
          ? html`<p class="field-error">
              ${t(locale, 'web.ligoGame.error.iconsSkipped', {
                n: String(data.uploaded.skipped),
              })}
            </p>`
          : ''
      }
      <h2 id="maps">${t(locale, 'web.ligoGame.maps')}</h2>
      ${error ? html`<p class="field-error">${t(locale, error)}</p>` : ''}
      ${
        data.known.length > 0
          ? html`<form class="card stack" method="post" action="${base}/maps/known">
              ${csrfField(data.csrf)}
              <p>${t(locale, 'web.ligoGame.knownIntro', { maps: data.known.join(', ') })}</p>
              <button type="submit">
                ${t(locale, 'web.ligoGame.addKnown', { count: String(data.known.length) })}
              </button>
            </form>`
          : ''
      }
      <form class="card stack" method="post" action="${base}/maps">
        ${csrfField(data.csrf)}
        <label for="new-map">${t(locale, 'web.ligoGame.name')}</label>
        <input id="new-map" name="name" type="text" maxlength="40" required />
        <button type="submit">${t(locale, 'web.ligoGame.add')}</button>
      </form>
      ${
        data.maps.length === 0
          ? html`<p class="muted">${t(locale, 'web.ligoGame.none')}</p>`
          : html`<ul class="card queue">
              ${data.maps.map(
                (map) =>
                  html`<li>
                    ${mapPicture(map.name, 'thumb', data.pictures)}
                    <strong>${map.name}</strong>
                    ${
                      map.retired
                        ? html`<span class="muted"> · ${t(locale, 'web.ligoGame.retired')}</span>`
                        : ''
                    }
                    <form method="post" action="${base}/maps/${map.id}/rename">
                      ${csrfField(data.csrf)}
                      <label for="map-${map.id}">${t(locale, 'web.ligoGame.name')}</label>
                      <input
                        id="map-${map.id}"
                        name="name"
                        type="text"
                        maxlength="40"
                        required
                        value="${map.name}"
                      />
                      <button type="submit">${t(locale, 'web.ligoGame.rename')}</button>
                    </form>
                    <form
                      method="post"
                      action="${base}/maps/${map.id}/picture"
                      enctype="multipart/form-data"
                    >
                      ${csrfField(data.csrf)}
                      <label for="picture-${map.id}">${t(locale, 'web.ligoGame.picture')}</label>
                      <input
                        id="picture-${map.id}"
                        name="picture"
                        type="file"
                        accept="image/png,image/jpeg,image/webp"
                        required
                      />
                      <button type="submit">${t(locale, 'web.ligoGame.upload')}</button>
                    </form>
                    ${videoForms(locale, `${base}/maps/${String(map.id)}/video`, map, data.csrf)}
                    <form method="post" action="${base}/maps/${map.id}/retire">
                      ${csrfField(data.csrf)}
                      <input type="hidden" name="retired" value="${map.retired ? '0' : '1'}" />
                      <button type="submit">
                        ${t(locale, map.retired ? 'web.ligoGame.restore' : 'web.ligoGame.retire')}
                      </button>
                    </form>
                  </li>`,
              )}
            </ul>`
      }
      ${operatorsSection(locale, `${base}/operators`, {
        id: 'operators',
        title: t(locale, characters(data.title).title),
        intro: t(locale, characters(data.title).intro, {
          kb: String(OPERATOR_ICON_MAX_BYTES / 1024),
        }),
        label: 'web.ligoGame.icons',
        send: 'web.ligoGame.uploadIcons',
        without: 'web.ligoGame.withoutIcon',
        none: 'web.ligoGame.noIcons',
        pictures: data.operators,
        missing: data.withoutIcon,
        csrf: data.csrf,
      })}
      ${operatorsSection(locale, `${base}/operator-art`, {
        id: 'operator-art',
        title: t(locale, 'web.ligoGame.art'),
        intro: t(locale, 'web.ligoGame.artIntro', {
          mb: String(OPERATOR_ART_MAX_BYTES / 1024 / 1024),
        }),
        label: 'web.ligoGame.artFiles',
        send: 'web.ligoGame.uploadArt',
        without: 'web.ligoGame.withoutArt',
        none: 'web.ligoGame.noArt',
        pictures: data.art,
        missing: data.withoutArt,
        csrf: data.csrf,
      })}
      <script src="/static/map-video.js" defer></script>`,
  );
}

/** A map's cinematic: sent by the page's script, straight to the storage; then removed here. */
function videoForms(locale: Locale, action: string, map: GameMapView, csrf: string): Html {
  const mb = String(MAP_VIDEO_MAX_BYTES / 1024 / 1024);
  return html`<form
      method="post"
      action="${action}"
      data-map-video
      data-failed="${t(locale, 'web.ligoGame.error.storage')}"
    >
      ${csrfField(csrf)}
      <input type="hidden" name="key" value="" />
      <label for="video-${map.id}">${t(locale, 'web.ligoGame.video', { mb })}</label>
      <input id="video-${map.id}" type="file" accept="video/mp4,video/webm" required />
      <button type="submit">
        ${t(locale, map.hasVideo ? 'web.ligoGame.replaceVideo' : 'web.ligoGame.sendVideo')}
      </button>
      <span class="muted" role="status" data-status></span>
    </form>
    ${
      map.hasVideo
        ? html`<form method="post" action="${action}/remove">
            ${csrfField(csrf)}
            <span class="muted">${t(locale, 'web.ligoGame.hasVideo')}</span>
            <button type="submit">${t(locale, 'web.ligoGame.removeVideo')}</button>
          </form>`
        : ''
    }`;
}

/** What a game calls its characters: R6's operators, Valorant's agents. */
const characters = (title: Title) =>
  title === 'valorant'
    ? ({ title: 'web.ligoGame.agents', intro: 'web.ligoGame.agentsIntro' } as const)
    : ({ title: 'web.ligoGame.operators', intro: 'web.ligoGame.operatorsIntro' } as const);

/** A set of operator pictures: one form for all of it, what is left, and each one to remove. */
function operatorsSection(
  locale: Locale,
  action: string,
  data: {
    id: string;
    title: string;
    intro: string;
    label: MessageKey;
    send: MessageKey;
    /** The operators the replays name with no picture, and what to say without any picture. */
    without: MessageKey;
    none: MessageKey;
    pictures: readonly OperatorIconView[];
    missing: readonly string[];
    csrf: string;
  },
): Html {
  const field = `${data.id}-files`;
  return html`<h2 id="${data.id}">${data.title}</h2>
    <p class="muted">${data.intro}</p>
    <form class="card stack" method="post" action="${action}" enctype="multipart/form-data">
      ${csrfField(data.csrf)}
      <label for="${field}">${t(locale, data.label)}</label>
      <input
        id="${field}"
        name="icons"
        type="file"
        multiple
        accept="image/png,image/jpeg,image/webp"
        required
      />
      <button type="submit">${t(locale, data.send)}</button>
    </form>
    ${
      data.missing.length > 0
        ? html`<p>${t(locale, data.without, { operators: data.missing.join(', ') })}</p>`
        : ''
    }
    ${
      data.pictures.length === 0
        ? html`<p class="muted">${t(locale, data.none)}</p>`
        : html`<ul class="card op-icons">
            ${data.pictures.map(
              (icon) =>
                html`<li>
                  <img src="${icon.url}" alt="" width="32" height="32" />
                  <span>${icon.key}</span>
                  <form method="post" action="${action}/${icon.key}/remove">
                    ${csrfField(data.csrf)}
                    <button type="submit" class="danger">
                      ${t(locale, 'web.ligoGame.removeIcon')}
                      <span class="vh">${icon.key}</span>
                    </button>
                  </form>
                </li>`,
            )}
          </ul>`
    }`;
}
