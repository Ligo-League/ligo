/* global document, window, Element, getComputedStyle, fetch, setTimeout, clearTimeout, setInterval */
// The scenes' animations, on beta addresses only (`?beta=1`): pages/overlays.ts loads this after
// overlay.js. Nothing here hides anything for good: an element is only animated from a hidden or
// moved state for the length of its animation, so if this script fails, or OBS sends none of its
// events, the scene shows as it does without the beta.
// - When the scene goes on air (OBS's obsSourceActiveChanged), and when the page opens, its parts
//   come in one after another.
// - The refresh every three seconds animates nothing, except the figures that changed. Another
//   player on an MVP scene, or another match, plays the whole entrance again.
// - The background's main lines catch a band of light now and then.
// - The stream's events (multi-kills, clutches, a map won, the league's messages) come in on their
//   own layer at the time the server gives, then go: a line in the in-game bar, a corner, a band
//   at the bottom, or the full screen on scenes without the game.
// The camera frames are another layer: nothing here touches them, and no event covers one.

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

/** How long each form of event stays. */
const SHOWN_MS = { bar: 4000, corner: 6000, lower: 5000, full: 6000 };
const EVENTS_EVERY_MS = 2000;
const LATE_MS = 3000;

/** The scene's feed of events, next to its refresh: `<base>/<scene>/live` → `<base>/events`. */
function feedAddress() {
  const found = /^(.*)\/([a-z]+)\/live$/.exec(main?.getAttribute('hx-get') ?? '');
  return found ? `${found[1]}/events?scene=${found[2]}` : null;
}

const node = (tag, className, text) => {
  const element = document.createElement(tag);
  if (className) element.className = className;
  if (text) element.textContent = text;
  return element;
};

/** Whether two boxes overlap. */
const overlaps = (a, b) =>
  a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;

function startEvents() {
  const address = feedAddress();
  const stage = document.querySelector('.overlay-stage');
  if (!address || !stage) return;
  const layer = node('div', 'layer ev-layer');
  stage.append(layer);
  let ahead = 0;
  let league = null;
  const planned = new Map();
  const seen = new Set();
  /** What each place on screen shows now: the bottom corners, the full screen, the bar. */
  const showing = new Map();

  const hide = (place) => {
    const current = showing.get(place);
    if (!current) return;
    showing.delete(place);
    clearTimeout(current.timer);
    current.end();
  };

  const mark = (event) => {
    const logo = event.kind === 'custom' ? league?.logoUrl : event.team?.logoUrl;
    if (logo) {
      const image = node('img', 'ev-mark');
      image.src = logo;
      image.alt = '';
      return image;
    }
    const tag = event.kind === 'custom' ? '' : (event.team?.tag ?? '');
    return tag ? node('span', 'ev-mark ev-tag', tag) : null;
  };

  /**
   * The scenes' two levels of text: a small spaced label (the team, or the league for its own
   * messages) over the large title, then the line. On the full screen the event is the label and
   * its line (the team, the score) the title.
   */
  const text = (event) => {
    const words =
      event.form === 'full' && event.kind !== 'custom' && event.line
        ? [event.title, event.line, '']
        : [
            event.kind === 'custom' ? (league?.name ?? '') : (event.team?.name ?? ''),
            event.title,
            event.line,
          ];
    const box = node('div', 'ev-text');
    if (words[0]) box.append(node('div', 'ev-kicker', words[0]));
    box.append(node('div', 'ev-title', words[1]));
    if (words[2]) box.append(node('div', 'ev-line', words[2]));
    return box;
  };

  /** The team's colour, as on the score tables of the pictures: blue on the left, red on the right. */
  const side = (element, event) => {
    if (event.kind === 'custom') element.dataset.side = 'league';
    else if (event.side) element.dataset.side = event.side;
  };

  /** The league's colours along the bottom of its own messages. */
  const strip = () => {
    const colours = node('div', 'ev-strip');
    colours.append(node('i'), node('i'), node('i'));
    return colours;
  };

  /** In the in-game bar: the line takes the competition's place, the team's side lights up. */
  function showBar(event) {
    const spot = main.querySelector('.tb-comp');
    if (!spot) return;
    const box = spot.getBoundingClientRect();
    const line = node('div', 'ev-barline');
    side(line, event);
    line.append(text(event));
    Object.assign(line.style, {
      left: `${box.left}px`,
      top: `${box.top + box.height / 2}px`,
      width: `${Math.max(box.width, 360)}px`,
    });
    layer.append(line);
    main.classList.add('ev-bar-on');
    if (event.side) main.dataset.evSide = event.side;
    showing.set('bar', {
      end: () => {
        line.classList.add('ev-out');
        setTimeout(() => line.remove(), 300);
        main.classList.remove('ev-bar-on');
        delete main.dataset.evSide;
      },
      timer: setTimeout(() => hide('bar'), SHOWN_MS.bar),
    });
  }

  function show(event) {
    if (event.form === 'bar') {
      hide('bar');
      showBar(event);
      return;
    }
    const place = event.form === 'full' ? 'full' : 'bottom';
    hide(place);
    const card = node('div', `ev ev-${event.form} ev-${event.kind} ev-left`);
    side(card, event);
    // The shadow is the card's, the slanted cut the plate's: a cut would clip a shadow away.
    const plate = node('div', 'ev-plate');
    const logo = mark(event);
    if (logo) plate.append(logo);
    plate.append(text(event));
    if (event.kind === 'custom') plate.append(strip());
    plate.append(node('i', 'ev-shine'));
    card.append(plate);
    layer.append(card);
    // Bottom left, or right where a camera is on the left.
    if (place === 'bottom') {
      const cameras = [...document.querySelectorAll('#overlay-cameras > *')].map((frame) =>
        frame.getBoundingClientRect(),
      );
      const covers = () => cameras.some((frame) => overlaps(card.getBoundingClientRect(), frame));
      if (covers()) {
        card.classList.replace('ev-left', 'ev-right');
        if (covers()) card.classList.replace('ev-right', 'ev-left');
      }
    }
    showing.set(place, {
      end: () => {
        card.classList.add('ev-out');
        setTimeout(() => card.remove(), 400);
      },
      timer: setTimeout(() => hide(place), SHOWN_MS[event.form] ?? 5000),
    });
  }

  async function poll() {
    try {
      const response = await fetch(address, { cache: 'no-store' });
      if (!response.ok) return;
      const body = await response.json();
      ahead = Number(body.now) - Date.now();
      league = body.league ?? null;
      const ids = new Set();
      for (const event of body.events ?? []) {
        ids.add(event.id);
        if (seen.has(event.id) || planned.has(event.id)) continue;
        const wait = Number(event.at) - ahead - Date.now();
        if (wait < -LATE_MS) {
          seen.add(event.id);
          continue;
        }
        planned.set(
          event.id,
          setTimeout(
            () => {
              planned.delete(event.id);
              seen.add(event.id);
              show(event);
            },
            Math.max(0, wait),
          ),
        );
      }
      // No longer in the feed: paused, or put back by the server for a more important one.
      for (const [id, timer] of planned)
        if (!ids.has(id)) {
          clearTimeout(timer);
          planned.delete(id);
        }
    } catch {
      // The next look tries again.
    }
  }
  void poll();
  setInterval(poll, EVENTS_EVERY_MS);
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

try {
  if (main) startEvents();
} catch {
  // Without its events, the scene stays as it is.
}
