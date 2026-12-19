/* global document, window, Element, getComputedStyle */
// The scenes' animations, on beta addresses only (`?beta=1`): pages/overlays.ts loads this after
// overlay.js. Nothing here hides anything for good: an element is only animated from a hidden or
// moved state for the length of its animation, so if this script fails, or OBS sends none of its
// events, the scene shows as it does without the beta.
// - When the scene goes on air (OBS's obsSourceActiveChanged), and when the page opens, its parts
//   come in one after another.
// - The refresh every three seconds animates nothing, except the figures that changed. Another
//   player on an MVP scene, or another match, plays the whole entrance again.
// - The background's main lines catch a band of light now and then.
// The camera frames are another layer: nothing here touches them.

const main = document.getElementById('overlay-main');
const SVG_NS = 'http://www.w3.org/2000/svg';
const EASE = 'cubic-bezier(0.2, 0.8, 0.2, 1)';

const canAnimate =
  main !== null &&
  typeof Element.prototype.animate === 'function' &&
  !window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

/** Each part of a scene, in the order it comes in, and where it comes from. */
const ENTRANCE = [
  ['.scene-head', { y: -28 }],
  ['.tb-comp', {}],
  ['.tb-team.a', { x: -40 }],
  ['.tb-mid > .team-logo, .tb-mid > .team-badge', { scale: 0.6 }],
  ['.tb-team.b', { x: 40 }],
  ['.cinematics-mark', {}],
  ['.centre > *', { y: 28 }],
  ['.matchup > .match-side:first-child', { x: -120 }],
  ['.match-mid', { scale: 0.7 }],
  ['.matchup > .match-side:last-child', { x: 120 }],
  ['.board-score', { y: 28 }],
  ['.mvp-attack', { x: -200 }],
  ['.mvp-defense', { x: 200 }],
  ['.mvp-heading', { x: 80 }],
  ['.mvp-name', { x: 80 }],
  ['.mvp-team', { x: 80 }],
  ['.mvp-figure', { y: 24 }],
  ['.mvp-foot', {}],
  ['.map-slice', { y: 36 }],
  ['.scene-foot', { y: 28 }],
  ['.colour-strip i', { scaleX: 0 }],
];

/** What says the scene shows someone or something else: the whole entrance plays again. */
const IDENTITY = '.mvp-name, .mvp-scope, .mvp-title, .team-tag, .match-name, .champion';

/** The figures a refresh may change, and how each one shows it changed. */
const WATCHED = [
  ['.mvp-value', 'pop'],
  ['.mvp-points strong', 'pop'],
  ['.series-score, .versus-label', 'pop'],
  ['.series-dot', 'pop'],
  ['.map-slice', 'slice'],
  ['.mvp-attack', 'operator'],
  ['.mvp-defense', 'operator'],
];

let running = [];

/** The element's own transform, which an animation must keep: some are centred with one. */
const ownTransform = (element) => {
  const value = getComputedStyle(element).transform;
  return value && value !== 'none' ? value : '';
};

const isInline = (element) => getComputedStyle(element).display === 'inline';

function play(element, keyframes, options) {
  const animation = element.animate(keyframes, { easing: EASE, ...options });
  running.push(animation);
  animation.addEventListener('finish', () => {
    running = running.filter((other) => other !== animation);
  });
}

function moved(preset, own) {
  const parts = [];
  if (preset.x) parts.push(`translateX(${preset.x}px)`);
  if (preset.y) parts.push(`translateY(${preset.y}px)`);
  if (preset.scale !== undefined) parts.push(`scale(${preset.scale})`);
  if (preset.scaleX !== undefined) parts.push(`scaleX(${preset.scaleX})`);
  return `${own} ${parts.join(' ')}`.trim() || 'none';
}

/** One part comes in. Its end is the element's own style, whatever it is (an implicit keyframe). */
function comeIn(element, preset, delay) {
  const start = isInline(element)
    ? { opacity: 0, offset: 0 }
    : { opacity: 0, transform: moved(preset, ownTransform(element)), offset: 0 };
  // `backwards`: hidden during its delay only; at the end nothing of the animation stays.
  play(element, [start], { duration: 650, delay, fill: 'backwards' });
}

function entrance() {
  if (!canAnimate) return;
  for (const animation of running) animation.cancel();
  running = [];
  const parts = [];
  const taken = new Set();
  for (const [selector, preset] of ENTRANCE)
    for (const element of main.querySelectorAll(selector)) {
      // A part inside one already coming in comes with it.
      let parent = element.parentElement;
      while (parent && parent !== main && !taken.has(parent)) parent = parent.parentElement;
      if (parent && parent !== main) continue;
      taken.add(element);
      parts.push([element, preset]);
    }
  // At most about a second from the first part to the last, however many there are.
  const step = parts.length > 1 ? Math.min(70, 1100 / (parts.length - 1)) : 0;
  parts.forEach(([element, preset], index) => comeIn(element, preset, 150 + index * step));
}

function pop(element) {
  if (isInline(element)) {
    play(element, [{ opacity: 0.2 }, { opacity: 1 }], { duration: 700 });
    return;
  }
  const own = ownTransform(element);
  play(
    element,
    [
      { transform: own || 'none', textShadow: '0 0 0 rgba(255, 255, 255, 0)' },
      {
        transform: `${own} scale(1.25)`.trim(),
        textShadow: '0 0 18px rgba(255, 255, 255, 0.85)',
        offset: 0.3,
      },
      { transform: own || 'none', textShadow: '0 0 0 rgba(255, 255, 255, 0)' },
    ],
    { duration: 800 },
  );
}

/** A map's result came in, or its state changed: the map lights up, its winner arrives. */
function slice(element) {
  play(element, [{ filter: 'brightness(2.2)' }, { filter: 'brightness(1)' }], { duration: 1100 });
  const winner = element.querySelector('.map-winner');
  if (winner) comeIn(winner, { scale: 0.5 }, 200);
}

const CHANGES = {
  pop,
  slice,
  operator: (element) =>
    comeIn(element, { x: element.classList.contains('mvp-attack') ? -200 : 200 }, 0),
};

/** What an element shows: its text, its pictures and its state. */
function valueOf(element) {
  const pictures = [...element.querySelectorAll('img')].map((image) => image.getAttribute('src'));
  return [
    element.className,
    element.textContent.replace(/\s+/g, ' ').trim(),
    element.dataset.state ?? '',
    element.dataset.map ?? '',
    ...pictures,
  ].join('|');
}

const identity = () =>
  [...main.querySelectorAll(IDENTITY)]
    .map((element) => element.textContent.replace(/\s+/g, ' ').trim())
    .join('|');

function readFigures() {
  const figures = new Map();
  WATCHED.forEach(([selector, kind], group) =>
    main
      .querySelectorAll(selector)
      .forEach((element, index) =>
        figures.set(`${group}:${index}`, { element, kind, value: valueOf(element) }),
      ),
  );
  return figures;
}

let shownIdentity = '';
let shownFigures = new Map();

function remember() {
  shownIdentity = identity();
  shownFigures = readFigures();
}

// overlay.js has already left out a refresh that changes nothing: this runs on the others only.
function afterRefresh(event) {
  if (event.detail.target !== main) return;
  const before = shownFigures;
  const sameScene = identity() === shownIdentity;
  remember();
  if (!canAnimate) return;
  if (!sameScene) {
    entrance();
    return;
  }
  for (const [key, figure] of shownFigures) {
    const previous = before.get(key);
    if (previous?.value !== figure.value) CHANGES[figure.kind](figure.element);
  }
}

/** A band of light that crosses the background's main lines now and then, under the drift. */
function sweep() {
  const svg = document.querySelector('.topo');
  const major = svg?.querySelector('.topo-drift path:last-child');
  if (!svg || !major || svg.querySelector('#topo-sweep')) return;
  const make = (name, attributes) => {
    const node = document.createElementNS(SVG_NS, name);
    for (const [key, value] of Object.entries(attributes)) node.setAttribute(key, String(value));
    return node;
  };
  const light = make('linearGradient', {
    id: 'topo-sweep',
    gradientUnits: 'userSpaceOnUse',
    x1: 0,
    y1: 0,
    x2: 420,
    y2: 210,
  });
  for (const [offset, opacity] of [
    [0, 0],
    [0.5, 0.9],
    [1, 0],
  ])
    light.append(make('stop', { offset, 'stop-color': '#fff', 'stop-opacity': opacity }));
  // Across the screen in 7 seconds, then 9 seconds of rest.
  light.append(
    make('animateTransform', {
      attributeName: 'gradientTransform',
      type: 'translate',
      values: '-700 -350; 2300 1150; 2300 1150',
      keyTimes: '0; 0.44; 1',
      dur: '16s',
      repeatCount: 'indefinite',
    }),
  );
  svg.querySelector('defs').append(light);
  const glow = major.cloneNode(false);
  glow.setAttribute('stroke', 'url(#topo-sweep)');
  glow.setAttribute('opacity', '0.75');
  major.after(glow);
}

try {
  remember();
  if (canAnimate) {
    sweep();
    entrance();
    document.addEventListener('htmx:afterSwap', afterRefresh);
    // On air in OBS or Streamlabs. Never "visible": a ticked "Shutdown source when not visible"
    // stops that one, and a scene in Studio Mode's preview is not on air.
    window.addEventListener('obsSourceActiveChanged', (event) => {
      if (event.detail?.active) entrance();
    });
  }
} catch {
  // A beta: the scene stays as it is without it.
}
