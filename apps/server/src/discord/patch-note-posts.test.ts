import { schema } from '@ligo/db';
import { DiscordAPIError } from 'discord.js';
import { describe, expect, it, vi } from 'vitest';
import { leagueDatabase } from '../testing.ts';
import { tick } from './clock.ts';
import { certainlyNotPosted, patchNoteMessages, splitForDiscord } from './patch-note-posts.ts';
import { fakeGateway } from './testing.ts';

// The bot posts each version of Ligo's patch notes once in a league's channel (maintainer,
// 10 December 2026): never twice, whatever restarts, edits and refusals come in between.

const CHANNEL = '800000000000000005';
const OTHER_CHANNEL = '800000000000000006';
const note = (version: string, text = 'Du neuf.') => ({
  version,
  markdown: `# Ligo ${version}\n\n${text}`,
});
const refusal = () =>
  new DiscordAPIError({ code: 50001, message: 'Missing Access' }, 50001, 403, 'POST', 'url', {});

function league(channelId: string | null = CHANNEL) {
  const db = leagueDatabase();
  const gateway = fakeGateway();
  const logger = { error: vi.fn() };
  const choose = (id: string | null) =>
    db.update(schema.leagueGuild).set({ patchNotesChannelId: id }).run();
  choose(channelId);
  /** The server starting with these notes; `run` is a tick of its clock. */
  const start = (notes: ReturnType<typeof note>[]) => {
    const patchNotes = { notes, refused: new Set<string>() };
    const run = () =>
      tick({
        db,
        gateway,
        logger,
        locale: 'fr',
        publicUrl: new URL('https://ligoleague.eu'),
        now: () => 600,
        patchNotes,
      });
    return run;
  };
  /** The versions posted, in order, by their embeds' titles. */
  const versions = () =>
    gateway.posted.map(
      ({ message }) => /^Ligo (\S+)/.exec(message.embeds?.[0]?.title ?? '')?.[1] ?? '?',
    );
  const rows = () => db.select().from(schema.patchNotePost).all();
  return { gateway, logger, choose, start, versions, rows };
}

describe('the patch notes', () => {
  it('are posted once in the league’s channel, mentioning nobody', async () => {
    const { gateway, start, versions, rows } = league();
    const run = start([note('0.1.0', 'Du neuf pour @everyone.')]);
    await run();
    await run();
    expect(gateway.posted).toHaveLength(1);
    expect(gateway.posted[0]).toMatchObject({
      channelId: CHANNEL,
      message: {
        content: '',
        embeds: [
          {
            title: 'Ligo 0.1.0',
            description:
              'Du neuf pour @everyone.\n\n-# Toutes les notes de version : <https://ligoleague.eu/patch-notes>',
          },
        ],
      },
    });
    expect(gateway.posted[0]?.message.mentionUserIds).toBeUndefined();
    expect(rows()).toMatchObject([
      { version: '0.1.0', channelId: CHANNEL, messageId: gateway.posted[0]?.messageId },
    ]);
    // A restart, the file edited since, then another channel: still the same version.
    await start([note('0.1.0', 'Réécrit.')])();
    expect(versions()).toEqual(['0.1.0']);
  });

  it('posts every newer version after a deployment, oldest first', async () => {
    const { start, versions } = league();
    await start([note('0.1.0')])();
    await start([note('0.1.0'), note('0.1.1'), note('0.2.0')])();
    expect(versions()).toEqual(['0.1.0', '0.1.1', '0.2.0']);
  });

  it('posts nothing without a channel, then the latest version once one is chosen', async () => {
    const { start, versions, choose } = league(null);
    const run = start([note('0.1.0'), note('0.1.1')]);
    await run();
    expect(versions()).toEqual([]);
    choose(CHANNEL);
    await run();
    expect(versions()).toEqual(['0.1.1']);
    // Moving them to another channel repeats nothing.
    choose(OTHER_CHANNEL);
    await run();
    expect(versions()).toEqual(['0.1.1']);
  });

  it('tries a refused post again at the next start, or in another channel, in order', async () => {
    const { gateway, logger, start, versions, rows, choose } = league();
    await start([note('0.1.0')])();
    const post = gateway.postMessage.bind(gateway);
    const refused = vi.fn(() => Promise.reject(refusal()));
    gateway.postMessage = refused;
    const next = [note('0.1.0'), note('0.1.1'), note('0.1.2')];
    const run = start(next);
    await run();
    await run();
    // Once, and the version after it waits.
    expect(refused).toHaveBeenCalledTimes(1);
    expect(logger.error).toHaveBeenCalledTimes(1);
    expect(rows().map((row) => row.version)).toEqual(['0.1.0']);
    gateway.postMessage = post;
    choose(OTHER_CHANNEL);
    await run();
    expect(versions()).toEqual(['0.1.0', '0.1.1', '0.1.2']);
  });

  it('never repeats a post whose answer was lost', async () => {
    const { gateway, start, versions, rows } = league();
    gateway.failing = true;
    await start([note('0.1.0')])();
    gateway.failing = false;
    await start([note('0.1.0')])();
    expect(versions()).toEqual([]);
    expect(rows()).toMatchObject([{ version: '0.1.0', messageId: null }]);
    await start([note('0.1.0'), note('0.1.1')])();
    expect(versions()).toEqual(['0.1.1']);
  });

  it('posts long notes as several messages, and repeats none when one is refused', async () => {
    const { gateway, start } = league();
    const long = [`# Ligo 0.1.0`, 'a'.repeat(3000), 'b'.repeat(3000)].join('\n\n');
    const post = gateway.postMessage.bind(gateway);
    let calls = 0;
    gateway.postMessage = (channelId, message) => {
      calls += 1;
      return calls === 2 ? Promise.reject(refusal()) : post(channelId, message);
    };
    await start([{ version: '0.1.0', markdown: long }])();
    await start([{ version: '0.1.0', markdown: long }])();
    expect(calls).toBe(2);
    expect(gateway.posted).toHaveLength(1);
  });
});

describe('patchNoteMessages', () => {
  it('posts the version as the embed’s title, and its sections in bold', () => {
    const [message] = patchNoteMessages(
      'fr',
      { version: '0.1.3', markdown: '# Ligo 0.1.3\n\n## Nouveautés\n\n- Valorant.' },
      new URL('https://ligoleague.eu'),
    );
    expect(message?.embeds?.[0]).toMatchObject({
      title: 'Ligo 0.1.3',
      description: expect.stringMatching(/^\*\*Nouveautés\*\*\n\n- Valorant\./) as string,
    });
  });
});

describe('certainlyNotPosted', () => {
  it('is Discord saying no, or never reached', () => {
    expect(certainlyNotPosted(refusal())).toBe(true);
    const offline = new Error('fetch failed', {
      cause: Object.assign(new Error('getaddrinfo'), { code: 'ENOTFOUND' }),
    });
    expect(certainlyNotPosted(offline)).toBe(true);
    expect(certainlyNotPosted(new Error('This operation was aborted'))).toBe(false);
    expect(certainlyNotPosted('no')).toBe(false);
  });
});

describe('splitForDiscord', () => {
  it('cuts between paragraphs, and keeps a heading with what follows it', () => {
    expect(splitForDiscord('# T\n\nun\n\n## H\n\ndeux', 2000)).toEqual(['# T\nun\n\n## H\ndeux']);
    expect(splitForDiscord('# T\n\nun\n\n## H\n\ndeux', 12)).toEqual(['# T\nun', '## H\ndeux']);
  });

  it('cuts a long list between lines, a long line anywhere, and loses nothing', () => {
    expect(splitForDiscord('- aaaa\n- bbbb\n- cccc', 14)).toEqual(['- aaaa\n- bbbb', '- cccc']);
    const pieces = splitForDiscord('x'.repeat(25), 10);
    expect(pieces.every((piece) => piece.length <= 10)).toBe(true);
    expect(pieces.join('')).toBe('x'.repeat(25));
  });
});
