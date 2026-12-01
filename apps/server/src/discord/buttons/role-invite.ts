import { t } from '../../i18n/index.ts';
import { answerRoleInvite } from '../../services/role-invites.ts';
import type { ButtonHandler } from '../commands/types.ts';
import { roleInviteAnswered } from '../role-invite-posts.ts';

// TEMPORARY, Season 3 only (M-52): Accept and Decline under the bot's direct message inviting a
// holder of a linked team role to the lineup. Whoever clicks answers for themselves only: the
// service matches the invitation against the clicking account, so a forwarded button does
// nothing for anyone else.

function answering(accept: boolean): ButtonHandler {
  return {
    action: accept ? 'role-invite-accept' : 'role-invite-decline',
    async execute(interaction, target, context) {
      const reply = answerRoleInvite(
        context.db,
        {
          inviteId: target.entityId,
          discordUserId: interaction.user.id,
          displayName: interaction.user.displayName,
          accept,
        },
        context.now(),
      );
      if (!reply.ok) {
        await interaction.reply({
          content: t(context.locale, `web.me.error.invite_${reply.error}`),
          ephemeral: true,
        });
        return;
      }
      await interaction.update(roleInviteAnswered(context.locale, reply, context.publicUrl));
    },
  };
}

export const roleInviteButtonHandlers: readonly ButtonHandler[] = [
  answering(true),
  answering(false),
];
