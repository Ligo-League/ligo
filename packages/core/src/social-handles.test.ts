import { describe, expect, it } from 'vitest';
import { checkSocialHandle, SOCIAL_NETWORKS, socialHandles, socialUrl } from './social-handles.ts';

// A club's account names on social networks (maintainer, 10 December 2026), typed as teams write
// them: with or without @, or as the profile's address.

const handle = (network: (typeof SOCIAL_NETWORKS)[number], text: string) => {
  const checked = checkSocialHandle(network, text);
  return checked.ok ? checked.handle : 'refused';
};

describe('checkSocialHandle', () => {
  it('reads a name with or without @, and a profile’s address', () => {
    for (const text of [
      'CivitasEsport',
      ' @CivitasEsport ',
      'x.com/CivitasEsport',
      'https://x.com/CivitasEsport',
      'https://twitter.com/CivitasEsport/',
      'https://mobile.twitter.com/CivitasEsport?s=21&t=abc',
      // Copying from some apps adds invisible marks.
      '‪@CivitasEsport‬',
    ]) {
      expect(handle('x', text), text).toBe('CivitasEsport');
    }
    expect(handle('instagram', 'https://www.instagram.com/civitas.esport_/?hl=fr')).toBe(
      'civitas.esport_',
    );
    expect(handle('bluesky', 'https://bsky.app/profile/civitas.bsky.social')).toBe(
      'civitas.bsky.social',
    );
  });

  it('completes a Bluesky name, and keeps one on the club’s own domain', () => {
    expect(handle('bluesky', '@civitas')).toBe('civitas.bsky.social');
    expect(handle('bluesky', 'civitasesport.com')).toBe('civitasesport.com');
  });

  it('is nothing when left empty', () => {
    for (const network of SOCIAL_NETWORKS) {
      expect(checkSocialHandle(network, '  ')).toEqual({ ok: true, handle: null });
    }
  });

  it('refuses another network’s address, a post, and what cannot be a name', () => {
    for (const text of [
      'https://www.instagram.com/civitas',
      'https://x.com/CivitasEsport/status/123',
      'https://x.com/',
      'https://notx.com/civitas',
      'Civitas Esport',
      'sixteen_letters_',
      'a b @everyone',
      'javascript:alert(1)',
      '@',
    ]) {
      expect(handle('x', text), text).toBe('refused');
    }
    expect(handle('instagram', 'x.com/civitas')).toBe('refused');
    expect(handle('bluesky', 'did:plc:abc')).toBe('refused');
  });
});

describe('socialHandles', () => {
  it('finds a club’s names among its links, the first of each network', () => {
    expect(
      socialHandles([
        'https://civitasesport.com/',
        'https://twitter.com/CivitasEsport',
        'https://x.com/Another',
        'https://www.instagram.com/civitas_esport/',
      ]),
    ).toEqual({ x: 'CivitasEsport', instagram: 'civitas_esport', bluesky: null });
    expect(socialHandles([])).toEqual({ x: null, instagram: null, bluesky: null });
  });

  it('reads back every address it makes', () => {
    const names = { x: 'Club_1', instagram: 'club.one', bluesky: 'club.bsky.social' };
    const links = SOCIAL_NETWORKS.map((network) => socialUrl(network, names[network]));
    expect(links.every((link) => link.startsWith('https://'))).toBe(true);
    expect(socialHandles(links)).toEqual(names);
  });
});
