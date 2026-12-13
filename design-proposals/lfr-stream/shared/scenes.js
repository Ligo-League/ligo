// Every scene: its size, whether it has the height-map background, and its content from the
// state. A scene's webcams are a separate layer, redrawn only when they change, so a score
// update never reloads a live camera.
import { series, vetoSteps, esc, mapNames, PLAYERS } from './live.js';

const LFR = '/brand/lfr.png';
const MLB = '/brand/mlb-group.avif';
const CUP = '/brand/coupe-de-france.png';

const strip = '<div class="strip"><i></i><i></i><i></i></div>';
const flag = '<div class="flag"><i></i><i></i><i></i></div>';
const org = `<div class="org"><small class="caps">Organisé par</small><img src="${MLB}" alt="MLB Group"></div>`;
const head = (s) => `<div class="head"><img src="${LFR}" alt="LFR"><div>
  <div class="comp caps">${esc(s.competition)}</div>
  <div class="stg">${esc(s.stage)} · BO${s.bo}</div></div></div>`;

export function logo(t, size) {
  if (t.logo) return `<img class="tlogo" src="${esc(t.logo)}" alt="" style="width:${size}px;height:${size}px">`;
  const tag = String(t.tag || '?').slice(0, 5);
  return `<div class="tbadge" style="width:${size}px;height:${size}px;font-size:${Math.round(size / (tag.length > 3 ? 3.4 : 2.4))}px">${esc(tag)}</div>`;
}

/** Whether staff have named the teams yet (the defaults are placeholders). */
const named = (s) => s.teams.some((t, i) => t.name !== ['Équipe A', 'Équipe B'][i] || t.logo);

function versus(s, size = 72) {
  const { won, maps } = series(s);
  const started = maps.some((m) => m.winner);
  const mid = started ? `<div class="score">${won[0]} – ${won[1]}</div>` : '<div class="vs">VS</div>';
  return `<div class="versus">${logo(s.teams[0], size)}<span class="tag">${esc(s.teams[0].tag)}</span>
    ${mid}<span class="tag">${esc(s.teams[1].tag)}</span>${logo(s.teams[1], size)}</div>`;
}

const side = (k) => (k === 'a' ? 0 : 1);
const scoreText = (score) => esc(String(score).replace('-', ' – '));

/** played, current, upcoming, or tbd (no map yet), for the series' map at index i */
function mapState(s, m, i) {
  if (m.winner) return 'played';
  if (!m.map) return 'tbd';
  return i === Number(s.current) ? 'current' : 'upcoming';
}

/** The series' maps in play order, as band items; once the series is decided, only those played. */
function seriesItems(s) {
  const { maps, winner } = series(s);
  return maps.flatMap((m, i) => (winner >= 0 && !m.winner ? [] : [{
    map: m.map,
    team: m.pick === 'decider' ? '' : m.pick,
    act: `Map ${i + 1}`,
    who: m.pick === 'decider' ? 'Décisive' : `Choix ${s.teams[side(m.pick)].tag}`,
    state: mapState(s, m, i),
    winner: m.winner,
    score: m.score,
  }]));
}

/** The whole veto, bans included, as band items. */
function vetoItems(s) {
  const { maps } = series(s);
  let k = 0;
  return vetoSteps(s).map((st) => {
    if (st.action === 'ban')
      return { map: st.map, team: st.team, act: 'Ban', who: s.teams[side(st.team)].tag, state: st.map ? 'banned' : 'tbd' };
    const i = k++;
    const m = maps[i];
    return {
      map: st.map,
      team: st.team,
      act: `${st.action === 'decider' ? 'Décisive' : 'Choix'} · map ${i + 1}`,
      who: st.action === 'decider' ? '' : s.teams[side(st.team)].tag,
      state: mapState(s, m, i),
      winner: m.winner,
      score: m.score,
    };
  });
}

/**
 * Maps as one wide band of slanted slices, the same everywhere maps are shown. Sizes:
 * `l` the veto, `m` the series' maps, `s` under a title, `xs` in the in-game box.
 */
function band(s, items, { size, width, height, slant, gap, logo: winSize }) {
  const slices = items.map((it) => {
    const pic = it.map ? `background-image:url('/maps/${esc(it.map)}.jpg')` : '';
    const picker = it.team ? s.teams[side(it.team)] : null;
    const played = it.state === 'played' && it.winner;
    const won = played
      ? `<div class="won">${logo(s.teams[side(it.winner)], winSize)}${it.score && size !== 'xs' ? `<div class="s">${scoreText(it.score)}</div>` : ''}</div>`
      : '';
    const live = it.state === 'current' ? '<span class="live"><span class="dot"></span>En cours</span>' : '';
    const name = size === 'xs' && played && it.score ? scoreText(it.score) : esc(mapNames[it.map] ?? (it.map || 'À déterminer'));
    // A tag badge is unreadable this small: only a real logo goes next to the label.
    const mark = picker?.logo && size !== 'xs' ? logo(picker, size === 's' ? 18 : 24) : '';
    return `<div class="slice ${it.state} ${it.team ? `by-${it.team}` : 'decider'}"><div class="img" style="${pic}"></div>${won}
      <div class="top caps">${mark}<span class="lbl"><span class="act">${esc(it.act)}</span>${it.who ? `<span class="who">${esc(it.who)}</span>` : ''}</span></div>
      <div class="bottom">${live}<div class="mn">${name}</div></div></div>`;
  });
  return `<div class="band band-${size}" style="width:${width}px;height:${height}px;--slant:${slant}px;--gap:${gap}px">${slices.join('')}</div>`;
}

function camHtml(c, box, extra = '', inner = '') {
  const url = /^https:\/\//.test(c.url ?? '') ? c.url : '';
  const frame = url ? `<iframe src="${esc(url)}" allow="autoplay; camera; microphone; fullscreen"></iframe>` : '';
  return `<div class="cam ${extra}" style="left:${box.x}px;top:${box.y}px">
    <div class="cam-box" style="width:${box.w}px;height:${box.h}px">${frame}${inner}</div>
    ${extra.includes('pcam') || !(c.name || c.handle) ? '' : `<div class="plate"><span class="n">${esc(c.name)}</span><span class="h">${esc(c.handle)}</span></div>`}</div>`;
}

/** n boxes of the given width in 16:9, centred in a row from y. */
function row(n, w, gap, y) {
  const h = Math.round((w * 9) / 16);
  const x0 = Math.round((1920 - (n * w + (n - 1) * gap)) / 2);
  return Array.from({ length: n }, (_, i) => ({ x: x0 + i * (w + gap), y, w, h }));
}

const SERIES_BANDS = {
  m: (n) => ({ width: n === 1 ? 900 : n * 330, height: 520, slant: 44, gap: 8, logo: 150 }),
  s: (n) => ({ width: n * 210, height: 150, slant: 22, gap: 6, logo: 56 }),
  xs: (n) => ({ width: n * 104, height: 44, slant: 10, gap: 4, logo: 24 }),
};
function seriesBand(s, size) {
  const items = seriesItems(s);
  return band(s, items, { size, ...SERIES_BANDS[size](items.length) });
}

export const SCENES = {
  starting: {
    label: 'Le direct commence bientôt',
    bg: true,
    render: (s) => ({
      main: `${org}<div class="centre"><img class="mark" src="${LFR}" alt="LFR">
        <h1>${esc(s.text.starting)}</h1>
        <div class="sub caps">${esc(s.competition)} · ${esc(s.stage)}</div>
        <div class="countdown" data-countdown></div>
        ${named(s) ? versus(s, 64) : flag}</div>${strip}`,
    }),
  },
  pause: {
    label: 'Pause',
    bg: true,
    render: (s) => ({
      main: `${head(s)}${org}<div class="centre"><h1>${esc(s.text.pause)}</h1>
        <div class="sub caps">${esc(s.text.pauseSub)}</div>
        <div class="countdown" data-countdown></div>
        ${named(s) ? versus(s, 72) : flag}
        ${s.bo > 1 && series(s).maps.some((m) => m.map) ? `<div style="margin-top:44px">${seriesBand(s, 's')}</div>` : ''}</div>${strip}`,
    }),
  },
  ending: {
    label: 'Fin du direct',
    bg: true,
    render: (s) => {
      const { winner } = series(s);
      const champ =
        winner >= 0
          ? `<div class="sub caps">${esc(s.text.winner)} · ${esc(s.competition)}</div>
             <div class="versus" style="margin-top:28px">${s.competition === 'Coupe de France' ? `<img src="${CUP}" alt="" style="width:128px;height:128px">` : ''}
             ${logo(s.teams[winner], 160)}<span class="tag" style="font-size:72px">${esc(s.teams[winner].name)}</span></div>`
          : named(s)
            ? versus(s, 72)
            : flag;
      const maps = s.bo > 1 && series(s).maps.some((m) => m.winner) ? `<div style="margin-top:44px">${seriesBand(s, 's')}</div>` : '';
      return { main: `${head(s)}${org}<div class="centre"><h1>${esc(s.text.ending)}</h1>${winner >= 0 ? '' : `<div class="sub caps">${esc(s.competition)} · ${esc(s.stage)}</div>`}<div style="margin-top:36px">${champ}</div>${maps}</div>${strip}` };
    },
  },
  matchup: {
    label: 'Affiche du match',
    bg: true,
    render: (s) => {
      const { won, maps } = series(s);
      const started = maps.some((m) => m.winner);
      const side = (t) => `<div class="side">${logo(t, 300)}<div class="name">${esc(t.name)}</div>
        <div class="tagline caps">${esc(t.tag)}</div><div class="line"></div></div>`;
      return {
        main: `${head(s)}${org}<div class="matchup">${side(s.teams[0])}
          <div class="mid">${started ? `<div class="score">${won[0]} – ${won[1]}</div>` : '<div class="vs">VS</div>'}
          <div class="chip caps">Best of ${s.bo}</div></div>${side(s.teams[1])}</div>${strip}`,
      };
    },
  },
  veto: {
    label: 'Veto (bans et choix)',
    bg: true,
    render: (s) => ({
      main: `${head(s)}${org}<div class="board-score">${versus(s, 84)}</div>
        <div class="band-wrap" style="top:380px">${band(s, vetoItems(s), { size: 'l', width: 1776, height: 600, slant: 44, gap: 8, logo: 110 })}</div>${strip}`,
    }),
  },
  maps: {
    label: 'Maps de la série',
    bg: true,
    render: (s) => ({
      main: `${head(s)}${org}<div class="board-score">${versus(s, 84)}</div>
        <div class="band-wrap" style="top:390px">${seriesBand(s, 'm')}</div>${strip}`,
    }),
  },
  ingame: {
    label: 'En jeu',
    bg: false,
    render: (s) => {
      // A slim bar along the top: the competition's logo in the middle, a dot per map needed
      // on each side (filled once won, from the middle outwards), each team's logo and tag
      // after its dots; the competition on the left, the series' maps on the right.
      const { won, needed } = series(s);
      const dots = (k) =>
        Array.from({ length: needed }, (_, i) => `<i class="${i < won[k] ? 'won' : ''}"></i>`);
      const bar = `<div class="topbar">
        <div class="tb-comp caps">${esc(s.competition)} · ${esc(s.stage)} · BO${s.bo}</div>
        <div class="tb-mid">
          <span class="tb-tag">${esc(s.teams[0].tag)}</span>${logo(s.teams[0], 38)}
          <span class="dots a">${dots(0).reverse().join('')}</span>
          <img class="tb-mark" src="${LFR}" alt="">
          <span class="dots b">${dots(1).join('')}</span>
          ${logo(s.teams[1], 38)}<span class="tb-tag">${esc(s.teams[1].tag)}</span>
        </div>
        ${s.ingame.showMaps ? `<div class="tb-maps">${seriesBand(s, 'xs')}</div>` : ''}</div>`;
      let cams = '';
      if (s.ingame.showCams) {
        // Five cams down each side, 256 × 144, the team's colour on its inner edge, under the bar.
        const w = 256, h = 144, gap = 8;
        const y0 = 96;
        for (const [k, x] of [['a', 16], ['b', 1920 - 16 - w]])
          s.playerCams[k].forEach((c, i) => {
            cams += camHtml(c, { x, y: y0 + i * (h + gap), w, h }, `pcam ${k}`, c.name ? `<span class="pn">${esc(c.name)}</span>` : '');
          });
      }
      return { main: bar, cams };
    },
  },
  casters: {
    label: 'Casters',
    bg: true,
    render: (s) => {
      const n = Math.min(3, Math.max(1, Number(s.casterCount) || 1));
      const boxes = n === 1 ? row(1, 1152, 0, 210) : n === 2 ? row(2, 840, 56, 250) : row(3, 576, 36, 290);
      return {
        main: `${head(s)}${org}${named(s) ? `<div class="foot">${versus(s, 56)}</div>` : ''}${strip}`,
        cams: boxes.map((b, i) => camHtml(s.casters[i], b)).join(''),
      };
    },
  },
  interview: {
    label: 'Interview',
    bg: true,
    render: (s) => {
      const n = Math.min(3, Math.max(0, Number(s.hostCount) || 0));
      // The guest large on the left; up to three hosts down the right.
      const guestBox = n ? { x: 96, y: 200, w: 1184, h: 666 } : { x: 288, y: 190, w: 1344, h: 756 };
      const hosts = Array.from({ length: n }, (_, i) => ({ x: 1440, y: 200 + i * 280, w: 384, h: 216 }));
      return {
        main: `${head(s)}${org}${strip}`,
        cams: camHtml(s.guest, guestBox, 'guest') + hosts.map((b, i) => camHtml(s.hosts[i], b)).join(''),
      };
    },
  },
  offline: {
    label: 'Twitch : hors ligne',
    bg: true,
    render: () => ({
      main: `${org}<div class="centre"><img class="mark" src="${LFR}" alt="LFR"><h1>Hors ligne</h1>
        <div class="sub caps">Rainbow Six Siege</div>${flag}
        <div class="sub caps" style="font-size:22px;color:var(--faint)">Ligue 1 · Ligue 2 · Coupe de France</div></div>${strip}`,
    }),
  },
  profile: {
    label: 'Twitch : bannière de profil',
    bg: true,
    size: [1200, 480],
    topo: { peak: { x: 460, y: 240, rx: 280, ry: 230 } },
    render: () => ({
      main: `<img src="${LFR}" alt="" style="position:absolute;left:330px;top:125px;width:230px;height:230px;filter:drop-shadow(0 10px 30px rgba(0,0,0,.6))">
        <div style="position:absolute;left:600px;top:150px">
          <div style="font-size:140px;line-height:.82;font-weight:700;font-stretch:75%">LFR</div>
          <div class="caps" style="margin-top:18px;font-size:21px;font-weight:600;letter-spacing:.26em;color:var(--muted)">Rainbow Six Siege</div>
          <div class="flag" style="width:120px;margin-top:16px"><i></i><i></i><i></i></div>
          <div class="caps" style="margin-top:14px;font-size:16px;letter-spacing:.14em;color:var(--faint)">Ligue 1 · Ligue 2 · Coupe de France</div></div>
        <div class="strip" style="height:5px"><i></i><i></i><i></i></div>`,
    }),
  },
  panel: {
    label: 'Twitch : panneau',
    bg: true,
    size: [320, 80],
    topo: { scale: 160, step: 3, levels: 14, peak: null },
    render: () => ({
      main: `<div class="label caps">${esc(new URLSearchParams(location.search).get('text') ?? 'À propos')}</div>${strip}`,
    }),
  },
};
