import {
  ActionRowBuilder,
  AttachmentBuilder,
  ButtonBuilder,
  ButtonStyle,
  EmbedBuilder,
  LabelBuilder,
  ModalBuilder,
  StringSelectMenuBuilder,
  TextInputBuilder,
  TextInputStyle,
} from 'discord.js';
import type { Form, FormField, MessageButton, OutgoingMessage } from './commands/types.ts';

const STYLES: Record<MessageButton['style'], ButtonStyle> = {
  primary: ButtonStyle.Primary,
  secondary: ButtonStyle.Secondary,
  success: ButtonStyle.Success,
  danger: ButtonStyle.Danger,
};

const ROW_SIZE = 5;

/** An outgoing message in the shape discord.js sends, for a reply, a post or an edit. */
export function toDiscordMessage(message: OutgoingMessage) {
  const {
    content,
    embeds = [],
    files = [],
    buttons = [],
    links = [],
    mentionUserIds = [],
    mentionRoleIds = [],
  } = message;
  const all = [
    ...buttons.map((button) =>
      new ButtonBuilder()
        .setCustomId(button.customId)
        .setLabel(button.label)
        .setStyle(STYLES[button.style]),
    ),
    ...links.map((link) =>
      new ButtonBuilder().setURL(link.url).setLabel(link.label).setStyle(ButtonStyle.Link),
    ),
  ];
  return {
    // An empty text is no text: Discord refuses one, unless embeds carry the message.
    content: content === '' && embeds.length > 0 ? undefined : content,
    embeds: embeds.map((embed) => {
      const built = new EmbedBuilder().setDescription(embed.description);
      return embed.title === undefined ? built : built.setTitle(embed.title);
    }),
    files: files.map((file) => new AttachmentBuilder(Buffer.from(file.data), { name: file.name })),
    // Discord holds five buttons per row and five rows per message.
    components: Array.from({ length: Math.ceil(all.length / ROW_SIZE) }, (_row, index) =>
      new ActionRowBuilder<ButtonBuilder>().addComponents(
        all.slice(index * ROW_SIZE, (index + 1) * ROW_SIZE),
      ),
    ),
    // Text coming from team names or notes must never ping @everyone or a role: only the users
    // and roles the caller names are notified.
    allowedMentions: { parse: [], users: [...mentionUserIds], roles: [...mentionRoleIds] },
  };
}

function toLabel(field: FormField): LabelBuilder {
  const label = new LabelBuilder().setLabel(field.label);
  if (field.kind === 'select') {
    return label.setStringSelectMenuComponent(
      new StringSelectMenuBuilder()
        .setCustomId(field.id)
        .setRequired(true)
        .addOptions(field.options.map((option) => ({ value: option.value, label: option.label }))),
    );
  }
  if (field.description) label.setDescription(field.description);
  return label.setTextInputComponent(
    new TextInputBuilder()
      .setCustomId(field.id)
      .setStyle(TextInputStyle.Paragraph)
      .setRequired(field.required)
      .setMaxLength(field.maxLength),
  );
}

/** A form in the shape discord.js opens as a modal. */
export function toDiscordModal(form: Form): ModalBuilder {
  return new ModalBuilder()
    .setCustomId(form.customId)
    .setTitle(form.title)
    .addLabelComponents(form.fields.map(toLabel));
}
