/* global document, setInterval */
// What an OBS scene does by itself (pages/overlays.ts). htmx refreshes the main layer every three
// seconds; this draws the camera frames from the data that comes with it, and runs the countdown.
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
  drawCountdown();
}
document.addEventListener('htmx:afterSwap', draw);
draw();
// Four times a second, so that no figure is skipped or shown late.
setInterval(drawCountdown, 250);
