/**
 * The minimap: the real 2D map (#map-view) moved to a corner of the 3D view, centred on where you are
 * and turned so the way you face is up. A cover over it takes the taps, so nothing on it is moved by
 * accident: a tap swaps the two views, holding pings that spot, + and - zoom. With the 2D map big, it
 * works as always, and the cover lies over the small 3D view.
 */
import { $ } from '../../page/dom.js';
import { state } from '../state.js';
import { fitMap, setView, toImage } from '../map.js';
import { ping } from '../signals.js';
import { squarePx } from '/shared/map.js';

const HOLD_MS = 500;
const EVERY_MS = 80;
let across = 12; // squares from side to side
let last = { at: 0, key: '' };
let turned = 0; // how the 2D map was turned before 3D
let hold = 0;
let held = false;

const panel = () => $('#tab-map');
export const isMapBig = () => panel().classList.contains('map-big');

/** The 2D map as it was before 3D turned it, fitted to its box. */
export function restoreMap() {
  state.view.r = turned;
  fitMap();
}

export const rememberMap = () => { turned = state.view.r; };

/** Which view is the big one. */
export function setMapBig(on) {
  panel().classList.toggle('map-big', on);
  $('#map-3d-swap').setAttribute('aria-label', on ? 'Make the 3D view big again' : 'Make the map big (hold to ping a spot)');
  $('#map-3d-swap').title = on ? 'Back to 3D' : 'Tap for the big map; hold to ping a spot';
  for (const b of [$('#map-3d-closer'), $('#map-3d-wider')]) b.hidden = on;
  last.key = '';
  if (on) restoreMap();
}

/** Follow the camera: `at` in the map's pixels, `yaw` how far it's turned from up the map (clockwise). */
export function follow(map, at, yaw, now) {
  if (isMapBig() || now - last.at < EVERY_MS) return;
  const box = $('#map-view').getBoundingClientRect();
  const k = Math.min(box.width, box.height) / (across * squarePx(map));
  if (!k) return;
  const view = state.view;
  const key = [k, at.x, at.y, yaw].map((v) => v.toFixed(3)).join();
  // The map may have put its view elsewhere meanwhile (a new picture fits itself).
  if (key === last.key && Math.abs(view.k - k) < 1e-6) return;
  last = { at: now, key };
  setView({ k, r: Math.atan2(Math.sin(-yaw), Math.cos(-yaw)) }, at);
}

const zoom = (by) => {
  across = Math.min(40, Math.max(5, across * by));
  last.key = '';
};

export function initMinimap() {
  const swap = $('#map-3d-swap');
  swap.addEventListener('pointerdown', (e) => {
    held = false;
    if (isMapBig()) return;
    const spot = toImage(e.clientX, e.clientY);
    clearTimeout(hold);
    hold = setTimeout(() => {
      held = true;
      ping(spot);
    }, HOLD_MS);
  });
  for (const type of ['pointerup', 'pointercancel', 'pointerleave']) swap.addEventListener(type, () => clearTimeout(hold));
  swap.addEventListener('contextmenu', (e) => e.preventDefault());
  swap.addEventListener('click', () => {
    if (held) held = false;
    else setMapBig(!isMapBig());
  });
  swap.addEventListener('wheel', (e) => {
    e.preventDefault();
    if (!isMapBig()) zoom(Math.exp(e.deltaY * 0.0015));
  }, { passive: false });
  $('#map-3d-closer').addEventListener('click', () => zoom(1 / 1.3));
  $('#map-3d-wider').addEventListener('click', () => zoom(1.3));
}
