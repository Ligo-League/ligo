import type { PlayerTodo, TeamTodo } from '@ligo/core';
import { TITLES, type Title } from '@ligo/titles';
import { html, raw } from 'hono/html';
import { t, type Locale } from '../../i18n/index.ts';
import type { MeChecklist, TeamItem } from '../../services/checklist.ts';
import type { RegistrationSteps } from '../../services/registrations.ts';
import { longDate, type Html } from '../layout.ts';
import { renderMarkdown } from '../markdown.ts';
import { manageTabPath } from './team-manage.ts';

// "To do" (M-58): what a team or a player still has to do, each item a link to the page that
// does it. Nothing is shown when nothing is left.

const isTitle = (title: string): title is Title => (TITLES as readonly string[]).includes(title);

function teamLine(locale: Locale, slug: string, item: TeamItem): Html {
  const { todo } = item;
  const opponent = item.opponent ?? '?';
  const [text, href] = ((): [string, string] => {
    switch (todo.kind) {
      case 'lineup_short':
        return [
          t(locale, 'web.todo.lineup_short', { count: todo.count, needed: todo.needed }),
          manageTabPath(slug, 'players'),
        ];
      case 'no_captain':
        return [t(locale, 'web.todo.no_captain'), manageTabPath(slug, 'players')];
      case 'match_time_missing':
        return [
          t(locale, 'web.todo.match_time_missing', { opponent }),
          `/matches/${String(todo.matchId)}`,
        ];
      case 'match_time_answer':
        return [
          t(locale, 'web.todo.match_time_answer', { opponent }),
          `/matches/${String(todo.matchId)}`,
        ];
      case 'moss_replays':
        return [
          t(locale, 'web.todo.moss_replays', { opponent }),
          `/matches/${String(todo.matchId)}/replays`,
        ];
      case 'moss_files':
        return [
          t(locale, 'web.todo.moss_files', { opponent, missing: todo.missing }),
          `/matches/${String(todo.matchId)}/replays`,
        ];
      case 'no_manager':
        return [t(locale, 'web.todo.no_manager'), manageTabPath(slug, 'officials')];
    }
  })();
  return line(locale, todo, text, href);
}

function playerLine(locale: Locale, todo: PlayerTodo): Html {
  const [text, href] = ((): [string, string] => {
    switch (todo.kind) {
      case 'role_invite':
        return [
          todo.count === 1
            ? t(locale, 'web.todo.role_invite.one')
            : t(locale, 'web.todo.role_invite.many', { count: todo.count }),
          '/me#invites',
        ];
      case 'game_account':
        return [
          t(locale, 'web.todo.game_account', {
            title: isTitle(todo.title) ? t(locale, `title.${todo.title}`) : todo.title,
          }),
          '/me#game',
        ];
      case 'stats_consent':
        return [t(locale, 'web.todo.stats_consent'), '/me#consent'];
      case 'moss_file':
        return [
          t(locale, 'web.todo.moss_file', { opponent: todo.opponent }),
          `/matches/${String(todo.matchId)}/replays`,
        ];
    }
  })();
  return line(locale, todo, text, href);
}

function line(locale: Locale, todo: PlayerTodo | TeamTodo, text: string, href: string): Html {
  return html`<li class="todo-${todo.level}">
    <a href="${href}">${text}</a>
    ${todo.level === 'advised' ? html`<span class="muted">· ${t(locale, 'web.todo.advised')}</span>` : ''}
  </li>`;
}

const helpLine = (locale: Locale): Html => html`${raw(renderMarkdown(t(locale, 'web.todo.help')))}`;

/** The roster's list, on its settings page. */
export function teamTodoBox(
  locale: Locale,
  slug: string,
  items: readonly TeamItem[],
): Html | string {
  if (items.length === 0) return '';
  return html`<section class="card todo">
    <h2>${t(locale, 'web.todo.title')}</h2>
    <ul>
      ${items.map((item) => teamLine(locale, slug, item))}
    </ul>
    ${helpLine(locale)}
  </section>`;
}

/**
 * From a new team to a registered one, while its league takes registrations: each step done or
 * to do, the next one a link (maintainer, 13 December 2026).
 */
export function registrationStepsBox(
  locale: Locale,
  slug: string,
  steps: RegistrationSteps | null,
): Html | string {
  if (steps === null) return '';
  const invited = steps.players >= steps.starters;
  const ready = invited && steps.ready >= steps.starters;
  const step = (done: boolean, body: Html | string) =>
    html`<li class="${done ? 'done' : ''}">${body}</li>`;
  return html`<section class="card steps">
    <h2>
      ${t(locale, 'web.steps.title', { competition: steps.competition, season: steps.season })}
    </h2>
    ${
      steps.closesOn === null
        ? ''
        : html`<p class="muted">
            ${t(locale, 'web.register.openUntil', { date: longDate(locale, steps.closesOn, -1) })}
          </p>`
    }
    <ol>
      ${step(
        invited,
        html`<a href="${manageTabPath(slug, 'players')}">${t(locale, 'web.steps.invite')}</a>
          <span class="muted"
            >${t(locale, 'web.steps.inviteCount', { players: steps.players, starters: steps.starters })}</span
          >`,
      )}
      ${step(
        ready,
        html`${t(locale, 'web.steps.profiles')}
          <span class="muted"
            >${t(locale, 'web.steps.profilesCount', { ready: steps.ready, players: steps.players })}</span
          >`,
      )}
      ${step(
        steps.registration !== null,
        steps.registration === null
          ? html`<a href="${steps.path}">${t(locale, 'web.steps.register')}</a>`
          : t(locale, 'web.steps.registered'),
      )}
      ${step(
        false,
        steps.registration === null
          ? t(locale, 'web.steps.lineup')
          : html`<a href="/registrations/${String(steps.registration.id)}"
              >${t(locale, 'web.steps.lineup')}</a
            >`,
      )}
    </ol>
  </section>`;
}

/** The player's own list on `/me`, then each roster's they act for. */
export function meTodoBox(locale: Locale, checklist: MeChecklist): Html | string {
  if (checklist.player.length === 0 && checklist.teams.length === 0) return '';
  return html`<section class="card todo">
    <h2>${t(locale, 'web.todo.title')}</h2>
    ${
      checklist.player.length > 0
        ? html`<ul>
            ${checklist.player.map((todo) => playerLine(locale, todo))}
          </ul>`
        : ''
    }
    ${checklist.teams.map(
      (team) =>
        html`<h3>
            <a href="${manageTabPath(team.slug, 'identity')}">${team.name}</a>
          </h3>
          <ul>
            ${team.items.map((item) => teamLine(locale, team.slug, item))}
          </ul>`,
    )}
    ${helpLine(locale)}
  </section>`;
}
