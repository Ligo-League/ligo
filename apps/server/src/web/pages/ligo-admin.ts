import { html } from 'hono/html';
import { t, type Locale } from '../../i18n/index.ts';
import type { AdminChange } from '../../services/ligo-admin.ts';
import { formatWhen, pageOf, type Page } from '../layout.ts';

// `/admin/ligo` (M-57): what the Ligo admin changed, read from the audit log, for the admin only.

const snapshot = (value: unknown): string =>
  value === null ? '—' : JSON.stringify(value, null, 1);

export function ligoAdminPage(locale: Locale, changes: readonly AdminChange[]): Page {
  return pageOf(
    t(locale, 'web.ligoAdmin.title'),
    html`<h1>${t(locale, 'web.ligoAdmin.title')}</h1>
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
