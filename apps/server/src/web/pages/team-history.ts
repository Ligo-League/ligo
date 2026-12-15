import { html } from 'hono/html';
import { t, type Locale } from '../../i18n/index.ts';
import { playerPath } from '../../services/paths.ts';
import type { TeamHistoryPage, TeamPage } from '../../services/site.ts';
import type { HistoryChange, HistoryLine, HistoryPerson } from '../../services/team-history.ts';
import { csrfField, longDate, panel, type Html, type Page } from '../layout.ts';

const link = (person: HistoryPerson): Html =>
  html`<a href="${playerPath(person.slug)}">${person.name}</a>`;

/** "P7 rejoint l’effectif (titulaire)": one change in words, each player linked to their page. */
function changeText(locale: Locale, change: HistoryChange): Html {
  const from = (team: string | null) =>
    team === null ? '' : ` ${t(locale, 'web.history.from', { team })}`;
  switch (change.kind) {
    case 'lineup':
      return html`${t(locale, 'web.history.lineup', { season: change.season })}
      ${change.players.map((one, index) => {
        const role = one.captain
          ? t(locale, 'web.registration.captain')
          : one.role === 'sub'
            ? t(locale, 'web.registration.sub')
            : null;
        return html`${index > 0 ? ', ' : ''}${link(one)}${role === null ? '' : ` (${role})`}`;
      })}`;
    case 'join': {
      const role = t(locale, `mercato.role.${change.role}`);
      return html`${link(change.person)}
      ${t(locale, 'web.history.join', { role })}${from(change.from)}`;
    }
    case 'swap':
      return html`${link(change.person)} ${t(locale, 'web.history.swap')}
      ${link(change.out)}${from(change.from)}`;
    case 'role':
      return html`${link(change.person)} ${t(locale, `web.history.role.${change.role}`)}`;
    case 'leave':
    case 'captain':
      return html`${link(change.person)} ${t(locale, `web.history.${change.kind}`)}`;
    case 'name':
    case 'tag':
    case 'club_name':
      return html`${t(locale, `web.history.${change.kind}`, { before: change.before, after: change.after })}`;
    case 'logo':
    case 'colors':
    case 'description':
    case 'stream':
      return html`${t(locale, `web.history.${change.kind}`)}`;
    case 'place':
    case 'excluded':
    case 'reinstated':
      return html`${t(locale, `web.history.${change.kind}`, { ...change.place })}`;
    case 'place_given':
    case 'place_taken':
      return html`${t(locale, `web.history.${change.kind}`, { ...change.place, team: change.team })}`;
    // The staff's names are not links, as in the team's list of officials.
    case 'staff_leave':
      return html`${change.person.name} ${t(locale, `web.history.staffLeft.${change.role}`)}`;
    default:
      return html`${change.person.name} ${t(locale, `web.history.staff.${change.role}`)}`;
  }
}

/** For league staff: what their buttons to hide a line, or show it again, send. */
interface StaffTools {
  slug: string;
  csrf: string;
}

const hideButton = (locale: Locale, line: HistoryLine, staff: StaffTools): Html =>
  html`<form method="post" action="/teams/${staff.slug}/history/${line.hidden ? 'show' : 'hide'}">
    ${csrfField(staff.csrf)}
    <input type="hidden" name="line" value="${line.key}" />
    <button class="btn btn-s" type="submit">
      ${t(locale, line.hidden ? 'web.history.show' : 'web.history.hide')}
    </button>
  </form>`;

const lineList = (
  locale: Locale,
  lines: readonly HistoryLine[],
  staff: StaffTools | null = null,
): Html =>
  html`<ul class="merc">
    ${lines.map(
      (line) =>
        html`<li>
          <span ${line.hidden ? html`class="muted"` : ''}
            >${changeText(locale, line.change)}${
              line.hidden ? ` · ${t(locale, 'web.history.hidden')}` : ''
            }</span
          >
          <div class="mvm">
            <time datetime="${line.day}">${longDate(locale, line.day)}</time>
            ${staff ? hideButton(locale, line, staff) : ''}
          </div>
        </li>`,
    )}
  </ul>`;

/** On the team's page: its latest changes, with the way to all of them. */
export function historyPanel(
  locale: Locale,
  page: Pick<Extract<TeamPage, { ok: true }>, 'team' | 'history'>,
): Html {
  if (page.history.length === 0) return html``;
  return panel(
    t(locale, 'web.history.title'),
    lineList(locale, page.history),
    html`<a href="/teams/${page.team.slug}/history">${t(locale, 'web.history.all')}</a>`,
  );
}

/** `/teams/:slug/history`: every change of the team. `staffCsrf`: the viewer is league staff. */
export function teamHistoryView(
  locale: Locale,
  page: Extract<TeamHistoryPage, { ok: true }>,
  staffCsrf: string | null,
): Page {
  const { team } = page;
  const title = `${t(locale, 'web.history.title')} · ${team.name}`;
  return {
    title,
    body: html`<div class="head"><h1>${title}</h1></div>
      <p class="muted">${t(locale, 'web.history.intro', { team: team.name })}</p>
      ${staffCsrf === null ? '' : html`<p class="muted">${t(locale, 'web.history.staff')}</p>`}
      ${
        page.lines.length > 0
          ? panel(
              t(locale, 'web.history.title'),
              lineList(
                locale,
                page.lines,
                staffCsrf === null ? null : { slug: team.slug, csrf: staffCsrf },
              ),
            )
          : html`<p class="card muted">${t(locale, 'web.history.none')}</p>`
      }`,
    crumbs: [
      [page.club.name, `/clubs/${page.club.slug}`],
      [team.name, `/teams/${team.slug}`],
      [t(locale, 'web.history.title'), null],
    ],
  };
}
