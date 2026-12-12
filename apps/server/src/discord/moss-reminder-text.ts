import { t, type Locale } from '../i18n/index.ts';
import type { MossReminderPost, MossStaffAlertPost } from '../services/moss-reminders.ts';
import type { OutgoingMessage } from './commands/types.ts';
import { matchFixture, mention, pageLink } from './match-text.ts';

// The MOSS reminder in the match's channel and the line for league staff after the last (M-66).
// Only the people named are notified: never a role, never everyone.

export function mossReminderMessage(
  locale: Locale,
  post: MossReminderPost,
  publicUrl: URL,
): OutgoingMessage {
  const people = (ids: readonly string[]) => ids.map(mention).join(' ');
  const lines = [
    t(locale, 'moss.reminder.title', {
      match: matchFixture(locale, post.match),
      n: post.number,
      max: post.max,
    }),
  ];
  if (post.players.length > 0) {
    lines.push(t(locale, 'moss.reminder.players', { people: people(post.players) }));
  }
  for (const side of post.sides) {
    const key = side.reason === 'replays' ? 'moss.reminder.replays' : 'moss.reminder.slots';
    lines.push(
      t(locale, key, { team: side.team, count: side.missing, people: people(side.people) }).trim(),
    );
  }
  if (post.unknown > 0) lines.push(t(locale, 'moss.reminder.unknown', { count: post.unknown }));
  lines.push(
    t(locale, 'moss.reminder.where', {
      link: pageLink(publicUrl, `/matches/${String(post.match.id)}/replays`),
    }),
  );
  return {
    content: lines.join('\n'),
    mentionUserIds: [...new Set([...post.players, ...post.sides.flatMap((side) => side.people)])],
  };
}

export function mossStaffAlertMessage(
  locale: Locale,
  post: MossStaffAlertPost,
  publicUrl: URL,
): OutgoingMessage {
  return {
    content: t(locale, 'moss.staffAlert', {
      match: matchFixture(locale, post.match),
      n: post.reminders,
      link: pageLink(publicUrl, `/matches/${String(post.match.id)}`),
    }),
  };
}
