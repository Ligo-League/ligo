// The match state every scene and the control page share, and the live connection to serve.mjs.

export const MAX_CASTERS = 3;
export const MAX_HOSTS = 3;
export const PLAYERS = 5;

const team = (name, tag) => ({ name, tag, logo: '' });

const bans = (n) => Array.from({ length: n }, (_, i) => (i % 2 ? 'B_ban' : 'A_ban'));
/**
 * LFR's veto (docs/rules-season-4.md 4.2, BLAST's; Ligo's DEFAULT_VETO in
 * packages/core/src/settings.ts), for a pool of 9 maps: team A bans first, and the map left
 * after the last step is the decider. The picks are played in order, the decider last.
 */
export const SEQUENCES = {
  1: bans(8),
  3: [...bans(4), 'A_pick', 'B_pick', ...bans(2)],
  5: [...bans(2), 'A_pick', 'B_pick', ...bans(2), 'A_pick', 'B_pick'],
};
export const POOL = 9;
const cam = () => ({ name: '', handle: '', url: '' });

/** Every field the pages read, with the French text shown until staff change it. */
export function defaults() {
  return {
    competition: 'Coupe de France',
    stage: 'Finale',
    bo: 5,
    teams: [team('Équipe A', 'A'), team('Équipe B', 'B')],
    // The veto's map at each step (the last one is the decider), and each played map's result.
    veto: Array.from({ length: POOL }, () => ''),
    results: Array.from({ length: 5 }, () => ({ winner: '', score: '' })),
    current: 0,
    countdownTo: '',
    text: {
      starting: 'Le direct commence bientôt',
      pause: 'Pause',
      pauseSub: 'Retour dans quelques instants',
      ending: 'Merci d’avoir suivi',
      winner: 'Vainqueur',
      casters: 'Au micro',
      interview: 'Interview',
    },
    casterCount: 2,
    casters: Array.from({ length: MAX_CASTERS }, cam),
    guest: { name: '', handle: '', url: '' },
    hostCount: 1,
    hosts: Array.from({ length: MAX_HOSTS }, cam),
    ingame: { showMaps: true, showCams: false },
    playerCams: { a: Array.from({ length: PLAYERS }, cam), b: Array.from({ length: PLAYERS }, cam) },
  };
}

/** Fills what a saved state lacks from the defaults, so an older state.json still works. */
export function normalise(saved) {
  const d = defaults();
  const s = { ...d, ...(saved ?? {}) };
  s.text = { ...d.text, ...(saved?.text ?? {}) };
  s.ingame = { ...d.ingame, ...(saved?.ingame ?? {}) };
  s.teams = d.teams.map((t, i) => ({ ...t, ...(saved?.teams?.[i] ?? {}) }));
  s.veto = d.veto.map((m, i) => (typeof saved?.veto?.[i] === 'string' ? saved.veto[i] : m));
  s.results = d.results.map((r, i) => ({ ...r, ...(saved?.results?.[i] ?? {}) }));
  s.casters = d.casters.map((c, i) => ({ ...c, ...(saved?.casters?.[i] ?? {}) }));
  s.hosts = d.hosts.map((c, i) => ({ ...c, ...(saved?.hosts?.[i] ?? {}) }));
  s.guest = { ...d.guest, ...(saved?.guest ?? {}) };
  s.playerCams = {
    a: d.playerCams.a.map((c, i) => ({ ...c, ...(saved?.playerCams?.a?.[i] ?? {}) })),
    b: d.playerCams.b.map((c, i) => ({ ...c, ...(saved?.playerCams?.b?.[i] ?? {}) })),
  };
  s.bo = [1, 3, 5].includes(Number(s.bo)) ? Number(s.bo) : 5;
  return s;
}

/** The veto's steps: who (`a`, `b`, or '' for the decider), what, and which map. */
export function vetoSteps(s) {
  const seq = SEQUENCES[s.bo];
  return [
    ...seq.map((step, i) => ({ team: step[0].toLowerCase(), action: step.slice(2), map: s.veto[i] })),
    { team: '', action: 'decider', map: s.veto[seq.length] },
  ];
}

/**
 * The series' maps in play order (the picks, then the decider), each with its result; the maps
 * won by each side, the maps needed, and the winner once the series is decided.
 */
export function series(s) {
  const maps = vetoSteps(s)
    .filter((st) => st.action !== 'ban')
    .map((st, i) => ({ map: st.map, pick: st.action === 'decider' ? 'decider' : st.team, step: st, ...s.results[i] }));
  const won = [maps.filter((m) => m.winner === 'a').length, maps.filter((m) => m.winner === 'b').length];
  const needed = Math.ceil(s.bo / 2);
  const winner = won[0] >= needed ? 0 : won[1] >= needed ? 1 : -1;
  return { maps, won, needed, winner };
}

/** A demo state for previews and exports (?demo): made-up teams, never a real result. */
export function demo() {
  const s = defaults();
  s.teams = [
    { name: 'Équipe Alpha', tag: 'ALPHA', logo: '' },
    { name: 'Équipe Bravo', tag: 'BRAVO', logo: '' },
  ];
  // BO5 order: ban, ban, pick, pick, ban, ban, pick, pick, decider. For BO1 and BO3 the same
  // maps fall on other steps, which is fine for a preview.
  s.veto = ['oregon', 'chalet', 'clubhouse', 'border', 'consulate', 'skyscraper', 'bank', 'lair', 'kafedostoyevsky'];
  s.results = [
    { winner: 'a', score: '7-5' },
    { winner: 'b', score: '4-7' },
    { winner: '', score: '' },
    { winner: '', score: '' },
    { winner: '', score: '' },
  ];
  s.current = 2;
  s.casters = [
    { name: 'Caster 1', handle: '@caster1', url: '' },
    { name: 'Caster 2', handle: '@caster2', url: '' },
    { name: 'Caster 3', handle: '@caster3', url: '' },
  ];
  s.guest = { name: 'Joueur', handle: 'Équipe Alpha', url: '' };
  s.hosts = [{ name: 'Caster 1', handle: '', url: '' }, cam(), cam()];
  return s;
}

export const query = new URLSearchParams(location.search);

/**
 * Calls `render` with the state now and at every change. For previews and exports, without
 * the live state: `?demo` (made-up match), `?blank` (the defaults), and overrides `?bo=3`,
 * `?casters=2`, `?hosts=1`, `?cams` (player cams in game).
 */
export async function connect(render) {
  const apply = (raw) => {
    const s = normalise(query.has('demo') ? demo() : raw);
    if (query.has('bo')) s.bo = Number(query.get('bo'));
    if (query.has('casters')) s.casterCount = Number(query.get('casters'));
    if (query.has('hosts')) s.hostCount = Number(query.get('hosts'));
    if (query.has('cams')) s.ingame.showCams = true;
    if (query.has('won')) s.results = s.results.map((r, i) => (r.winner ? r : i < 4 ? { winner: 'a', score: '7-3' } : r));
    render(normalise(s));
  };
  if (query.has('demo') || query.has('blank')) return apply({});
  const es = new EventSource('/api/events');
  es.onmessage = (e) => apply(JSON.parse(e.data));
}

export async function save(state) {
  const res = await fetch('/api/state', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(state),
  });
  if (!res.ok) throw new Error(`save failed: ${res.status}`);
}

export const esc = (v) =>
  String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

/** Map names by key, filled from /api/options (the same list as Ligo's admin). */
export let mapNames = {};
export async function loadOptions() {
  try {
    const o = await (await fetch('/api/options')).json();
    mapNames = Object.fromEntries(o.maps.map((m) => [m.key, m.name]));
    return o;
  } catch {
    return { maps: [], teams: [], logos: [] };
  }
}
