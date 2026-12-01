import { schema } from '@ligo/db';
import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { TEST_STAFF_ROLE } from '../testing.ts';
import { ANA, testSite } from './testing.ts';

// The images page in `manual` mode (design doc section 11; look phase, 2 December 2026): the
// season's social images, each in the frame chosen, with its caption and buttons to download,
// copy and share.

const IMAGES = '/admin/mlb-group/lfr/images';
const pngSize = (bytes: Uint8Array) => {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  return [view.getUint32(16), view.getUint32(20)];
};

function site() {
  const browser = testSite();
  const asStaff = async () => {
    browser.setRoles([TEST_STAFF_ROLE], ANA.id);
    await browser.logIn(IMAGES);
  };
  return { ...browser, asStaff };
}

describe('the images page', () => {
  it('is for staff, linked from the competition’s admin page', async () => {
    const { request, logIn, setRoles } = site();
    await logIn(IMAGES);
    expect((await request(IMAGES)).status).toBe(403);
    setRoles([TEST_STAFF_ROLE], ANA.id);
    expect(await (await request('/admin/mlb-group/lfr')).text()).toContain(`href="${IMAGES}"`);
  });

  it('lists the results and the tables with their captions, in the frame chosen', async () => {
    const { request, asStaff } = site();
    await asStaff();
    const page = await (await request(`${IMAGES}?frame=portrait`)).text();
    // Match 1: Alpha Esport 7–4 Bravo, Ligue 1 week 1.
    expect(page).toContain('Alpha Esport 7–4 Bravo · Ligue 1, semaine 1 #LFR');
    expect(page).toContain('Classement de Ligue 1, LFR Saison 3 #LFR');
    expect(page).toContain(`src="${IMAGES}/result/1/portrait.png"`);
    expect(page).toContain('<span aria-current="true">Portrait</span>');
    expect(page).toContain('src="/static/share.js"');
  });

  it('draws each image in its frame, and nothing for another competition’s match', async () => {
    const { request, asStaff, db } = site();
    await asStaff();
    const result = await request(`${IMAGES}/result/1/landscape.png`);
    expect(result.headers.get('content-type')).toBe('image/png');
    expect(pngSize(new Uint8Array(await result.arrayBuffer()))).toEqual([1600, 900]);
    const table = await request(`${IMAGES}/standings/0/portrait.png`);
    expect(pngSize(new Uint8Array(await table.arrayBuffer()))).toEqual([1080, 1350]);
    expect((await request(`${IMAGES}/result/999/square.png`)).status).toBe(404);
    expect((await request(`${IMAGES}/result/1/story.png`)).status).toBe(404);
    // A match of the season scheduled with a time shows among the matches programmed.
    db.update(schema.match)
      .set({ scheduledAt: 1_900_000_000_000 })
      .where(eq(schema.match.id, 3))
      .run();
    expect(await (await request(IMAGES)).text()).toContain('Bravo contre Charlie');
  });
});
