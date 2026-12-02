import { html } from 'hono/html';
import { t, type Locale, type MessageKey } from '../../i18n/index.ts';
import type { LeagueSyncReply } from '../../services/reconciler.ts';
import type { RoleInviteCounts } from '../../services/role-invites.ts';
import type { TeamRoleChoices, TeamRoleError } from '../../services/team-roles.ts';
import { syncReplyLines } from '../../discord/sync-text.ts';
import { csrfField, pageOf, type Html, type Page } from '../layout.ts';

// The league server's sync in the admin panel (phase 4; design doc section 6): what a sync
// would change now, and a button to make it; then each team's role, to link an existing one
// instead of Ligo's (M-46).

export const TEAM_ROLE_ERRORS = [
  'not_linked',
  'not_a_roster',
  'not_in_server',
  'discord_unavailable',
  'unknown_role',
  'reserved_role',
  'role_taken',
  'not_a_link',
] as const satisfies readonly TeamRoleError[];

const ROLE_ERROR_KEYS = {
  not_linked: 'web.admin.sync.roles.error.not_linked',
  not_a_roster: 'web.admin.sync.roles.error.not_a_roster',
  not_in_server: 'web.admin.sync.roles.error.not_in_server',
  discord_unavailable: 'web.admin.sync.roles.error.discord_unavailable',
  unknown_role: 'web.admin.sync.roles.error.unknown_role',
  reserved_role: 'web.admin.sync.roles.error.reserved_role',
  role_taken: 'web.admin.sync.roles.error.role_taken',
  not_a_link: 'web.admin.sync.roles.error.not_a_link',
} as const satisfies Record<TeamRoleError, MessageKey>;

export interface SyncPageData {
  org: { name: string; slug: string };
  competition: { name: string; slug: string };
  /** The dry run made for this page. */
  preview: LeagueSyncReply;
  /** What the last sync from this page did. */
  done: { applied: number; failed: number } | null;
  /** Why the last sync from this page did nothing. */
  syncError: SyncRefusal | null;
  teamRoles:
    TeamRoleChoices | { ok: false; error: 'not_linked' | 'not_in_server' | 'discord_unavailable' };
  /** What the last save of the team roles did: rosters changed, and those refused. */
  rolesSaved: { changed: number; errors: { teamId: number; error: TeamRoleError }[] } | null;
  roleError: TeamRoleError | null;
  /** How many were invited by the last click on an invite button (M-52, temporary). */
  invited: number | null;
  /** How the invitations of each linked role's holders stand, by roster (M-52, temporary). */
  invites: Map<number, RoleInviteCounts>;
  csrf: string;
}

/** Why a sync from the page was refused, shown after it. */
export const SYNC_REFUSALS = [
  'not_linked',
  'not_in_server',
  'discord_unavailable',
  'not_managed',
] as const;
export type SyncRefusal = (typeof SYNC_REFUSALS)[number];

const SYNC_REFUSAL_KEYS = {
  not_linked: 'web.admin.sync.roles.error.not_linked',
  not_in_server: 'web.admin.sync.roles.error.not_in_server',
  discord_unavailable: 'web.admin.sync.roles.error.discord_unavailable',
  not_managed: 'web.admin.sync.notManaged',
} as const satisfies Record<SyncRefusal, MessageKey>;

/** Every roster's role in one form, saved with one button (maintainer, 2 December 2026). */
function teamRolesSection(locale: Locale, base: string, data: SyncPageData): Html {
  const choices = data.teamRoles;
  const nameOf = (teamId: number) =>
    (choices.ok ? choices.rosters.find((roster) => roster.teamId === teamId)?.name : null) ??
    String(teamId);
  const flash = data.rolesSaved
    ? html`<div class="card flash ${data.rolesSaved.errors.length > 0 ? 'error' : ''}">
        <p>
          ${t(locale, 'web.admin.sync.roles.saved', { count: String(data.rolesSaved.changed) })}
        </p>
        ${data.rolesSaved.errors.map(
          (entry) =>
            html`<p>${nameOf(entry.teamId)} : ${t(locale, ROLE_ERROR_KEYS[entry.error])}</p>`,
        )}
      </div>`
    : data.roleError
      ? html`<p class="card flash error">${t(locale, ROLE_ERROR_KEYS[data.roleError])}</p>`
      : data.invited !== null
        ? html`<p class="card flash">
            ${t(locale, 'web.admin.sync.roles.invited', { count: String(data.invited) })}
          </p>`
        : '';
  if (!choices.ok || choices.rosters.length === 0) {
    return html`<section class="card stack" id="roles">
      <h2>${t(locale, 'web.admin.sync.roles.title')}</h2>
      ${flash}
      <p class="muted">
        ${
          !choices.ok
            ? t(locale, ROLE_ERROR_KEYS[choices.error])
            : t(locale, 'web.admin.sync.roles.none')
        }
      </p>
    </section>`;
  }
  // A roster may take any role no other one holds, or one another roster holds (to swap).
  const linkedRoles = choices.rosters.flatMap((roster) =>
    roster.role?.linked ? [{ id: roster.role.id, name: roster.role.name }] : [],
  );
  const options = [...choices.linkable, ...linkedRoles].sort((x, y) =>
    x.name.localeCompare(y.name),
  );
  // The invite buttons post the same form elsewhere: the role choices are then not saved.
  const invite = `${base}/discord/team-roles/invite`;
  return html`<form class="card stack" id="roles" method="post" action="${base}/discord/team-roles">
    ${csrfField(data.csrf)}
    <h2>${t(locale, 'web.admin.sync.roles.title')}</h2>
    <p class="muted">${t(locale, 'web.admin.sync.roles.intro')}</p>
    <p class="card flash">${t(locale, 'web.admin.sync.roles.inviteWarning')}</p>
    ${flash}
    <div class="tw">
      <table>
        <thead>
          <tr>
            <th>${t(locale, 'web.admin.sync.roles.team')}</th>
            <th>${t(locale, 'web.admin.sync.roles.now')}</th>
            <th>${t(locale, 'web.admin.sync.roles.choice')}</th>
            <th>${t(locale, 'web.admin.sync.roles.invites')}</th>
          </tr>
        </thead>
        <tbody>
          ${choices.rosters.map((roster) => {
            const current = roster.role
              ? t(
                  locale,
                  roster.role.linked ? 'web.admin.sync.roles.linked' : 'web.admin.sync.roles.made',
                  { role: roster.role.name },
                )
              : t(locale, 'web.admin.sync.roles.missing');
            const chosen = roster.role?.linked ? roster.role.id : '';
            const invites = data.invites.get(roster.teamId);
            return html`<tr>
              <td>${roster.name} (${roster.tag})</td>
              <td class="wrapcell">${current}</td>
              <td>
                <select
                  name="role-${String(roster.teamId)}"
                  aria-label="${t(locale, 'web.admin.sync.roles.choice')} · ${roster.name}"
                >
                  <option value="" ${chosen === '' ? 'selected' : ''}>
                    ${t(locale, 'web.admin.sync.roles.ligo')}
                  </option>
                  ${options.map(
                    (role) =>
                      html`<option value="${role.id}" ${role.id === chosen ? 'selected' : ''}>
                        ${role.name}
                      </option>`,
                  )}
                </select>
              </td>
              <td class="wrapcell">
                ${
                  invites
                    ? t(locale, 'web.admin.sync.roles.inviteCounts', {
                        pending: String(invites.pending),
                        accepted: String(invites.accepted),
                        refused: String(invites.refused),
                      })
                    : ''
                }
                ${
                  roster.role?.linked
                    ? html`<br /><button
                          type="submit"
                          formaction="${invite}"
                          name="team"
                          value="${String(roster.teamId)}"
                        >
                          ${t(locale, 'web.admin.sync.roles.invite')}
                        </button>`
                    : ''
                }
                ${
                  invites && invites.undelivered > 0
                    ? html`<br /><strong
                          >${t(locale, 'web.admin.sync.roles.inviteUndelivered', {
                            count: String(invites.undelivered),
                          })}</strong
                        >`
                    : ''
                }
              </td>
            </tr>`;
          })}
        </tbody>
      </table>
    </div>
    <p><button type="submit" class="big">${t(locale, 'web.admin.sync.roles.save')}</button></p>
    ${
      linkedRoles.length > 0
        ? html`<p class="muted">${t(locale, 'web.admin.sync.roles.inviteHelp')}</p>
            <p>
              <button type="submit" formaction="${invite}" name="team" value="all">
                ${t(locale, 'web.admin.sync.roles.inviteAll')}
              </button>
            </p>`
        : ''
    }
  </form>`;
}

export function syncPageView(locale: Locale, data: SyncPageData): Page {
  const { org, competition } = data;
  const base = `/admin/${org.slug}/${competition.slug}`;
  const title = t(locale, 'web.admin.sync.title');
  const canSync = data.preview.ok && data.preview.managed && data.preview.operations.length > 0;
  return pageOf(
    title,
    html`<p><a href="${base}">${competition.name}</a></p>
      <h1>${title}</h1>
      <p class="muted">${t(locale, 'web.admin.sync.intro')}</p>
      ${
        data.syncError
          ? html`<p class="card flash error">${t(locale, SYNC_REFUSAL_KEYS[data.syncError])}</p>`
          : ''
      }
      ${
        data.done
          ? html`<p class="card flash">
              ${t(locale, 'web.admin.sync.done', {
                applied: String(data.done.applied),
                failed: String(data.done.failed),
              })}
            </p>`
          : ''
      }
      <section class="card stack">
        ${syncReplyLines(locale, data.preview, true).map((line) => html`<p>${line}</p>`)}
        ${
          canSync
            ? html`<form method="post" action="${base}/discord/sync">
                ${csrfField(data.csrf)}
                <button type="submit">${t(locale, 'web.admin.sync.button')}</button>
              </form>`
            : ''
        }
      </section>
      ${teamRolesSection(locale, base, data)}`,
  );
}
