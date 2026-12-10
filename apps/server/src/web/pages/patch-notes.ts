import { html, raw } from 'hono/html';
import { t, type Locale } from '../../i18n/index.ts';
import type { PatchNote } from '../../services/patch-notes.ts';
import { pageOf, type Page } from '../layout.ts';
import { renderMarkdown } from '../markdown.ts';

/** `/patch-notes`: every version's notes, the latest first. */
export function patchNotesPage(locale: Locale, notes: readonly PatchNote[]): Page {
  const title = t(locale, 'patchNotes.title');
  // Each file opens on its version as a title: one level down, under the page's. Rendered as one
  // text, so that two versions' sections get different anchors.
  const markdown = [...notes]
    .reverse()
    .map((note) => note.markdown.replace(/^#/gm, '##'))
    .join('\n\n---\n\n');
  return pageOf(
    title,
    html`<h1>${title}</h1>
      ${
        notes.length === 0
          ? html`<p class="muted">${t(locale, 'patchNotes.none')}</p>`
          : html`<article class="card rules">${raw(renderMarkdown(markdown))}</article>`
      }`,
  );
}
