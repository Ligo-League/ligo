import { html } from 'hono/html';
import {
  codeLabel,
  replayAlertLine,
  SEGMENT_ISSUE_KEYS,
  STITCH_CHECK_KEYS,
} from '../../discord/replay-alert-text.ts';
import type { LeagueMatch } from '@ligo/db';
import { t, type Locale } from '../../i18n/index.ts';
import type { ReplayReview, ReviewGame, ReviewLobby } from '../../services/replay-review.ts';
import { csrfField, pageOf, type Html, type Page } from '../layout.ts';

// `/matches/:id/staff/replays` (5-11): the staff's view of a match's replays. Each game's plan
// with its checks and rounds, the lobbies and their files, and what the replays told staff.

export const REVIEW_DONE = [
  'reparsed',
  'applied',
  'reset',
  'ignored',
  'restored',
  'called_by',
] as const;
export type ReviewDone = (typeof REVIEW_DONE)[number];
export const REVIEW_ERRORS = ['not_found', 'no_plan', 'wrong_status'] as const;
export type ReviewFlash = { done: ReviewDone } | { error: (typeof REVIEW_ERRORS)[number] } | null;

type Side = 'a' | 'b';

function checkMark(ok: boolean | null): string {
  return ok === null ? '—' : ok ? '✓' : '✗';
}

function gameCard(
  locale: Locale,
  found: LeagueMatch,
  row: ReviewGame,
  action: string,
  csrf: string,
): Html {
  const team = (side: Side | null) => (side === null ? '—' : found[side].name);
  const button = (kind: 'apply' | 'reset', label: string) =>
    html`<form method="post" action="${action}">
      ${csrfField(csrf)}
      <input type="hidden" name="action" value="${kind}" />
      <input type="hidden" name="game" value="${String(row.id)}" />
      <button type="submit">${label}</button>
    </form>`;
  return html`<div class="card">
    <h2>${t(locale, 'web.replayReview.game', { n: row.n, map: row.map ?? '?' })}</h2>
    <p>
      ${t(locale, 'web.replayReview.scores', {
        reportedA: row.score.a,
        reportedB: row.score.b,
        planA: row.planScore.a,
        planB: row.planScore.b,
      })}
    </p>
    <p>
      <strong>${t(locale, `web.replayReview.status.${row.stitchStatus}`)}</strong> ·
      ${t(locale, `web.replayReview.stats.${row.statsSource}`)}
    </p>
    <ul>
      ${row.checks.map(
        (check) =>
          html`<li>${checkMark(check.ok)} ${codeLabel(locale, STITCH_CHECK_KEYS, check.code)}</li>`,
      )}
    </ul>
    ${
      row.stitchStatus === 'staff'
        ? button('reset', t(locale, 'web.replayReview.reset'))
        : row.rounds.length > 0
          ? html`<p class="muted">${t(locale, 'web.replayReview.applyHint')}</p>
              ${button('apply', t(locale, 'web.replayReview.apply'))}`
          : ''
    }
    ${
      row.rounds.length === 0
        ? html`<p class="muted">${t(locale, 'web.replayReview.noRounds')}</p>`
        : html`<table>
            <thead>
              <tr>
                <th>#</th>
                <th>${t(locale, 'web.replayReview.lobby')}</th>
                <th>${t(locale, 'web.replayReview.localRound')}</th>
                <th>${t(locale, 'web.replayReview.winner')}</th>
                <th>${t(locale, 'web.replayReview.void')}</th>
              </tr>
            </thead>
            <tbody>
              ${row.rounds.map(
                (round) =>
                  html`<tr>
                    <td>${round.n === null ? '—' : String(round.n)}</td>
                    <td>${round.lobbyId ?? '—'}</td>
                    <td>${round.localN === null ? '—' : String(round.localN + 1)}</td>
                    <td>${team(round.winner)}</td>
                    <td>
                      ${
                        round.reason === 'interrupted' || round.reason === 'after_end'
                          ? t(locale, `web.replayReview.reason.${round.reason}`)
                          : (round.reason ?? '')
                      }
                    </td>
                  </tr>`,
              )}
            </tbody>
          </table>`
    }
  </div>`;
}

function lobbyRow(
  locale: Locale,
  found: LeagueMatch,
  lobby: ReviewLobby,
  action: string,
  csrf: string,
): Html {
  const ignored = lobby.status === 'ignored';
  const status =
    lobby.status === 'ok'
      ? t(locale, 'web.replayReview.lobbyIn', { n: lobby.gameN ?? '?' })
      : ignored
        ? t(locale, 'web.replayReview.lobbyIgnored')
        : codeLabel(locale, SEGMENT_ISSUE_KEYS, lobby.issue ?? '') ||
          t(locale, 'web.replayReview.lobbyWaiting');
  return html`<tr>
    <td>${lobby.lobbyId}</td>
    <td>${status}</td>
    <td>
      ${t(locale, 'web.replayReview.files', {
        files: lobby.files,
        a: lobby.recorded.a,
        b: lobby.recorded.b,
      })}
      ${
        lobby.mismatches > 0
          ? html`<br /><span class="flash error"
                >${t(locale, 'web.replayReview.mismatches', { count: lobby.mismatches })}</span
              >`
          : ''
      }
    </td>
    <td>
      <form method="post" action="${action}">
        ${csrfField(csrf)}
        <input type="hidden" name="action" value="called_by" />
        <input type="hidden" name="segment" value="${String(lobby.id)}" />
        <select name="side">
          <option value="" ${lobby.rehostCalledBy === null ? 'selected' : ''}>—</option>
          ${(['a', 'b'] as const).map(
            (side) =>
              html`<option value="${side}" ${lobby.rehostCalledBy === side ? 'selected' : ''}>
                ${found[side].name}
              </option>`,
          )}
        </select>
        <button type="submit">${t(locale, 'web.replayReview.calledBySave')}</button>
      </form>
    </td>
    <td>
      <form method="post" action="${action}">
        ${csrfField(csrf)}
        <input type="hidden" name="action" value="${ignored ? 'restore' : 'ignore'}" />
        <input type="hidden" name="segment" value="${String(lobby.id)}" />
        <button type="submit" class="${ignored ? '' : 'danger'}">
          ${t(locale, ignored ? 'web.replayReview.restore' : 'web.replayReview.ignore')}
        </button>
      </form>
    </td>
  </tr>`;
}

export function replayReviewPage(
  locale: Locale,
  found: LeagueMatch,
  review: ReplayReview,
  csrf: string,
  flash: ReviewFlash,
): Page {
  const title = t(locale, 'web.replayReview.title', { a: found.a.name, b: found.b.name });
  const action = `/matches/${String(found.id)}/staff/replays`;
  return pageOf(
    title,
    html`<h1>${title}</h1>
      <p><a href="/matches/${String(found.id)}#staff">${t(locale, 'web.replayReview.back')}</a></p>
      <p class="muted">${t(locale, 'web.replayReview.intro')}</p>
      ${
        flash === null
          ? ''
          : 'done' in flash
            ? html`<p class="card flash">${t(locale, `web.replayReview.done.${flash.done}`)}</p>`
            : html`<p class="card flash error">
                ${t(locale, `web.replayReview.error.${flash.error}`)}
              </p>`
      }
      ${
        review.gaps && review.gaps.length > 0
          ? html`<div class="card flash error">
              <p>${t(locale, 'web.replayReview.gaps')}</p>
              <ul>
                ${review.gaps.map(
                  (gap) =>
                    html`<li>
                      ${t(locale, 'web.replayReview.gap', {
                        team: found[gap.side].name,
                        n: gap.game,
                      })}
                    </li>`,
                )}
              </ul>
            </div>`
          : ''
      }
      ${review.games.map((row) => gameCard(locale, found, row, action, csrf))}
      <div class="card">
        <h2>${t(locale, 'web.replayReview.lobbies')}</h2>
        ${
          review.lobbies.length === 0
            ? html`<p class="muted">${t(locale, 'web.replayReview.noLobbies')}</p>`
            : html`<p class="muted">${t(locale, 'web.replayReview.calledByHint')}</p>
                <table>
                  <thead>
                    <tr>
                      <th>${t(locale, 'web.replayReview.lobby')}</th>
                      <th>${t(locale, 'web.replayReview.lobbyStatus')}</th>
                      <th>${t(locale, 'web.replayReview.lobbyFiles')}</th>
                      <th>${t(locale, 'web.replayReview.calledBy')}</th>
                      <th></th>
                    </tr>
                  </thead>
                  <tbody>
                    ${review.lobbies.map((lobby) => lobbyRow(locale, found, lobby, action, csrf))}
                  </tbody>
                </table>`
        }
      </div>
      ${
        review.lobbies.length === 0
          ? ''
          : html`<form class="card" method="post" action="${action}">
              ${csrfField(csrf)}
              <input type="hidden" name="action" value="reparse" />
              <p class="muted">${t(locale, 'web.replayReview.reparseHint')}</p>
              <button type="submit">${t(locale, 'web.replayReview.reparse')}</button>
            </form>`
      }
      <div class="card">
        <h2>${t(locale, 'web.replayReview.alerts')}</h2>
        ${
          review.alerts.length === 0
            ? html`<p class="muted">${t(locale, 'web.replayReview.noAlerts')}</p>`
            : html`<ul>
                ${review.alerts.map((alert) => html`<li>${replayAlertLine(locale, found, alert)}</li>`)}
              </ul>`
        }
      </div>`,
  );
}
