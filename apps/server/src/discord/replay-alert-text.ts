import type { LeagueMatch } from '@ligo/db';
import { t, type Locale, type MessageKey } from '../i18n/index.ts';
import type { PendingReplayAlert } from '../services/replay-alerts.ts';
import { matchFixture } from './match-text.ts';

// The staff queue's message for a match's replay alerts (5-11): one line per alert, names only
// (never a player's account), and the link to the match's replay review page.

const DISCORD_LIMIT = 1900;

export const STITCH_CHECK_KEYS = {
  decided: 'replays.check.decided',
  no_overlap: 'replays.check.no_overlap',
  sides: 'replays.check.sides',
  rehosts: 'replays.check.rehosts',
  reported_score: 'replays.check.reported_score',
  recordings_agree: 'replays.check.recordings_agree',
} as const satisfies Record<string, MessageKey>;

export const SEGMENT_ISSUE_KEYS = {
  unknown_map: 'replays.issue.unknown_map',
  ambiguous_map: 'replays.issue.ambiguous_map',
  teams_unresolved: 'replays.issue.teams_unresolved',
  teams_differ: 'replays.issue.teams_differ',
} as const satisfies Record<string, MessageKey>;

/** A stored code's label; a code this server does not know shows as it is. */
export function codeLabel(
  locale: Locale,
  keys: Readonly<Partial<Record<string, MessageKey>>>,
  code: string,
): string {
  const key = Object.hasOwn(keys, code) ? keys[code] : undefined;
  return key === undefined ? code : t(locale, key);
}

export function replayAlertLine(
  locale: Locale,
  found: LeagueMatch,
  alert: Pick<PendingReplayAlert, 'kind' | 'detailsJson'>,
): string {
  const d = alert.detailsJson;
  const team = d.side ? found[d.side].name : '?';
  const game = d.game ?? '?';
  switch (alert.kind) {
    case 'mismatch':
      return t(locale, 'replays.alert.mismatch', { file: d.fileName ?? '?' });
    case 'unlisted_player':
    case 'crossed_player':
      return t(locale, `replays.alert.${alert.kind}`, { name: d.name ?? '?', team, game });
    case 'needs_review': {
      const checks = (d.issue ?? '')
        .split(',')
        .filter((code) => code !== '')
        .map((code) => codeLabel(locale, STITCH_CHECK_KEYS, code))
        .join(', ');
      return t(locale, 'replays.alert.needs_review', { game, checks });
    }
    case 'unassigned':
      return t(locale, 'replays.alert.unassigned', {
        lobby: d.lobbyId ?? '?',
        issue: codeLabel(locale, SEGMENT_ISSUE_KEYS, d.issue ?? ''),
      });
  }
}

export function replayAlertMessage(
  locale: Locale,
  found: LeagueMatch,
  alerts: readonly PendingReplayAlert[],
  publicUrl: URL,
): string {
  const link = new URL(`/matches/${String(found.id)}/staff/replays`, publicUrl).href;
  const lines = [t(locale, 'replays.alert.title', { match: matchFixture(locale, found), link })];
  for (const alert of alerts) {
    const line = `• ${replayAlertLine(locale, found, alert)}`;
    if (lines.join('\n').length + line.length > DISCORD_LIMIT) {
      lines.push('…');
      break;
    }
    lines.push(line);
  }
  return lines.join('\n');
}
