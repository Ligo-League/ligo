import { html } from 'hono/html';
import { requestWhat } from '../../discord/request-text.ts';
import { shownScore } from '../../services/series.ts';
import { t, type Locale, type MessageKey } from '../../i18n/index.ts';
import type { RequestView } from '../../services/requests.ts';
import { REQUEST_REASON_MAX_LENGTH } from '../../services/requests.ts';
import type { RegistrationToApprove } from '../../services/registration-approval.ts';
import type { QueuedDispute, QueuedReport, StaffQueue } from '../../services/staff-queue.ts';
import { lineupGapList } from './register.ts';
import { csrfField, formatWhen, pageOf, type Html, type Page } from '../layout.ts';
import { rankName } from '../parts.ts';
import { moveLine } from '../../discord/move-posts.ts';
import type { MoveToDecide } from '../../services/roster-move-apply.ts';
import type { LeagueTodo } from '../../services/checklist.ts';
import type { PendingRefusal } from '../../services/catch-up-refusals.ts';
import type { AccreditationView } from '../../services/accreditations.ts';

export interface LeagueQueue {
  competitionId: number;
  name: string;
  /** The divisions whose staff the viewer is (M-05); null for the whole league's staff. */
  divisions: string[] | null;
  /** The competition's address, `/:org/:comp`, for its own staff pages. */
  path: string | null;
  timeZone: string;
  queue: StaffQueue;
  /** Registrations waiting, seen as soon as they are filed (M-29). */
  registrations: RegistrationToApprove[];
  /** Mercato moves waiting (design doc section 7). */
  moves: MoveToDecide[];
  /** The rosters with something left to do, by kind (M-58), to remind them in a channel. */
  todos: LeagueTodo[];
  /** Catch-up matches a team refused, waiting for a decision on their page (M-68). */
  refusals: PendingRefusal[];
  /** Active commentator accreditations; management is restricted to competition staff. */
  accreditations: AccreditationView[];
  canManageAccreditations: boolean;
}

/** The staff page's tabs inside a league (maintainer, 14 December 2026: one concern each). */
export const STAFF_VIEWS = ['queue', 'teams', 'casters'] as const;
export type StaffView = (typeof STAFF_VIEWS)[number];

export interface StaffData {
  leagues: LeagueQueue[];
  /** The league shown, among `leagues`, and which of its tabs. */
  current: { competitionId: number; view: StaffView };
  csrf: string;
  now: number;
  /** What the last form did, from the address it sent back to. */
  flash: { error: boolean; key: MessageKey } | null;
}

/** An address from the database becomes a link only when it is https. */
const safeLink = (url: string | null) => (url?.startsWith('https://') ? url : null);

function disputeBlock(locale: Locale, dispute: QueuedDispute, timeZone: string): Html {
  const reason = dispute.label
    ? (dispute.label[locale] ?? dispute.label.fr)
    : t(locale, 'dispute.reason.other');
  return html`<div class="dispute">
    <p>
      ${t(locale, 'web.staff.disputedBy', {
        name: dispute.raisedBy,
        when: formatWhen(locale, dispute.at, timeZone),
        reason,
      })}
    </p>
    ${dispute.details === null ? '' : html`<blockquote>${dispute.details}</blockquote>`}
  </div>`;
}

function reportItem(
  locale: Locale,
  report: QueuedReport,
  data: Pick<StaffData, 'csrf'>,
  timeZone: string,
): Html {
  const { match } = report;
  const score = shownScore(match);
  const line = score
    ? t(locale, 'match.line', {
        division: match.division?.name ?? '—',
        week: match.week ?? '?',
        teamA: match.a.name,
        teamB: match.b.name,
        scoreA: score.scoreA,
        scoreB: score.scoreB,
      })
    : t(locale, 'match.fixture', {
        division: match.division?.name ?? '—',
        week: match.week ?? '?',
        teamA: match.a.name,
        teamB: match.b.name,
      });
  const { evidence } = report;
  // Reports from before the server kept copies only have the bot's post in Discord.
  const screenshot = evidence?.kept ? null : safeLink(evidence?.url ?? null);
  // The decision applies to the report shown: a newer one makes it stale.
  const decide = (decision: 'validate' | 'reject', label: MessageKey, danger: boolean) =>
    html`<form method="post" action="/staff/matches/${match.id}/${decision}">
      ${csrfField(data.csrf)}
      <input type="hidden" name="evidence" value="${report.evidence?.id ?? ''}" />
      <button type="submit" ${danger ? html`class="danger"` : ''}>${t(locale, label)}</button>
    </form>`;
  return html`<li class="card queue-item">
    <p><strong>${line}</strong></p>
    <p class="muted">
      ${t(locale, 'web.staff.reported', {
        name: report.reportedBy ?? '?',
        team: report.reportingTeam ?? '?',
        when: report.evidence ? formatWhen(locale, report.evidence.at, timeZone) : '?',
      })}
      ${
        match.status === 'confirmed'
          ? t(locale, 'web.staff.confirmed')
          : match.status === 'reported'
            ? t(locale, 'web.staff.awaitingOpponent')
            : ''
      }
    </p>
    ${report.screenshots.map((shot) => {
      // In a series, each map's screenshot is named by its map.
      const map =
        match.bestOf === 1 || shot.n === null
          ? null
          : shot.map
            ? t(locale, 'web.series.mapNamed', { n: String(shot.n), map: shot.map })
            : t(locale, 'web.series.mapN', { n: String(shot.n) });
      return html`${map ? html`<p class="muted">${map}</p>` : ''}
        <a class="shot" href="/evidence/${shot.evidenceId}" target="_blank" rel="noreferrer">
          <img
            src="/evidence/${shot.evidenceId}"
            alt="${t(locale, 'web.staff.screenshotAlt', { line: map ? `${line} · ${map}` : line })}"
            loading="lazy"
          />
        </a>`;
    })}
    ${report.disputes.map((dispute) => disputeBlock(locale, dispute, timeZone))}
    <p>
      ${
        screenshot
          ? html`<a href="${screenshot}" rel="noreferrer">${t(locale, 'web.staff.screenshot')}</a>
              ·`
          : ''
      }
      <a href="/matches/${match.id}">${t(locale, 'web.staff.matchPage')}</a>
    </p>
    <div class="actions">
      ${decide('validate', 'web.staff.validate', false)}
      ${decide('reject', 'web.staff.reject', true)}
    </div>
  </li>`;
}

function requestItem(
  locale: Locale,
  request: RequestView,
  data: Pick<StaffData, 'csrf' | 'now'>,
  timeZone: string,
): Html {
  const deadline =
    request.deadline === null
      ? ''
      : html`<span class="${request.deadline < data.now ? 'overdue' : ''}"
          >${t(
            locale,
            request.deadline < data.now
              ? 'web.staff.request.overdue'
              : 'web.staff.request.deadline',
            { deadline: formatWhen(locale, request.deadline, timeZone) },
          )}</span
        >`;
  const action = `/staff/requests/${String(request.id)}`;
  return html`<li class="card queue-item">
    <p>
      <strong
        >${t(locale, 'web.staff.request.title', {
          id: request.id,
          team: request.team.name,
          tag: request.team.tag,
        })}</strong
      >
    </p>
    <p>${requestWhat(locale, request, (person) => person.displayName)}</p>
    <p class="muted">
      ${t(locale, 'web.staff.request.by', {
        name: request.requester.displayName,
        when: formatWhen(locale, request.requestedAt, timeZone),
      })}
      ${deadline}
    </p>
    ${request.note === null ? '' : html`<blockquote>${request.note}</blockquote>`}
    <div class="actions">
      <form method="post" action="${action}/approve">
        ${csrfField(data.csrf)}
        <button type="submit">${t(locale, 'web.staff.approve')}</button>
      </form>
      <form method="post" action="${action}/reject" class="refuse">
        ${csrfField(data.csrf)}
        <label for="reason-${request.id}">${t(locale, 'web.staff.reason')}</label>
        <textarea
          id="reason-${request.id}"
          name="reason"
          rows="2"
          maxlength="${REQUEST_REASON_MAX_LENGTH}"
          required
        ></textarea>
        <button type="submit" class="danger">${t(locale, 'web.staff.refuse')}</button>
      </form>
    </div>
  </li>`;
}

/** A registration as staff check it: its players, what it lacks, a division, or a refusal. */
function registrationItem(
  locale: Locale,
  entry: RegistrationToApprove,
  data: StaffData,
  timeZone: string,
): Html {
  const action = `/staff/registrations/${String(entry.id)}`;
  const others = new Set(entry.onOtherRoster);
  const offServer = new Set(entry.notOnServer ?? []);
  return html`<li class="card">
    <p>
      <strong
        >${t(locale, 'web.staff.registration.title', {
          roster: entry.roster.name,
          tag: entry.roster.tag,
        })}</strong
      >
      · ${entry.club}
    </p>
    <p class="muted">
      ${t(locale, 'web.staff.request.by', {
        name: entry.filer,
        when: formatWhen(locale, entry.filedAt, timeZone),
      })}
      ·
      ${t(locale, entry.roster.hasLogo ? 'web.staff.registration.logo' : 'web.staff.registration.noLogo')}
    </p>
    ${
      entry.players.length === 0
        ? html`<p class="muted">${t(locale, 'web.registration.noPlayers')}</p>`
        : html`<table class="lineup">
            <thead>
              <tr>
                <th>${t(locale, 'web.registration.lineup.player')}</th>
                <th>${t(locale, 'web.staff.registration.account')}</th>
                <th>${t(locale, 'web.staff.registration.rank')}</th>
                <th>${t(locale, 'web.staff.registration.nationality')}</th>
                <th>${t(locale, 'web.registration.lineup.role')}</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              ${entry.players.map(
                (entryPlayer) =>
                  html`<tr>
                    <td>${entryPlayer.name}</td>
                    <td>${entryPlayer.accountName ?? '—'}</td>
                    <td>
                      ${entryPlayer.rank === null ? '—' : rankName(locale, entry.title, entryPlayer.rank)}
                    </td>
                    <td>${entryPlayer.nationality ?? '—'}</td>
                    <td>
                      ${t(locale, entryPlayer.role === 'player' ? 'web.registration.starter' : 'web.registration.sub')}${entryPlayer.captain ? html` · ${t(locale, 'web.registration.captain')}` : ''}
                    </td>
                    <td>
                      ${
                        entryPlayer.ready && !offServer.has(entryPlayer.playerId)
                          ? html`<span>${t(locale, 'web.staff.registration.ready')}</span>`
                          : ''
                      }
                      ${
                        entryPlayer.ready
                          ? ''
                          : html`<span class="field-error"
                              >${t(locale, 'web.registration.notReady')}</span
                            >`
                      }
                      ${
                        offServer.has(entryPlayer.playerId)
                          ? html`<span class="field-error"
                              >${t(locale, 'web.registration.offServer')}</span
                            >`
                          : ''
                      }
                      ${
                        others.has(entryPlayer.playerId)
                          ? html`<span class="field-error"
                              >${t(locale, 'web.staff.registration.otherRoster')}</span
                            >`
                          : ''
                      }
                    </td>
                  </tr>`,
              )}
            </tbody>
          </table>`
    }
    ${
      entry.lineup.complete
        ? ''
        : html`<div class="flash error">
            <p>${t(locale, 'web.registration.missing')}</p>
            ${lineupGapList(locale, entry.lineup.gaps)}
          </div>`
    }
    <div class="actions">
      <form method="post" action="${action}/approve">
        ${csrfField(data.csrf)}
        <label for="division-${entry.id}">${t(locale, 'web.staff.registration.division')}</label>
        <select id="division-${entry.id}" name="division" required>
          ${entry.divisions.map((division) => {
            // A returning team goes into the place it kept (O-43); staff move that place first.
            const closed =
              entry.reservedDivision === null
                ? division.teams + division.reserved >= division.max
                : division.id !== entry.reservedDivision;
            const room = { division: division.name, teams: division.teams, max: division.max };
            return html`<option
              value="${division.id}"
              ${closed ? 'disabled' : ''}
              ${division.id === entry.reservedDivision ? 'selected' : ''}
            >
              ${
                division.reserved > 0
                  ? t(locale, 'web.staff.registration.roomReserved', {
                      ...room,
                      reserved: division.reserved,
                    })
                  : t(locale, 'web.staff.registration.room', room)
              }
            </option>`;
          })}
        </select>
        ${
          entry.reservedDivision === null
            ? ''
            : html`<p class="muted">
                ${t(locale, 'web.staff.registration.reservedPlace', {
                  division:
                    entry.divisions.find((division) => division.id === entry.reservedDivision)
                      ?.name ?? '—',
                })}
              </p>`
        }
        <button type="submit">${t(locale, 'web.staff.approve')}</button>
      </form>
      <form method="post" action="${action}/reject" class="refuse">
        ${csrfField(data.csrf)}
        <label for="registration-reason-${entry.id}">${t(locale, 'web.staff.reason')}</label>
        <textarea
          id="registration-reason-${entry.id}"
          name="reason"
          rows="2"
          maxlength="${REQUEST_REASON_MAX_LENGTH}"
          required
        ></textarea>
        <button type="submit" class="danger">${t(locale, 'web.staff.refuse')}</button>
      </form>
    </div>
  </li>`;
}

function moveItem(locale: Locale, entry: MoveToDecide, data: StaffData, timeZone: string): Html {
  const { move } = entry;
  const action = `/staff/moves/${String(move.id)}`;
  return html`<li class="card">
    <p>
      <strong>${t(locale, 'web.staff.move.title', { team: entry.team.name })}</strong> :
      ${moveLine(locale, move)}
    </p>
    <p class="muted">
      ${t(locale, 'web.staff.request.by', {
        name: move.requester,
        when: formatWhen(locale, move.requestedAt, timeZone),
      })}
      ${move.counted ? '' : html` · ${t(locale, 'mercato.move.notCounted')}`} ·
      <a href="/teams/${entry.team.slug}/mercato">${t(locale, 'web.staff.move.page')}</a>
    </p>
    ${move.note === null ? '' : html`<blockquote>${move.note}</blockquote>`}
    <form class="inline" method="post" action="${action}/approve">
      ${csrfField(data.csrf)}
      <button type="submit">${t(locale, 'mercato.button.approve')}</button>
    </form>
    <form class="stack" method="post" action="${action}/reject">
      ${csrfField(data.csrf)}
      <label
        >${t(locale, 'mercato.form.reason')}
        <textarea name="reason" maxlength="500" rows="2" required></textarea>
      </label>
      <button type="submit">${t(locale, 'mercato.button.reject')}</button>
    </form>
  </li>`;
}

function section<T>(
  locale: Locale,
  title: MessageKey,
  items: readonly T[],
  render: (item: T) => Html,
): Html {
  // An empty kind says nothing: the tab says when nothing waits at all.
  if (items.length === 0) return html``;
  return html`<h3>${t(locale, title, { count: items.length })}</h3>
    <ul class="queue">
      ${items.map(render)}
    </ul>`;
}

/** What the league's rosters still have to do (M-58): each kind, then its rosters. */
function todoSection(locale: Locale, todos: readonly LeagueTodo[]): Html {
  // The tab names the section and counts its teams: no heading of its own.
  return html`${
    todos.length === 0
      ? html`<p class="muted">${t(locale, 'web.staff.todo.none')}</p>`
      : html`<p class="muted">${t(locale, 'web.staff.todo.hint')}</p>
          <ul class="queue">
            ${todos.map(
              (entry) =>
                html`<li>
                  <strong>${t(locale, `web.staff.todo.${entry.kind}`)}</strong>
                  (${entry.teams.length})${
                    entry.level === 'advised'
                      ? html` <span class="muted">· ${t(locale, 'web.todo.advised')}</span>`
                      : ''
                  }<br />
                  ${entry.teams.map(
                    (team, index) =>
                      html`${index > 0 ? ', ' : ''}<a href="/teams/${team.slug}/manage"
                          >${team.name}</a
                        >${
                          team.matchId === null
                            ? ''
                            : html` (<a href="/matches/${String(team.matchId)}"
                                  >${t(locale, 'web.staff.todo.against', {
                                    opponent: team.opponent ?? '?',
                                  })}</a
                                >)`
                        }`,
                  )}
                </li>`,
            )}
          </ul>`
  }`;
}

function accreditationSection(
  locale: Locale,
  competitionId: number,
  entries: readonly AccreditationView[],
  data: Pick<StaffData, 'csrf'>,
  timeZone: string,
): Html {
  const action = `/staff/accreditations/${String(competitionId)}`;
  // The tab names the section and counts them: a list, one line each, then the form to add one.
  return html`<section class="casters">
    ${
      entries.length === 0
        ? html`<p class="muted">${t(locale, 'web.staff.accreditation.none')}</p>`
        : html`<ul class="card cast-l">
            ${entries.map(
              (entry) =>
                html`<li>
                  <span
                    ><strong>${entry.displayName}</strong>
                    <span class="muted"
                      >· ${formatWhen(locale, entry.grantedAt, timeZone)}</span
                    ></span
                  >
                  <form method="post" action="${action}/${String(entry.id)}/revoke">
                    ${csrfField(data.csrf)}
                    <button type="submit" class="danger">
                      ${t(locale, 'web.staff.accreditation.revoke')}
                    </button>
                  </form>
                </li>`,
            )}
          </ul>`
    }
    <form class="card" method="post" action="${action}/grant">
      <h3>${t(locale, 'web.staff.accreditation.add')}</h3>
      ${csrfField(data.csrf)}
      <label
        >${t(locale, 'web.staff.accreditation.username')}
        <input type="text" name="username" maxlength="32" autocomplete="off" required />
      </label>
      <button type="submit">${t(locale, 'web.staff.accreditation.grant')}</button>
    </form>
  </section>`;
}

/** What waits for a decision in a league: everything its "À traiter" tab lists. */
export function waitingCount(league: LeagueQueue): number {
  return (
    league.queue.reports.length +
    league.queue.disputed.length +
    league.queue.requests.length +
    league.registrations.length +
    league.moves.length +
    league.refusals.length
  );
}

/** The rosters the league's checklist names, each once. */
const remindCount = (league: LeagueQueue) =>
  new Set(league.todos.flatMap((entry) => entry.teams.map((team) => team.slug))).size;

export const staffPath = (competitionId: number, view: StaffView) =>
  `/staff?league=${String(competitionId)}${view === 'queue' ? '' : `&view=${view}`}`;

function tab(href: string, label: Html | string, current: boolean): Html {
  return html`<li>
    <a href="${href}" ${current ? html`aria-current="page"` : ''}>${label}</a>
  </li>`;
}

const count = (n: number) => (n > 0 ? html`<span class="cnt">${n}</span>` : '');

/** The league's "À traiter" tab: only what waits, or a line saying nothing does. */
function queueView(locale: Locale, league: LeagueQueue, data: StaffData): Html {
  const { queue, timeZone } = league;
  if (waitingCount(league) === 0) {
    return html`<p class="note ok">${t(locale, 'web.staff.nothing')}</p>`;
  }
  return html`${section(locale, 'web.staff.reports', queue.reports, (report) =>
    reportItem(locale, report, data, timeZone),
  )}
  ${section(locale, 'web.staff.disputed', queue.disputed, (report) =>
    reportItem(locale, report, data, timeZone),
  )}
  ${section(locale, 'web.staff.requests', queue.requests, (request) =>
    requestItem(locale, request, data, timeZone),
  )}
  ${section(locale, 'web.staff.registrations', league.registrations, (entry) =>
    registrationItem(locale, entry, data, timeZone),
  )}
  ${section(locale, 'web.staff.moves', league.moves, (entry) =>
    moveItem(locale, entry, data, timeZone),
  )}
  ${section(
    locale,
    'web.staff.refusals',
    league.refusals,
    (entry) =>
      html`<li>
        <a href="/matches/${String(entry.matchId)}#catch-up"
          >${entry.team} –
          ${entry.opponent}${entry.week === null ? '' : ` (w${String(entry.week)})`}</a
        >
        · ${entry.reason ?? t(locale, 'web.catchUp.other')}
      </li>`,
  )}`;
}

/**
 * `/staff`: a tab per league the viewer is staff of, saying for which part of it, and in the
 * league shown, a tab for what waits, the teams to remind and the commentators.
 */
export function staffPage(locale: Locale, data: StaffData): Page {
  const flash = data.flash
    ? html`<p class="card flash ${data.flash.error ? 'error' : ''}">
        ${t(locale, data.flash.key)}
      </p>`
    : '';
  const league = data.leagues.find((entry) => entry.competitionId === data.current.competitionId);
  const scopeOf = (entry: LeagueQueue) =>
    entry.divisions === null ? t(locale, 'web.staff.scope.league') : entry.divisions.join(', ');
  const leagueTabs = html`<nav class="tabs boxed mt" aria-label="${t(locale, 'web.staff.leagues')}">
    <ul>
      ${data.leagues.map((entry) =>
        tab(
          staffPath(entry.competitionId, 'queue'),
          html`${entry.name}<span class="mt-map">${scopeOf(entry)}</span
            >${count(waitingCount(entry))}`,
          entry.competitionId === data.current.competitionId,
        ),
      )}
    </ul>
  </nav>`;
  const view = data.current.view;
  const body = league
    ? html`<div class="st-head">
          <p>
            ${t(
              locale,
              league.divisions === null ? 'web.staff.youAre.league' : 'web.staff.youAre.divisions',
              { league: league.name, divisions: (league.divisions ?? []).join(', ') },
            )}
          </p>
          ${
            league.path === null
              ? ''
              : html`<p class="muted">
                  <a href="${league.path}/discord/channels"
                    >${t(locale, 'web.staff.channelsLink')}</a
                  >
                  · <a href="/admin${league.path}">${t(locale, 'web.staff.adminLink')}</a>
                </p>`
          }
        </div>
        <nav
          class="tabs mt sub"
          aria-label="${t(locale, 'web.staff.views', { league: league.name })}"
        >
          <ul>
            ${tab(
              staffPath(league.competitionId, 'queue'),
              html`${t(locale, 'web.staff.view.queue')}${count(waitingCount(league))}`,
              view === 'queue',
            )}
            ${tab(
              staffPath(league.competitionId, 'teams'),
              html`${t(locale, 'web.staff.view.teams')}${count(remindCount(league))}`,
              view === 'teams',
            )}
            ${
              league.canManageAccreditations
                ? tab(
                    staffPath(league.competitionId, 'casters'),
                    html`${t(locale, 'web.staff.view.casters')}${count(league.accreditations.length)}`,
                    view === 'casters',
                  )
                : ''
            }
          </ul>
        </nav>
        <div class="mt-body">
          ${flash}
          ${
            view === 'teams'
              ? todoSection(locale, league.todos)
              : view === 'casters' && league.canManageAccreditations
                ? accreditationSection(
                    locale,
                    league.competitionId,
                    league.accreditations,
                    data,
                    league.timeZone,
                  )
                : queueView(locale, league, data)
          }
        </div>`
    : flash;
  const page = html`<h1>${t(locale, 'web.staff.title')}</h1>
    <p class="muted">
      <a href="/staff/sanctions">${t(locale, 'web.staff.sanctionsLink')}</a>
      · <a href="/staff/mercato">${t(locale, 'web.staff.mercatoLink')}</a>
    </p>
    ${leagueTabs} ${body}`;
  return pageOf(t(locale, 'web.staff.title'), page);
}
