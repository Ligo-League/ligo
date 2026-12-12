import type { Db } from '@ligo/db';
import type { RESTPostAPIChatInputApplicationCommandsJSONBody } from 'discord.js';
import type { EvidenceStore } from '../../assets/evidence-store.ts';
import type { AssetStore } from '../../assets/store.ts';
import type { Locale } from '../../i18n/index.ts';
import type { Actor } from '../../services/permissions.ts';
import type { ButtonTarget } from '../button-id.ts';
import type { DiscordGateway } from '../gateway.ts';

/** A file the bot attaches to its reply. */
export interface CommandFile {
  name: string;
  data: Uint8Array;
}

/** A button under a message. Its `customId` comes from `buttonId`. */
export interface MessageButton {
  customId: string;
  label: string;
  style: 'primary' | 'secondary' | 'success' | 'danger';
}

/** A message the bot sends: a reply, a post in a channel, or an edit. */
/** A Discord embed: a title and a text of up to 4096 characters (patch notes). */
export interface MessageEmbed {
  title?: string;
  description: string;
}

export interface OutgoingMessage {
  /** Empty when the message is its embeds alone. */
  content: string;
  embeds?: readonly MessageEmbed[];
  files?: readonly CommandFile[];
  buttons?: readonly MessageButton[];
  /** Buttons that open a page of the website, after the others (a match's control message). */
  links?: readonly { label: string; url: string }[];
  /** The only users the message may notify; a mention of anyone else shows without pinging. */
  mentionUserIds?: readonly string[];
  /** The only roles the message may notify, such as the staff role in a reminder. */
  mentionRoleIds?: readonly string[];
}

/** A reply to an interaction; `ephemeral` shows it to the member alone. */
export interface ReplyMessage extends OutgoingMessage {
  ephemeral: boolean;
}

/** A file attached to a command, as Discord describes it. */
export interface CommandAttachment {
  url: string;
  contentType: string | null;
  size: number;
}

interface InteractionBase extends Actor {
  commandName: string;
}

/** The part of a Discord slash-command interaction that command handlers may use. */
export interface CommandInteraction extends InteractionBase {
  /** The channel the command was used in; null outside a server channel. */
  channelId: string | null;
  options: {
    /** The subcommand used, or null for a command that has none. */
    getSubcommand(): string | null;
    /** The group of that subcommand, as `staff` in `/team staff add`, or null. */
    getSubcommandGroup(): string | null;
    /** The value given for an option, or null when it was left out. */
    getString(name: string): string | null;
    getInteger(name: string): number | null;
    getBoolean(name: string): boolean | null;
    getAttachment(name: string): CommandAttachment | null;
    /** The member picked for a user option. */
    getUser(name: string): { id: string; displayName: string } | null;
    /** The channel picked for a channel option. */
    getChannel(name: string): { id: string } | null;
  };
  /** True once the reply itself has been sent; a deferral alone does not count. */
  readonly answered: boolean;
  /**
   * Tells Discord the reply is coming, for work that may take more than its 3 seconds, such as
   * rendering an image or syncing a server. The reply that follows is visible to everyone, or
   * to the member alone when deferred `ephemeral`.
   */
  defer(options?: { ephemeral?: boolean }): Promise<void>;
  /** Sends the reply; a public one gives back its message, which the bot may edit later. */
  reply(message: ReplyMessage): Promise<{ messageId: string } | null>;
}

export interface AutocompleteChoice {
  /** What the member sees, at most 100 characters. */
  name: string;
  /** What the command receives for the option. */
  value: number | string;
}

/** A member is typing an option that offers suggestions. */
export interface AutocompleteInteraction extends InteractionBase {
  /** Options already filled in, such as the match chosen before the day is typed. */
  options: Pick<CommandInteraction['options'], 'getSubcommand' | 'getInteger'>;
  /** The option being typed and its text so far. */
  focused: { name: string; value: string };
  respond(choices: readonly AutocompleteChoice[]): Promise<void>;
}

/** One field of a form. Discord shows labels of 45 characters and list entries of 100 at most. */
export type FormField =
  | {
      kind: 'select';
      id: string;
      label: string;
      options: readonly { value: string; label: string }[];
    }
  | {
      kind: 'text';
      id: string;
      label: string;
      /** A line under the label, such as when the field becomes required. */
      description?: string;
      required: boolean;
      maxLength: number;
    };

/** A form (a Discord modal) opened from a button. Its `customId` comes from `buttonId`. */
export interface Form {
  customId: string;
  /** At most 45 characters. */
  title: string;
  fields: readonly FormField[];
}

/** A member clicked a button under one of the bot's messages. */
export interface ButtonInteraction extends Actor {
  customId: string;
  /** True once the click has been answered, by a reply, an update or a form. */
  readonly answered: boolean;
  /** Answers with a new message. */
  reply(message: ReplyMessage): Promise<void>;
  /** Replaces the message the button sits on, for example to remove buttons that were used. */
  update(message: OutgoingMessage): Promise<void>;
  /** Answers by opening a form; what the member sends arrives as a `FormSubmitInteraction`. */
  showForm(form: Form): Promise<void>;
}

/** A member sent a form the bot opened from one of its buttons. */
export interface FormSubmitInteraction extends Actor {
  customId: string;
  readonly answered: boolean;
  /** What was typed in a text field, or null when it was left empty. */
  getText(id: string): string | null;
  /** The values picked in a list field; none when it is missing. */
  getSelected(id: string): readonly string[];
  reply(message: ReplyMessage): Promise<void>;
  /** Replaces the message whose button opened the form. */
  update(message: OutgoingMessage): Promise<void>;
}

export interface CommandContext {
  locale: Locale;
  gatewayPingMs: number;
  db: Db;
  gateway: DiscordGateway;
  /** Images such as team logos. */
  assets: AssetStore;
  /** The server's copies of match evidence, such as score screenshots. */
  evidence: EvidenceStore;
  /** The current time in Unix milliseconds; services take it as a parameter. */
  now(): number;
  /** The website's address, for links in replies (`PUBLIC_URL`). */
  publicUrl: URL;
}

/** A slash command: a thin adapter that calls a service and formats the reply. */
export interface Command {
  data: RESTPostAPIChatInputApplicationCommandsJSONBody;
  execute(interaction: CommandInteraction, context: CommandContext): Promise<void>;
  autocomplete?(interaction: AutocompleteInteraction, context: CommandContext): Promise<void>;
}

/** What a kind of form does once sent. Thin, like a command. */
export interface FormHandler {
  /** The first part of the custom IDs it answers. */
  action: string;
  execute(
    interaction: FormSubmitInteraction,
    target: ButtonTarget,
    context: CommandContext,
  ): Promise<void>;
}

/** What a kind of button does. Thin, like a command: it calls a service and formats the answer. */
export interface ButtonHandler {
  /** The first part of the custom IDs it answers. */
  action: string;
  execute(
    interaction: ButtonInteraction,
    target: ButtonTarget,
    context: CommandContext,
  ): Promise<void>;
}
