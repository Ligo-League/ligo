import type { ObjectStore } from '@ligo/storage';
import type { Context } from 'hono';
import type { Env } from './app.ts';

/** How long a link to a stored file works, and how long a browser may reuse it: a little less. */
const LINK_S = 3600;
const REUSE_S = 3000;

/** One `bytes=from-to` range, as a video player asks; null for anything else. */
function rangeOf(header: string | undefined, size: number): { from: number; to: number } | null {
  const asked = /^bytes=(\d{1,15})-(\d{0,15})$/.exec(header ?? '');
  if (!asked) return null;
  const from = Number(asked[1]);
  const to = asked[2] ? Math.min(Number(asked[2]), size - 1) : size - 1;
  return from <= to ? { from, to } : null;
}

/**
 * Sends a stored video: a short-lived link to the storage where it has them, so the file never
 * goes through the server; the file itself on a machine without R2. Null when it is missing. The
 * link is never logged.
 */
export async function sendStoredFile(
  c: Context<Env>,
  objects: ObjectStore,
  file: { key: string; type: string },
  maxBytes: number,
): Promise<Response | null> {
  const fileName = file.key.split('/').at(-1) ?? 'video';
  const link = await objects.signGet(file.key, { expiresInS: LINK_S, fileName });
  if (link !== null) {
    // Reused while it works: the scene plays the same videos in a loop, without fetching them
    // again from a new address each time.
    c.header('Cache-Control', `private, max-age=${String(REUSE_S)}`);
    return c.redirect(link, 302);
  }
  const data = await objects.get(file.key, maxBytes);
  if (!data) return null;
  const range = rangeOf(c.req.header('range'), data.length);
  const headers = {
    'Content-Type': file.type,
    'Accept-Ranges': 'bytes',
    'Cache-Control': `private, max-age=${String(REUSE_S)}`,
  };
  if (!range) return c.body(new Uint8Array(data), 200, headers);
  return c.body(new Uint8Array(data.subarray(range.from, range.to + 1)), 206, {
    ...headers,
    'Content-Range': `bytes ${String(range.from)}-${String(range.to)}/${String(data.length)}`,
  });
}
