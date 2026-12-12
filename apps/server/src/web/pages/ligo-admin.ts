import type { Title } from '@ligo/titles';
import { html } from 'hono/html';
import { t, type Locale, type MessageKey } from '../../i18n/index.ts';
import type { GameMapView } from '../../services/game-maps.ts';
import type { AdminChange } from '../../services/ligo-admin.ts';
import { csrfField, formatWhen, pageOf, type Page } from '../layout.ts';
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
} as const satisfies Record<string, MessageKey>;
const ERRORS = {
  not_allowed: 'web.ligoGame.error.not_allowed',
  not_found: 'web.ligoGame.error.not_found',
  unknown_game: 'web.ligoGame.error.unknown_game',
  invalid_name: 'web.ligoGame.error.invalid_name',
  taken: 'web.ligoGame.error.taken',
  invalid_picture: 'web.ligoGame.error.invalid_picture',
  picture_too_big: 'web.ligoGame.error.picture_too_big',
} as const satisfies Record<string, MessageKey>;

/** A message from the address's `done` or `error`, only for the ones this page sends. */
const flashOf = <K extends string>(
  table: Record<K, MessageKey>,
  value: string | null,
): MessageKey | null => (value !== null && Object.hasOwn(table, value) ? table[value as K] : null);

/** `/admin/ligo/games/:title`: a game's maps, their names, pictures and retirement. */
export function ligoGamePage(
  locale: Locale,
  data: {
    title: Title;
    maps: readonly GameMapView[];
    /** The maps whose picture the server ships, not in the list yet. */
    known: readonly string[];
    pictures: Readonly<Record<string, string>>;
    csrf: string;
    done: string | null;
    error: string | null;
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
      ${done ? html`<p class="flash">${t(locale, done)}</p>` : ''}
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
      }`,
  );
}
