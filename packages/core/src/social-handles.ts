// A club's account names on social networks, so that a league's posts can mention it (design doc
// section 11, "Captions"; maintainer, 10 December 2026). They are kept as links among the club's
// other links, so a link a club already gave counts too.

/** The networks whose posts mention an account by its name. */
export const SOCIAL_NETWORKS = ['x', 'instagram', 'bluesky'] as const;
export type SocialNetwork = (typeof SOCIAL_NETWORKS)[number];

/** A club's name on each network, without the @; null where it gave none. */
export type SocialHandles = Record<SocialNetwork, string | null>;

const NETWORKS: Record<SocialNetwork, { link: RegExp; handle: RegExp; url: string }> = {
  x: {
    link: /^(?:https?:\/\/)?(?:www\.|mobile\.)?(?:x|twitter)\.com\/@?([^/?#]+)\/?(?:[?#].*)?$/i,
    handle: /^[a-z0-9_]{1,15}$/i,
    url: 'https://x.com/',
  },
  instagram: {
    link: /^(?:https?:\/\/)?(?:www\.)?instagram\.com\/@?([^/?#]+)\/?(?:[?#].*)?$/i,
    handle: /^[a-z0-9._]{1,30}$/i,
    url: 'https://www.instagram.com/',
  },
  bluesky: {
    link: /^(?:https?:\/\/)?(?:www\.)?bsky\.app\/profile\/@?([^/?#]+)\/?(?:[?#].*)?$/i,
    // A name there is a domain: the network's own, or the club's.
    handle: /^(?:[a-z0-9-]{1,63}\.)+[a-z]{2,63}$/i,
    url: 'https://bsky.app/profile/',
  },
};

export type SocialHandleReply =
  { ok: true; handle: string | null } | { ok: false; error: 'invalid_handle' };

/** A name as typed: alone, after an @, or as the profile's address. Empty is none. */
export function checkSocialHandle(network: SocialNetwork, text: string): SocialHandleReply {
  const { link, handle } = NETWORKS[network];
  // Names copied from some apps carry invisible marks (text direction).
  const typed = text.replace(/\p{Cf}/gu, '').trim();
  if (typed === '') return { ok: true, handle: null };
  let name = link.exec(typed)?.[1] ?? typed.replace(/^@/, '');
  if (network === 'bluesky' && /^[a-z0-9-]+$/i.test(name)) name = `${name}.bsky.social`;
  return handle.test(name) ? { ok: true, handle: name } : { ok: false, error: 'invalid_handle' };
}

/** The profile's address. */
export const socialUrl = (network: SocialNetwork, handle: string): string =>
  `${NETWORKS[network].url}${handle}`;

/** The name a link leads to on a network, or null when it is not a profile there. */
export function handleOfLink(network: SocialNetwork, url: string): string | null {
  if (!NETWORKS[network].link.test(url)) return null;
  const checked = checkSocialHandle(network, url);
  return checked.ok ? checked.handle : null;
}

/** The club's names, from its links: the first profile of each network. */
export function socialHandles(links: readonly string[]): SocialHandles {
  const first = (network: SocialNetwork): string | null => {
    for (const url of links) {
      const handle = handleOfLink(network, url);
      if (handle !== null) return handle;
    }
    return null;
  };
  return { x: first('x'), instagram: first('instagram'), bluesky: first('bluesky') };
}
