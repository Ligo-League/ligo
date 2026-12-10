import { describe, expect, it } from 'vitest';
import { testSite } from './testing.ts';

// `/patch-notes`: what changed in Ligo, for everyone (maintainer, 10 December 2026).

describe('the patch notes page', () => {
  it('lists every version, the latest first, without logging in', async () => {
    const { request } = testSite({
      patchNotes: [
        { version: '0.1.0', markdown: '# Ligo 0.1.0\n\n## Nouveautés\n\n- Le début.' },
        { version: '0.1.1', markdown: '# Ligo 0.1.1\n\n## Nouveautés\n\n- <b>La suite</b>.' },
      ],
    });
    const response = await request('/patch-notes');
    expect(response.status).toBe(200);
    const page = await response.text();
    expect(page.indexOf('Ligo 0.1.1</h2>')).toBeGreaterThan(0);
    expect(page.indexOf('Ligo 0.1.0</h2>')).toBeGreaterThan(page.indexOf('Ligo 0.1.1</h2>'));
    // Each section has an anchor of its own, and raw HTML shows as text.
    expect(page).toContain('<h3 id="nouveautes">');
    expect(page).toContain('<h3 id="nouveautes-2">');
    expect(page).toContain('&lt;b&gt;La suite&lt;/b&gt;');
  });

  it('is linked from every page’s footer, and says when there is none', async () => {
    const { request } = testSite();
    expect(await (await request('/')).text()).toContain('href="/patch-notes"');
    expect(await (await request('/patch-notes')).text()).toContain('Aucune pour le moment.');
  });
});
