// A server's whole member list for the sync and the team roles (phase 4). Asking for it is one
// gateway request (Request Guild Members) that Discord allows about once every 30 seconds per
// server: a second one inside that time is refused, which showed as "Discord ne répond pas" on
// the sync page, whose dry run and team roles each asked for it (2 December 2026). The bot has
// the GuildMembers intent, so discord.js keeps its member cache current from Discord's events:
// the full list is asked once, then read from the cache, and asked again only after a while to
// correct any drift. When Discord refuses that later request, the cache answers.

/** How long the cache is trusted before the full list is asked again. */
export const MEMBER_REFRESH_MS = 30 * 60_000;

export interface MemberSource<T> {
  /** The full list from Discord (the gateway request). */
  fetch: () => Promise<T>;
  /** What the client's cache holds now. */
  cached: () => T;
}

/** Per server: when its full list last arrived, and a request on its way. */
export function memberLists(now: () => number) {
  const fetchedAt = new Map<string, number>();
  const pending = new Map<string, Promise<unknown>>();
  return {
    async read<T>(guildId: string, source: MemberSource<T>): Promise<T> {
      const last = fetchedAt.get(guildId);
      if (last !== undefined && now() - last < MEMBER_REFRESH_MS) return source.cached();
      let request = pending.get(guildId) as Promise<T> | undefined;
      if (!request) {
        request = source.fetch().finally(() => pending.delete(guildId));
        pending.set(guildId, request);
      }
      try {
        const members = await request;
        fetchedAt.set(guildId, now());
        return members;
      } catch (error) {
        if (last !== undefined) return source.cached();
        throw error;
      }
    },
  };
}
