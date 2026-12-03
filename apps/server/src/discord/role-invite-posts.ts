import { t, type Locale } from '../i18n/index.ts';
import type { RoleInviteAnswer } from '../services/role-invites.ts';
import type { OutgoingMessage } from './commands/types.ts';
import { pageLink } from './match-text.ts';

// TEMPORARY, Season 3 only (M-52, maintainer, 1 December 2026): the bot sent each holder of a
// linked team role a direct message with Accept and Decline. It sends none any more (maintainer,
// 3 December 2026): about a hundred at once got the bot reported for spam. Invitations are
// answered on `/me`; the buttons of the messages already sent still answer.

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
