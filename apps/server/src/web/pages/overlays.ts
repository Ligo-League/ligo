import type { BroadcastSettings, OverlayCamera } from '@ligo/db';
import { html } from 'hono/html';
import { t, type Locale } from '../../i18n/index.ts';
import type { MvpPlayerRow } from '../../services/match-mvp.ts';
import type { Html } from '../layout.ts';
import { mvpPercent, mvpRatio, mvpReason, mvpScoreText } from './mvp.ts';

export const OVERLAY_SCENES = [
  'starting',
  'pause',
  'ending',
  'cinematics',
  'matchup',
  'veto',
  'maps',
  'mvp-map',
  'mvp-match',
  'ingame',
  'casters',
  'interview',
] as const;
export type OverlayScene = (typeof OVERLAY_SCENES)[number];

export interface OverlayTeam {
  name: string;
  tag: string;
  logoUrl: string | null;
}

export interface OverlayMap {
  action: 'ban' | 'pick' | 'decider';
  team: 'a' | 'b' | null;
  map: string | null;
  name: string | null;
  pictureUrl: string | null;
  game: number | null;
  state: 'banned' | 'played' | 'current' | 'upcoming' | 'tbd';
  winner: 'a' | 'b' | null;
  score: { a: number; b: number } | null;
}

export interface OverlayMatch {
  stage: string;
  bestOf: number;
  needed: number;
  teams: { a: OverlayTeam; b: OverlayTeam };
  maps: OverlayMap[];
  veto: OverlayMap[];
  wins: { a: number; b: number };
  winner: 'a' | 'b' | null;
  current: number;
}

/** An operator on an MVP scene: their large picture, else their icon, else their name alone. */
export interface OverlayOperator {
  name: string;
  picture: { url: string; large: boolean } | null;
}

export interface OverlayMvp {
  row: MvpPlayerRow;
  /** Null for a player the casters chose who is neither. */
  title: 'mvp' | 'svp' | null;
  /** The map, or null for the whole match. */
  game: { n: number; name: string | null } | null;
  /** The maps the match's figures cover, out of those played. */
  counted: number;
  played: number;
  attack: OverlayOperator | null;
  defense: OverlayOperator | null;
}

/** The scenes only a game with replays has. */
export const MVP_SCENES: readonly OverlayScene[] = ['mvp-map', 'mvp-match'];

export interface OverlayPageData {
  competition: { name: string; logoUrl: string | null };
  match: OverlayMatch | null;
  /** Who an MVP scene shows; null on the others, or before any figures. */
  mvp?: OverlayMvp | null;
  settings: BroadcastSettings;
  /** When the countdown ends, in Unix milliseconds, while it runs. */
  countdown: number | null;
  /** The server's clock, which the scene counts on: the caster's may be wrong. */
  now: number;
  /** The addresses of the maps' cinematics, in the order the Cinématiques scene plays them. */
  clips: readonly string[];
  /** A caster's rehearsal: every scene says so, so it is never taken for the real stream. */
  rehearsal?: boolean;
}

function logo(url: string | null, label: string, size: number, tag = ''): Html {
  return url
    ? html`<img
        class="team-logo"
        src="${url}"
        alt="${label}"
        width="${String(size)}"
        height="${String(size)}"
      />`
    : html`<span class="team-badge" style="width:${String(size)}px;height:${String(size)}px"
        >${tag || label.slice(0, 3)}</span
      >`;
}

function teamMark(team: OverlayTeam, size: number): Html {
  return logo(team.logoUrl, team.name, size, team.tag);
}

function sceneHead(locale: Locale, data: OverlayPageData): Html | string {
  const { match } = data;
  if (!match) return '';
  return html`<header class="scene-head">
    ${logo(data.competition.logoUrl, data.competition.name, 92, data.competition.name.slice(0, 3))}
    <div>
      <div class="scene-comp caps">${data.competition.name}</div>
      <div class="scene-stage">
        ${match.stage} · ${t(locale, 'overlay.bestOf', { bestOf: match.bestOf })}
      </div>
    </div>
  </header>`;
}

function versus(locale: Locale, match: OverlayMatch, size: number): Html {
  const result = match.wins.a + match.wins.b > 0;
  return html`<div class="versus">
    ${teamMark(match.teams.a, size)}<span class="team-tag">${match.teams.a.tag}</span>
    ${
      result
        ? html`<span class="series-score">${String(match.wins.a)} – ${String(match.wins.b)}</span>`
        : html`<span class="versus-label">${t(locale, 'overlay.versus')}</span>`
    }
    <span class="team-tag">${match.teams.b.tag}</span>${teamMark(match.teams.b, size)}
  </div>`;
}

function mapLabel(locale: Locale, map: OverlayMap): string {
  if (map.action === 'ban') return t(locale, 'overlay.action.ban');
  if (map.action === 'decider') return t(locale, 'overlay.action.decider');
  return t(locale, 'overlay.action.map', { n: map.game ?? 1 });
}

/** The winner's logo on a played map: the in-game bar's maps are 44 px high. */
const WINNER_MARK = { large: 84, small: 30, tiny: 20 } as const;

function mapBand(
  locale: Locale,
  maps: readonly OverlayMap[],
  teams: OverlayMatch['teams'],
  size: 'large' | 'small' | 'tiny',
): Html | string {
  if (maps.length === 0) return '';
  return html`<div class="map-band map-band-${size}" style="--map-count:${String(maps.length)}">
    ${maps.map((map) => {
      const by = map.team ? t(locale, 'overlay.action.by', { tag: teams[map.team].tag }) : '';
      const stateLabel = map.state === 'current' ? t(locale, 'overlay.state.current') : '';
      const imageStyle = map.pictureUrl ? `background-image:url('${map.pictureUrl}')` : '';
      return html`<div
        class="map-slice ${map.state}"
        data-action="${map.action}"
        data-state="${map.state}"
        data-map="${map.map ?? ''}"
        style="${imageStyle}"
      >
        ${
          map.state === 'played' && map.winner
            ? html`<div class="map-winner">
                ${teamMark(teams[map.winner], WINNER_MARK[size])}${
                  map.score
                    ? html`<span>${String(map.score.a)} – ${String(map.score.b)}</span>`
                    : ''
                }
              </div>`
            : ''
        }
        <div class="map-label caps">
          <span>${mapLabel(locale, map)}</span>${by ? html`<span>${by}</span>` : ''}
        </div>
        <div class="map-bottom">
          ${stateLabel ? html`<span class="live-state"><i></i>${stateLabel}</span>` : ''}
          ${
            map.name
              ? html`<span class="map-name">${map.name}</span>`
              : html`<span class="map-name tbd">${t(locale, 'overlay.map.tbd')}</span>`
          }
        </div>
      </div>`;
    })}
  </div>`;
}

/** Its figures are the script's, every second: a refresh would only show one in three. */
function countdown(data: OverlayPageData): Html | string {
  return data.countdown === null
    ? ''
    : html`<div class="countdown" role="timer" data-until="${String(data.countdown)}"></div>`;
}

function starting(locale: Locale, data: OverlayPageData): Html {
  return html`${sceneHead(locale, data)}
    <div class="centre">
      ${logo(data.competition.logoUrl, data.competition.name, 260, data.competition.name.slice(0, 3))}
      <h1>${t(locale, 'overlay.starting')}</h1>
      <div class="scene-sub caps">
        ${data.competition.name}${data.match ? ` · ${data.match.stage}` : ''}
      </div>
      ${countdown(data)} ${data.match ? versus(locale, data.match, 64) : ''}
    </div>
    <div class="colour-strip"><i></i><i></i><i></i></div>`;
}

function pause(locale: Locale, data: OverlayPageData): Html {
  return html`${sceneHead(locale, data)}
    <div class="centre">
      ${data.match ? '' : logo(data.competition.logoUrl, data.competition.name, 160, data.competition.name.slice(0, 3))}
      <h1>${t(locale, 'overlay.pause')}</h1>
      <div class="scene-sub caps">
        ${data.match ? t(locale, 'overlay.pauseSub') : data.competition.name}
      </div>
      ${countdown(data)} ${data.match ? versus(locale, data.match, 72) : ''}
      ${data.match ? mapBand(locale, data.match.maps, data.match.teams, 'small') : ''}
    </div>
    <div class="colour-strip"><i></i><i></i><i></i></div>`;
}

/** The maps' videos alone, which the script plays; without any, the usual background shows. */
function cinematics(data: OverlayPageData): Html {
  return html`<div class="cinematics-mark">
      ${logo(data.competition.logoUrl, data.competition.name, 120, data.competition.name.slice(0, 3))}
      ${countdown(data)}
    </div>
    <div hidden data-clips="${JSON.stringify(data.clips)}"></div>`;
}

function ending(locale: Locale, data: OverlayPageData): Html {
  const winner = data.match?.winner;
  const champion = winner ? data.match?.teams[winner] : null;
  return html`${sceneHead(locale, data)}
    <div class="centre">
      ${data.match ? '' : logo(data.competition.logoUrl, data.competition.name, 160, data.competition.name.slice(0, 3))}
      <h1>${t(locale, 'overlay.ending')}</h1>
      ${
        champion
          ? html`<div class="scene-sub caps">
                ${t(locale, 'overlay.winner')} · ${data.competition.name}
              </div>
              <div class="champion">${teamMark(champion, 160)}<span>${champion.name}</span></div>`
          : data.match
            ? html`<div class="scene-sub caps">${data.competition.name} · ${data.match.stage}</div>
                ${versus(locale, data.match, 72)}`
            : html`<div class="scene-sub caps">${data.competition.name}</div>`
      }
      ${
        data.match?.winner
          ? mapBand(
              locale,
              data.match.maps.filter((map) => map.state === 'played'),
              data.match.teams,
              'small',
            )
          : ''
      }
    </div>
    <div class="colour-strip"><i></i><i></i><i></i></div>`;
}

function matchup(locale: Locale, data: OverlayPageData): Html | string {
  const match = data.match;
  if (!match) return '';
  const side = (team: OverlayTeam) =>
    html`<div class="match-side">
      ${teamMark(team, 300)}
      <div class="match-name">${team.name}</div>
      <div class="match-tag caps">${team.tag}</div>
      <div class="match-line"></div>
    </div>`;
  return html`${sceneHead(locale, data)}
    <div class="matchup">
      ${side(match.teams.a)}
      <div class="match-mid">
        ${
          match.wins.a + match.wins.b > 0
            ? html`<div class="series-score">
                ${String(match.wins.a)} – ${String(match.wins.b)}
              </div>`
            : html`<div class="versus-label">${t(locale, 'overlay.versus')}</div>`
        }
        <div class="best-of caps">${t(locale, 'overlay.bestOf', { bestOf: match.bestOf })}</div>
      </div>
      ${side(match.teams.b)}
    </div>
    <div class="colour-strip"><i></i><i></i><i></i></div>`;
}

function veto(locale: Locale, data: OverlayPageData): Html | string {
  if (!data.match) return '';
  return html`${sceneHead(locale, data)}
    <div class="board-score">${versus(locale, data.match, 84)}</div>
    <div class="band-wrap veto-band">
      ${mapBand(locale, data.match.veto, data.match.teams, 'large')}
    </div>
    <div class="colour-strip"><i></i><i></i><i></i></div>`;
}

function maps(locale: Locale, data: OverlayPageData): Html | string {
  if (!data.match) return '';
  return html`${sceneHead(locale, data)}
    <div class="board-score">${versus(locale, data.match, 84)}</div>
    <div class="band-wrap series-band">
      ${mapBand(locale, data.match.maps, data.match.teams, 'large')}
    </div>
    <div class="colour-strip"><i></i><i></i><i></i></div>`;
}

function ingame(locale: Locale, data: OverlayPageData): Html | string {
  const match = data.match;
  if (!match) return '';
  const dots = (side: 'a' | 'b') =>
    Array.from({ length: match.needed }, (_, index) => {
      const filled = index < match.wins[side];
      return html`<i
        class="series-dot${filled ? ' won' : ''}"
        data-series-dot
        data-side="${side}"
      ></i>`;
    });
  const mapsShown = data.settings.show_maps ? mapBand(locale, match.maps, match.teams, 'tiny') : '';
  return html`<div class="topbar">
    <div class="tb-comp caps">
      ${data.competition.name} · ${match.stage} ·
      ${t(locale, 'overlay.bestOf', { bestOf: match.bestOf })}
    </div>
    <div class="tb-mid">
      <div class="tb-team a">
        <span class="tb-tag">${match.teams.a.tag}</span>${teamMark(match.teams.a, 38)}
        <span class="dots">${dots('a').reverse()}</span>
      </div>
      ${logo(data.competition.logoUrl, data.competition.name, 52, data.competition.name.slice(0, 3))}
      <div class="tb-team b">
        <span class="dots">${dots('b')}</span>${teamMark(match.teams.b, 38)}
        <span class="tb-tag">${match.teams.b.tag}</span>
      </div>
    </div>
    ${mapsShown ? html`<div class="tb-maps">${mapsShown}</div>` : ''}
  </div>`;
}

function casters(locale: Locale, data: OverlayPageData): Html | string {
  if (!data.match) return '';
  return html`${sceneHead(locale, data)}
    <div class="scene-foot">${versus(locale, data.match, 56)}</div>
    <div class="colour-strip"><i></i><i></i><i></i></div>`;
}

function interview(locale: Locale, data: OverlayPageData): Html | string {
  return data.match
    ? html`${sceneHead(locale, data)}
        <div class="colour-strip"><i></i><i></i><i></i></div>`
    : '';
}

/**
 * The MVP of a map or of the match: the player's figures beside their most played attacker and
 * defender, cut along one diagonal. Before any figures, the league's logo alone.
 */
function mvpScene(locale: Locale, data: OverlayPageData): Html | string {
  const { match, mvp } = data;
  if (!match || !mvp)
    return html`${sceneHead(locale, data)}
      <div class="centre">
        ${logo(data.competition.logoUrl, data.competition.name, 260, data.competition.name.slice(0, 3))}
      </div>
      <div class="colour-strip"><i></i><i></i><i></i></div>`;
  const { row, title, game } = mvp;
  const team = match.teams[row.side];
  const of = (metric: string) => String(row.totals[metric] ?? 0);
  const [reason] = row.best;
  const heading =
    title === null
      ? reason
        ? mvpReason(locale, reason)
        : t(locale, 'overlay.mvp.player')
      : t(locale, title === 'mvp' ? 'mvp.mvp' : 'mvp.svp');
  const scope = game
    ? `${t(locale, 'overlay.action.map', { n: game.n })}${game.name ? ` · ${game.name}` : ''}`
    : t(locale, 'overlay.mvp.match');
  const figure = (label: string, value: string) =>
    html`<div class="mvp-figure">
      <span class="mvp-value">${value}</span>
      <span class="mvp-label caps">${label}</span>
    </div>`;
  const operators = [
    { role: 'attack', label: t(locale, 'overlay.mvp.attack'), operator: mvp.attack },
    { role: 'defense', label: t(locale, 'overlay.mvp.defense'), operator: mvp.defense },
  ].filter((entry) => entry.operator !== null);
  return html`${sceneHead(locale, data)}
    <div class="mvp-art${operators.length === 1 ? ' mvp-art-one' : ''}">
      ${operators.map(
        ({ role, label, operator }) =>
          html`<div class="mvp-half mvp-${role}">
            ${
              operator?.picture
                ? html`<img
                    class="${operator.picture.large ? 'mvp-large' : 'mvp-icon'}"
                    src="${operator.picture.url}"
                    alt=""
                  />`
                : html`<span class="mvp-letter" aria-hidden="true"
                    >${operator?.name.slice(0, 1)}</span
                  >`
            }
            <div class="mvp-operator">
              <span class="caps">${label}</span><strong>${operator?.name}</strong>
            </div>
          </div>`,
      )}
    </div>
    <div class="mvp-panel">
      <div class="mvp-heading">
        <span class="mvp-scope caps">${scope}</span>
        <span class="mvp-title${title === null ? ' mvp-title-long' : ''}">${heading}</span>
      </div>
      <div class="mvp-name">${row.name}</div>
      <div class="mvp-team">${teamMark(team, 64)}<span>${team.name}</span></div>
      <div class="mvp-figures">
        ${figure('K / D / A', `${of('kills')} / ${of('deaths')} / ${of('assists')}`)}
        ${figure('K/D', mvpRatio(locale, row.kd))} ${figure('KOST', mvpPercent(row.kost))}
        ${figure(t(locale, 'overlay.mvp.headshots'), mvpPercent(row.hs))}
        ${figure(t(locale, 'overlay.mvp.opening'), of('opening_kills'))}
        ${figure(t(locale, 'overlay.mvp.clutch'), of('clutch_wins'))}
      </div>
      <div class="mvp-foot">
        <span class="mvp-points"
          >${t(locale, 'mvp.score')} <strong>${mvpScoreText(locale, row.score)}</strong></span
        >
        ${
          game === null && mvp.counted < mvp.played
            ? html`<span class="mvp-partial"
                >${t(locale, 'overlay.mvp.partial', { counted: mvp.counted, played: mvp.played })}</span
              >`
            : ''
        }
      </div>
    </div>
    <div class="colour-strip"><i></i><i></i><i></i></div>`;
}

export function overlayMain(locale: Locale, scene: OverlayScene, data: OverlayPageData): Html {
  switch (scene) {
    case 'starting':
      return starting(locale, data);
    case 'pause':
      return pause(locale, data);
    case 'ending':
      return ending(locale, data);
    case 'cinematics':
      return cinematics(data);
    case 'matchup':
      return html`${matchup(locale, data)}`;
    case 'veto':
      return html`${veto(locale, data)}`;
    case 'maps':
      return html`${maps(locale, data)}`;
    case 'mvp-map':
    case 'mvp-match':
      return html`${mvpScene(locale, data)}`;
    case 'ingame':
      return html`${ingame(locale, data)}`;
    case 'casters':
      return html`${casters(locale, data)}`;
    case 'interview':
      return html`${interview(locale, data)}`;
  }
}

interface CameraWindow {
  camera: OverlayCamera;
  x: number;
  y: number;
  width: number;
  height: number;
}

const blankCamera = (): OverlayCamera => ({
  name: '',
  handle: '',
  camera_url: null,
  in_obs: false,
});

function cameras(scene: OverlayScene, settings: BroadcastSettings): CameraWindow[] {
  if (scene === 'casters') {
    const count = settings.caster_count;
    const width = count === 1 ? 1152 : count === 2 ? 840 : 576;
    const height = Math.round((width * 9) / 16);
    const gap = count === 2 ? 56 : count === 3 ? 36 : 0;
    const start = Math.round((1920 - (count * width + (count - 1) * gap)) / 2);
    return Array.from({ length: count }, (_, index) => ({
      camera: settings.casters[index] ?? blankCamera(),
      x: start + index * (width + gap),
      y: count === 1 ? 210 : count === 2 ? 250 : 290,
      width,
      height,
    }));
  }
  if (scene !== 'interview') return [];
  const count = settings.host_count;
  const guest = settings.guest ?? blankCamera();
  const guestBox =
    count > 0
      ? { x: 96, y: 200, width: 1184, height: 666 }
      : { x: 288, y: 190, width: 1344, height: 756 };
  const hosts = Array.from({ length: count }, (_, index) => ({
    camera: settings.hosts[index] ?? blankCamera(),
    x: 1440,
    y: 200 + index * 280,
    width: 384,
    height: 216,
  }));
  return [{ camera: guest, ...guestBox }, ...hosts];
}

/**
 * The address a camera's frame opens. VDO.Ninja is asked for the video alone on a transparent
 * page, so the card behind it shows until the first image arrives; any other link is kept as it is.
 */
export function cameraAddress(camera: OverlayCamera): string | null {
  if (camera.in_obs || !camera.camera_url?.startsWith('https://')) return null;
  const url = new URL(camera.camera_url);
  if (url.hostname !== 'vdo.ninja') return url.href;
  for (const option of ['cleanoutput', 'transparent'])
    if (!url.searchParams.has(option)) url.search += `${url.search ? '&' : '?'}${option}`;
  return url.href;
}

/**
 * The scene's camera frames, as data in the part that refreshes: `static/overlay.js` draws them
 * and changes only what differs, so saving a name or a link shows without reloading the scene and
 * without cutting the cameras already connected.
 */
function cameraData(locale: Locale, scene: OverlayScene, data: OverlayPageData): Html | string {
  if (scene !== 'casters' && scene !== 'interview') return '';
  const payload = {
    logo: data.competition.logoUrl,
    label: data.competition.name.slice(0, 3),
    waiting: t(locale, 'overlay.camera.waiting'),
    windows: cameras(scene, data.settings).map(({ camera, ...box }) => ({
      ...box,
      name: camera.name,
      handle: camera.handle,
      url: cameraAddress(camera),
      inObs: camera.in_obs,
    })),
  };
  return html`<div hidden data-cameras="${JSON.stringify(payload)}"></div>`;
}

export function overlayDocument(
  locale: Locale,
  scene: OverlayScene,
  token: string,
  data: OverlayPageData,
  base = `/overlay/${token}`,
  /** A beta address (`?beta=1`): the same scene, with its animations (static/overlay-beta.js). */
  beta = false,
): Html {
  const background = scene === 'ingame' ? 'false' : 'true';
  const livePath = `${base}/${scene}/live`;
  return html`<!doctype html>
    <html lang="${locale}">
      <head>
        <meta charset="utf-8" />
        <meta name="viewport" content="width=1920, height=1080, initial-scale=1" />
        <title>${data.competition.name}</title>
        <link rel="stylesheet" href="/static/overlays.css" />
        <script src="/static/htmx.min.js" defer></script>
        <script type="module" src="/static/overlay.js"></script>
        ${beta ? html` <script type="module" src="/static/overlay-beta.js"></script>` : ''}
      </head>
      <body>
        <div class="overlay-stage" data-background="${background}" data-now="${String(data.now)}">
          <div class="layer overlay-background" data-topo></div>
          <div class="layer overlay-clips" id="overlay-clips"></div>
          <div class="layer overlay-cameras" id="overlay-cameras"></div>
          <div
            class="layer overlay-main"
            id="overlay-main"
            hx-get="${livePath}"
            hx-trigger="every 3s"
            hx-swap="innerHTML"
          >
            ${overlayFragment(locale, scene, data)}
          </div>
          ${
            data.rehearsal
              ? html`<div class="layer rehearsal-mark">
                  <span>${t(locale, 'overlay.rehearsal')}</span>
                </div>`
              : ''
          }
        </div>
      </body>
    </html>`;
}

export function overlayFragment(locale: Locale, scene: OverlayScene, data: OverlayPageData): Html {
  return html`${overlayMain(locale, scene, data)} ${cameraData(locale, scene, data)}`;
}
