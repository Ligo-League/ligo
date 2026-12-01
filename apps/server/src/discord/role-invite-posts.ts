import { t, type Locale } from '../i18n/index.ts';
import {
  recordRoleInviteDm,
  roleInvitesToSend,
  type RoleInviteAnswer,
  type RoleInviteToSend,
} from '../services/role-invites.ts';
import { buttonId } from './button-id.ts';
import type { CommandContext, OutgoingMessage } from './commands/types.ts';
import { discordTime, pageLink } from './match-text.ts';

// TEMPORARY, Season 3 only (M-52, maintainer, 1 December 2026): the bot's direct message to each
// holder of a linked team role, with Accept and Decline. They are sent one at a time, a second
// apart, after the page that linked the roles has answered: relinking LFR's roles invites about a
// hundred people, too many for one page load, and a burst of direct messages looks like spam to
// Discord. Whether each arrived is recorded, so the team can tell anyone whose DMs are closed.

/** The pause between two direct messages. */
export const DM_PAUSE_MS = 1_000;

type Sender = Pick<CommandContext, 'db' | 'gateway' | 'locale' | 'now' | 'publicUrl'> & {
  logger: { error(details: object, message: string): void };
};

const roleOf = (locale: Locale, role: 'player' | 'sub') =>
  t(locale, role === 'sub' ? 'web.registration.sub' : 'web.registration.starter');

/** The invitation, with Accept and Decline, and the same answer on `/me`. */
export function roleInviteMessage(
  locale: Locale,
  invite: Pick<RoleInviteToSend, 'id' | 'teamName' | 'role' | 'expiresAt'>,
  publicUrl: URL,
): OutgoingMessage {
  return {
    content: t(locale, 'roleInvite.dm', {
      team: invite.teamName,
      role: roleOf(locale, invite.role),
      until: discordTime(invite.expiresAt, 'D'),
      link: pageLink(publicUrl, '/me#invites'),
    }),
    buttons: [
      {
        customId: buttonId('role-invite-accept', invite.id, 0),
        label: t(locale, 'roleInvite.button.accept'),
        style: 'success',
      },
      {
        customId: buttonId('role-invite-decline', invite.id, 0),
        label: t(locale, 'roleInvite.button.decline'),
        style: 'secondary',
      },
    ],
  };
}

/** The message once answered: the outcome, with no buttons left to click. */
export function roleInviteAnswered(
  locale: Locale,
  reply: Extract<RoleInviteAnswer, { ok: true }>,
  publicUrl: URL,
): OutgoingMessage {
  return {
    content: reply.accepted
      ? t(locale, 'roleInvite.accepted', {
          team: reply.teamName,
          link: pageLink(publicUrl, '/me'),
        })
      : t(locale, 'roleInvite.declined', { team: reply.teamName }),
  };
}

const pause = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

// One run at a time in the process: a second save while the first is still sending waits, then
// finds only what the first left, so nobody is messaged twice.
let running: Promise<unknown> = Promise.resolve();

/**
 * Sends every open invitation's direct message not tried yet, a pause apart, and records whether
 * each arrived. Resolves with how many were sent and how many Discord refused.
 */
export function sendRoleInvites(
  context: Sender,
  wait: (ms: number) => Promise<void> = pause,
): Promise<{ sent: number; failed: number }> {
  const run = running.then(async () => {
    let sent = 0;
    let failed = 0;
    // The next one is read again after each pause: an invitation answered on `/me`, or cancelled
    // by its team, meanwhile is not messaged. Each one tried is recorded, so the loop ends.
    for (;;) {
      const invite = roleInvitesToSend(context.db, context.now())[0];
      if (!invite) break;
      if (sent + failed > 0) {
        await wait(DM_PAUSE_MS);
        if (!roleInvitesToSend(context.db, context.now()).some((one) => one.id === invite.id))
          continue;
      }
      try {
        await context.gateway.sendDirectMessage(
          invite.discordUserId,
          roleInviteMessage(context.locale, invite, context.publicUrl),
        );
        recordRoleInviteDm(context.db, invite.id, 'sent');
        sent += 1;
      } catch (error) {
        // Closed DMs, or the member left: the team's page says so, and `/me` still answers.
        recordRoleInviteDm(context.db, invite.id, 'failed');
        failed += 1;
        context.logger.error(
          { err: error, inviteId: invite.id },
          'Could not send a role invitation',
        );
      }
    }
    return { sent, failed };
  });
  running = run.catch(() => undefined);
  return run;
}
