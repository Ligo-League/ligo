/* global document, setInterval, setTimeout */
// What an OBS scene does by itself (pages/overlays.ts). htmx refreshes the main layer every three
// seconds; this draws the camera frames from the data that comes with it, plays the maps' videos in
// the Cinématiques scene, and runs the countdown.
// A frame is changed in place, never drawn again: reloading one cuts its video for the seconds it
// takes to reconnect.
import { setHoles } from './topo.js';

const main = document.getElementById('overlay-main');
const layer = document.getElementById('overlay-cameras');

const make = (className, tag = 'div') => {
  const node = document.createElement(tag);
  node.className = className;
  return node;
};

function newFrame() {
  const frame = make('camera-window');
  const card = make('camera-card');
  const plate = make('camera-plate');
  plate.append(document.createElement('span'), document.createElement('span'));
  frame.append(card, plate);
  return frame;
}

function drawCard(card, data, waiting) {
  const key = JSON.stringify([data.logo, data.label, waiting]);
  if (card.dataset.key === key) return;
  card.dataset.key = key;
  const mark = data.logo ? make('camera-logo', 'img') : make('camera-badge', 'span');
  if (data.logo) {
    mark.src = data.logo;
    mark.alt = '';
  } else mark.textContent = data.label;
  card.replaceChildren(mark);
  if (waiting) {
    const text = make('camera-waiting', 'span');
    text.textContent = data.waiting;
    card.append(text);
  }
}

function drawVideo(frame, url) {
  const current = frame.querySelector('iframe');
  if ((current?.dataset.url ?? null) === url) return;
  current?.remove();
  if (!url) return;
  const video = document.createElement('iframe');
  video.dataset.url = url;
  video.allow = 'autoplay; camera; microphone; fullscreen';
  video.referrerPolicy = 'no-referrer';
  video.setAttribute('allowtransparency', 'true');
  video.src = url;
  frame.querySelector('.camera-card').after(video);
}

function drawCameras() {
  const source = main?.querySelector('[data-cameras]');
  if (!source || !layer) return;
  const data = JSON.parse(source.dataset.cameras);
  while (layer.children.length > data.windows.length) layer.lastElementChild.remove();
  while (layer.children.length < data.windows.length) layer.append(newFrame());
  data.windows.forEach((camera, index) => {
    const frame = layer.children[index];
    for (const [property, value] of [
      ['left', camera.x],
      ['top', camera.y],
      ['width', camera.width],
      ['height', camera.height],
    ])
      frame.style.setProperty(property, `${value}px`);
    frame.classList.toggle('camera-in-obs', camera.inObs);
    drawCard(frame.querySelector('.camera-card'), data, camera.url !== null);
    drawVideo(frame, camera.url);
    const plate = frame.querySelector('.camera-plate');
    plate.hidden = !camera.name && !camera.handle;
    plate.children[0].textContent = camera.name;
    plate.children[1].textContent = camera.handle;
  });
  // Only a webcam placed behind the scene in OBS needs to be seen through the background.
  const svg = document.querySelector('.topo');
  if (svg)
    setHoles(
      svg,
      data.windows.filter((camera) => camera.inObs),
    );
}

// The Cinématiques scene: one video after another, in a loop, each fading in over the last one.
// The next is always loading behind, so there is no gap between two.
const clips = document.getElementById('overlay-clips');
const FADE_S = 1;
let playing = null;
let upcoming = null;
let lastClip = null;

const clipUrls = () => {
  const source = main?.querySelector('[data-clips]');
  return source ? JSON.parse(source.dataset.clips) : [];
};

/** Whether a video is no longer one the scene plays, as when the next map starts. */
const isOver = (video) => video !== null && !clipUrls().includes(video.getAttribute('src'));

function playNext() {
  if (!upcoming) return;
  playing = upcoming;
  upcoming = null;
  // Refused while OBS hides the scene; started again when it comes back (below).
  playing.play().catch(() => undefined);
}

function loadNext() {
  if (upcoming) {
    // Already there, when the one playing could not be read to its end.
    if (!playing || playing.ended || isOver(playing)) playNext();
    return;
  }
  const urls = clipUrls();
  if (urls.length === 0) return;
  lastClip = urls[(urls.indexOf(lastClip) + 1) % urls.length];
  const video = document.createElement('video');
  upcoming = video;
  video.muted = true;
  video.preload = 'auto';
  video.src = lastClip;
  // The video before stays under this one, on its last image, until this one covers it.
  video.addEventListener('playing', () => {
    if (video.classList.contains('shown')) return;
    video.classList.add('shown');
    setTimeout(() => {
      for (const other of [...clips.children])
        if (other !== video && other !== upcoming && other !== playing) other.remove();
      loadNext();
    }, FADE_S * 1000);
  });
  video.addEventListener('timeupdate', () => {
    if (video === playing && video.duration - video.currentTime <= FADE_S) playNext();
  });
  video.addEventListener('ended', () => {
    if (video === playing) playNext();
  });
  // A video that cannot be read, or whose link is over, is left out: on to the next, not at once
  // so that a server that does not answer is not asked without end.
  video.addEventListener('error', () => {
    if (video === playing) playing = null;
    else if (video === upcoming) upcoming = null;
    else return;
    video.remove();
    setTimeout(loadNext, 3000);
  });
  clips.append(video);
  if (!playing || playing.ended || isOver(playing)) playNext();
}

function drawClips() {
  if (!clips) return;
  if (clipUrls().length > 0) {
    if (isOver(upcoming)) {
      upcoming.remove();
      upcoming = null;
    }
    // The next map has started: its video fades in over the last map's at once.
    if (!playing || isOver(playing)) loadNext();
    return;
  }
  playing = null;
  upcoming = null;
  clips.replaceChildren();
}

document.addEventListener('visibilitychange', () => {
  if (!document.hidden && playing?.paused && !playing.ended) playing.play().catch(() => undefined);
});

// A refresh that changes nothing is not drawn: logos and map pictures would blink.
let shown = null;
document.addEventListener('htmx:beforeSwap', (event) => {
  if (event.detail.target !== main || !event.detail.shouldSwap) return;
  if (event.detail.serverResponse === shown) event.detail.shouldSwap = false;
  else shown = event.detail.serverResponse;
});

// How far the server's clock is ahead of this computer's, which may be minutes wrong.
let ahead = Number(document.querySelector('.overlay-stage').dataset.now) - Date.now();
document.addEventListener('htmx:afterRequest', (event) => {
  const now = Number(event.detail.xhr.getResponseHeader('X-Ligo-Now'));
  if (now > 0) ahead = now - Date.now();
});

const two = (value) => String(value).padStart(2, '0');
function drawCountdown() {
  for (const node of main?.querySelectorAll('[data-until]') ?? []) {
    const left = Math.ceil((Number(node.dataset.until) - Date.now() - ahead) / 1000);
    const hours = Math.floor(left / 3600);
    const minutes = Math.floor((left % 3600) / 60);
    const text =
      left <= 0 ? '' : `${hours > 0 ? `${hours}:` : ''}${two(minutes)}:${two(left % 60)}`;
    node.hidden = left <= 0;
    if (node.textContent !== text) node.textContent = text;
  }
}

function draw() {
  drawCameras();
  drawClips();
  drawCountdown();
}
document.addEventListener('htmx:afterSwap', draw);
draw();
// Four times a second, so that no figure is skipped or shown late.
setInterval(drawCountdown, 250);
