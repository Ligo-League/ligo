import { html, raw } from 'hono/html';
import { t, type Locale, type MessageKey } from '../../i18n/index.ts';
import type { HelpLeague } from '../../services/help.ts';
import { gameName, pageOf, type Html, type Page } from '../layout.ts';
import { renderMarkdown } from '../markdown.ts';

// `/help` (M-58): the questions teams ask most, then each league's own rules as its settings say,
// so the page never states a rule a league does not have. The answers are Markdown from the
// message catalog, ours, rendered by the same safe renderer as the rulebook.

const SECTIONS = {
  start: ['login', 'profile', 'join', 'invite', 'club'],
  team: ['roles', 'officials', 'captain', 'lineup', 'identity'],
  matches: ['time', 'veto', 'report', 'dispute', 'files', 'forfeit'],
} as const;
type SectionId = keyof typeof SECTIONS;

const markdown = (text: string): Html => html`${raw(renderMarkdown(text))}`;

/** A time zone named after its city (`Europe/Paris`: Paris), right in summer and winter alike. */
const zoneCity = (timeZone: string): string =>
  (timeZone.split('/').at(-1) ?? timeZone).replaceAll('_', ' ');

function section(locale: Locale, id: SectionId): Html {
  return html`<section id="${id}" class="card help">
    <h2>${t(locale, `web.help.section.${id}`)}</h2>
    ${SECTIONS[id].map((item) => {
      const key = `web.help.${id}.${item}` as const;
      return html`<details>
        <summary>${t(locale, `${key}.q` as MessageKey)}</summary>
        ${markdown(t(locale, `${key}.a` as MessageKey))}
      </details>`;
    })}
  </section>`;
}

/** What one league's settings mean for its teams, sentence by sentence. */
export function leagueFacts(locale: Locale, league: HelpLeague): string[] {
  const facts = [
    t(locale, `web.help.league.validation.${league.validation}`),
    league.subsMax > 0
      ? t(locale, 'web.help.league.lineup', { starters: league.starters, subs: league.subsMax })
      : t(locale, 'web.help.league.lineupNoSubs', { starters: league.starters }),
    `${t(locale, 'web.help.league.officials', {
      managers: league.managersMax,
      coaches: league.coachesMax,
    })} ${t(locale, `web.help.league.officials.${league.officialsApproved}`)}`,
    t(locale, `web.help.league.mercato.${league.mercato}`),
    `${t(locale, 'web.help.league.times', { city: zoneCity(league.timeZone) })} ${
      league.autoSlot
        ? t(locale, 'web.help.league.extension.auto', {
            weeks: league.extensionWeeks,
            weekday: t(
              locale,
              `web.admin.settings.weekday.${league.autoSlot.weekday}` as MessageKey,
            ).toLowerCase(),
            time: league.autoSlot.time,
          })
        : t(locale, 'web.help.league.extension.staff', { weeks: league.extensionWeeks })
    }`,
  ];
  facts.push(
    league.vetoTimerMinutes === null
      ? t(locale, 'web.help.league.vetoTimed')
      : t(locale, 'web.help.league.vetoTimer', { minutes: league.vetoTimerMinutes }),
  );
  if (league.cup) facts.push(t(locale, 'web.help.league.cup'));
  facts.push(
    `${t(locale, 'web.help.league.points', { points: league.pointsPerWin })} ${t(
      locale,
      'web.help.league.forfeit',
      { winner: league.forfeit[0], loser: league.forfeit[1] },
    )}`,
  );
  if (league.statsConsent) facts.push(t(locale, 'web.help.league.consent'));
  if (league.moss) facts.push(t(locale, 'web.help.league.moss'));
  if (league.replays) {
    facts.push(t(locale, 'web.help.league.replays', { hours: league.replays.deadlineHours }));
  }
  return facts;
}

function leagueView(locale: Locale, league: HelpLeague): Html {
  const list = leagueFacts(locale, league)
    .map((fact) => `- ${fact}`)
    .join('\n');
  return html`<h3>${league.name} · ${gameName(locale, league.title)} · ${league.season}</h3>
    ${markdown(list)}
    <p>
      <a href="${league.path}/rules">${t(locale, 'web.help.league.rules')}</a>
      ${
        league.inviteUrl?.startsWith('https://')
          ? html` ·
              <a href="${league.inviteUrl}" rel="nofollow noopener"
                >${t(locale, 'web.help.league.discord')}</a
              >`
          : ''
      }
    </p>`;
}

export function helpPage(locale: Locale, leagues: readonly HelpLeague[]): Page {
  const ids = ['start', 'team', 'matches', 'league', 'contact'] as const;
  return pageOf(
    t(locale, 'web.help.title'),
    html`<h1>${t(locale, 'web.help.title')}</h1>
      ${markdown(t(locale, 'web.help.intro'))}
      <nav class="card" aria-label="${t(locale, 'web.help.toc')}">
        <ul>
          ${ids.map(
            (id) => html`<li><a href="#${id}">${t(locale, `web.help.section.${id}`)}</a></li>`,
          )}
        </ul>
      </nav>
      ${section(locale, 'start')} ${section(locale, 'team')} ${section(locale, 'matches')}
      <section id="league" class="card help">
        <h2>${t(locale, 'web.help.section.league')}</h2>
        ${
          leagues.length === 0
            ? html`<p class="muted">${t(locale, 'web.help.league.none')}</p>`
            : leagues.map((league) => leagueView(locale, league))
        }
      </section>
      <section id="contact" class="card help">
        <h2>${t(locale, 'web.help.section.contact')}</h2>
        ${markdown(t(locale, 'web.help.contact.a'))}
      </section>`,
  );
}
