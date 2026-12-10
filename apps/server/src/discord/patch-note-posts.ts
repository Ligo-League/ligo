import type { Db } from '@ligo/db';
import { DiscordAPIError } from 'discord.js';
import { t, type Locale } from '../i18n/index.ts';
import {
  claimPatchNote,
  pendingPatchNotes,
  releasePatchNote,
  setPatchNoteMessage,
  type DuePatchNote,
  type PatchNote,
} from '../services/patch-notes.ts';
import type { DiscordGateway } from './gateway.ts';
import type { ErrorLogger } from './router.ts';

// The bot's posts of Ligo's patch notes, from its clock. A version is recorded before it is
// posted, so a crash loses a post at worst: teams must never get the same notes twice.

/** The longest message Discord takes. */
export const MESSAGE_MAX = 2000;

export interface PatchNotesDeps {
  db: Db;
  gateway: Pick<DiscordGateway, 'postMessage'>;
  logger: ErrorLogger;
  locale: Locale;
  publicUrl: URL;
  now(): number;
  patchNotes?: {
    /** The notes the server was started with. */
    notes: readonly PatchNote[];
    /** The posts refused since the server started: tried again at its next start only. */
    refused: Set<string>;
  };
}

/**
 * A text as messages Discord takes: cut between paragraphs, a heading kept with what follows it,
 * then between lines, and in a line only when it has to.
 */
export function splitForDiscord(markdown: string, limit = MESSAGE_MAX): string[] {
  const blocks: string[] = [];
  let heading = '';
  for (const block of markdown.replaceAll('\r\n', '\n').split(/\n{2,}/)) {
    const text = heading === '' ? block : `${heading}\n${block}`;
    // A block of headings only waits for the next one.
    if (text.split('\n').every((line) => /^#{1,6} /.test(line))) heading = text;
    else {
      blocks.push(text);
      heading = '';
    }
  }
  if (heading !== '') blocks.push(heading);

  const messages: string[] = [];
  let current = '';
  const add = (piece: string, separator: string) => {
    const joined = current === '' ? piece : `${current}${separator}${piece}`;
    if (joined.length <= limit) {
      current = joined;
      return;
    }
    if (current !== '') messages.push(current);
    current = piece;
  };
  for (const block of blocks) {
    if (block.length <= limit) {
      add(block, '\n\n');
      continue;
    }
    block.split('\n').forEach((line, index) => {
      const separator = index === 0 ? '\n\n' : '\n';
      for (let at = 0; at === 0 || at < line.length; at += limit) {
        add(line.slice(at, at + limit), separator);
      }
    });
  }
  if (current !== '') messages.push(current);
  return messages;
}

/** The notes' messages: the text as it is, then where to read every version. */
export function patchNoteMessages(locale: Locale, note: PatchNote, publicUrl: URL): string[] {
  const link = t(locale, 'patchNotes.footer', { url: new URL('/patch-notes', publicUrl).href });
  return splitForDiscord(`${note.markdown}\n\n${link}`);
}

// The request never reached Discord.
const UNREACHABLE = ['ENOTFOUND', 'EAI_AGAIN', 'ECONNREFUSED'];

/**
 * Whether the message was certainly not posted: Discord said no, or was never reached. After any
 * other failure (a lost answer) it may be there, and posting again could repeat it.
 */
export function certainlyNotPosted(error: unknown): boolean {
  if (error instanceof DiscordAPIError) return error.status >= 400 && error.status < 500;
  for (let cause = error; cause instanceof Error; cause = cause.cause) {
    if ('code' in cause && UNREACHABLE.includes(String(cause.code))) return true;
  }
  return false;
}

async function post(deps: PatchNotesDeps, due: DuePatchNote): Promise<'posted' | 'refused'> {
  const { competitionId, channelId, note } = due;
  const details = { competitionId, channelId, version: note.version };
  const [first = '', ...rest] = patchNoteMessages(deps.locale, note, deps.publicUrl);
  try {
    const { messageId } = await deps.gateway.postMessage(channelId, { content: first });
    setPatchNoteMessage(deps.db, due, messageId);
  } catch (error) {
    if (certainlyNotPosted(error)) {
      releasePatchNote(deps.db, due);
      deps.logger.error(
        { err: error, ...details },
        'Discord refused the patch notes; tried again at the next start',
      );
      return 'refused';
    }
    deps.logger.error(
      { err: error, ...details },
      'The patch notes may not be posted; they are not sent again',
    );
    return 'posted';
  }
  for (const content of rest) {
    try {
      await deps.gateway.postMessage(channelId, { content });
    } catch (error) {
      deps.logger.error({ err: error, ...details }, 'The patch notes were posted only in part');
      break;
    }
  }
  return 'posted';
}

/** Posts the versions each league has not had, oldest first. Never throws. */
export async function patchNotesTick(deps: PatchNotesDeps): Promise<void> {
  if (!deps.patchNotes) return;
  const { notes, refused } = deps.patchNotes;
  let pending: DuePatchNote[];
  try {
    pending = pendingPatchNotes(deps.db, notes);
  } catch (error) {
    deps.logger.error({ err: error }, 'Patch notes tick failed');
    return;
  }
  for (const due of pending) {
    // One refusal holds the league's later versions back too, so they stay in order; another
    // channel chosen meanwhile is tried.
    const key = `${String(due.competitionId)}:${due.channelId}`;
    if (refused.has(key)) continue;
    try {
      if (!claimPatchNote(deps.db, due, deps.now())) continue;
      if ((await post(deps, due)) === 'refused') refused.add(key);
    } catch (error) {
      deps.logger.error({ err: error, version: due.note.version }, 'Patch notes tick failed');
      refused.add(key);
    }
  }
}
