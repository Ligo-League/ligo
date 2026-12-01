import { describe, expect, it } from 'vitest';
import { memberLists, MEMBER_REFRESH_MS } from './member-cache.ts';

// A server's whole member list costs one gateway request that Discord allows about once every
// 30 seconds per server; a second one inside that time is refused. With the GuildMembers intent,
// discord.js keeps its member cache current from events, so the full list is asked once and then
// read from the cache, asked again only after a while, and the cache answers when Discord refuses.

function setup() {
  let now = 0;
  let calls = 0;
  let fail = false;
  const cache = ['cached'];
  const lists = memberLists(() => now);
  const read = () =>
    lists.read('guild', {
      fetch: () => {
        calls += 1;
        return fail ? Promise.reject(new Error('rate limited')) : Promise.resolve(['fetched']);
      },
      cached: () => cache,
    });
  return {
    read,
    calls: () => calls,
    advance: (ms: number) => (now += ms),
    failNext: (value: boolean) => (fail = value),
  };
}

describe('memberLists', () => {
  it('asks Discord once, then reads the cache', async () => {
    const { read, calls } = setup();
    expect(await read()).toEqual(['fetched']);
    expect(await read()).toEqual(['cached']);
    expect(calls()).toBe(1);
  });

  it('asks again after a while', async () => {
    const { read, calls, advance } = setup();
    await read();
    advance(MEMBER_REFRESH_MS);
    expect(await read()).toEqual(['fetched']);
    expect(calls()).toBe(2);
  });

  it('answers from the cache when Discord refuses a later request', async () => {
    const { read, advance, failNext } = setup();
    await read();
    advance(MEMBER_REFRESH_MS);
    failNext(true);
    expect(await read()).toEqual(['cached']);
  });

  it('fails when Discord refuses the first request', async () => {
    const { read, failNext } = setup();
    failNext(true);
    await expect(read()).rejects.toThrow('rate limited');
  });

  it('shares one request between callers that ask at the same time', async () => {
    const { read, calls } = setup();
    await Promise.all([read(), read()]);
    expect(calls()).toBe(1);
  });
});
