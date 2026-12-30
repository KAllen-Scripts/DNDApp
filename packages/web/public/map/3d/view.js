/**
 * The 3D view of the map on screen (docs/spec/map-3d.md): entering and leaving, and the loop that
 * keeps it the same as the 2D map (state.current). Players look out of their token's eyes; the DM
 * flies. It only displays: what's seen and where tokens are comes from the same rules and the same
 * server view as the 2D map.
 */
import { api, fileUrl } from '../../page/api.js';
import { $ } from '../../page/dom.js';
import { eyesOf, feetPerPx, knownDoors, doorKey, sceneNumbers } from '/shared/map-3d.js';
import { eyeOf, groundAt, sightPolygon } from '/shared/map.js';
import { base, state } from '../state.js';
import { tokenPicture } from '../map.js';
import { viewer } from '../view-as.js';
import { canOpen3d, renderOpen3d } from './open.js';
import { createDrawing } from './scene.js';
import { createFog } from './fog.js';
import { createLook } from './look.js';
import { createTokens } from './tokens.js';
import { follow, initMinimap, isMapBig, rememberMap, restoreMap, setMapBig } from './minimap.js';
import { isDark } from './sky.js';
import { startMap3d } from './module.js';

const SLOW_MS = 40; // a frame longer than this, for a while, steps the picture's sharpness down
const PICTURES_EVERY = 500; // ms between looks for token pictures that have arrived

let module3d = null; // the loaded module, kept for next time
let open = null; // what's open: { draw, fog, tokens, look, view, ... }
let wired = false;

const isPhone = () => document.documentElement.hasAttribute('data-phone') || matchMedia('(pointer: coarse)').matches;
const note = (text) => {
  $('#map-3d-note').textContent = text;
  $('#map-3d-note').hidden = !text;
};

/** Say why there's no 3D, where the person is looking. */
function say(text) {
  const el = $('#map-status');
  el.textContent = text;
  el.classList.add('error');
}

/** What the shapes are built from: when none of it changed, a new version of the map (a token moved) keeps them. */
const shapesKey = (map) => JSON.stringify([map.image_key, map.image, map.grid, map.scale, map.walls, map.doors, map.raised, map.roofs, map.climbs, map.ceiling, map.wall_height]);

export async function enter() {
  if (open || !canOpen3d()) return;
  if (!wired) {
    wired = true;
    initMinimap();
    $('#map-3d-leave').addEventListener('click', () => leave());
    document.addEventListener('keydown', (e) => {
      if (e.key !== 'Escape' || !open || e.defaultPrevented || $('#tab-map').hidden || state.targeting) return;
      if (document.querySelector('dialog[open]') || e.target.closest?.('input, select, textarea')) return;
      e.preventDefault(); // out of 3D first, then out of full screen
      leave();
    }, { capture: true });
  }
  const panel = $('#tab-map');
  rememberMap();
  panel.classList.add('in-3d');
  $('#map-3d').hidden = false;
  $('#map-3d-mini').hidden = false;
  setMapBig(false);
  note('Building the 3D view…');
  const mine = {};
  open = mine;
  renderOpen3d();
  try {
    module3d ??= startMap3d();
    const map3d = await module3d.catch((err) => {
      module3d = null; // try again next time
      throw err;
    });
    if (open !== mine) return;
    // A canvas that has drawn once can't be used by the next view, so each gets its own.
    const canvas = $('#map-3d-canvas').cloneNode();
    $('#map-3d-canvas').replaceWith(canvas);
    mine.small = isPhone();
    try {
      mine.draw = createDrawing(canvas, { small: mine.small, onChange: () => { mine.dirty = true; } });
    } catch {
      return leave("This device can't show the map in 3D (it has no WebGL 2). The 2D map works as always.");
    }
    canvas.addEventListener('webglcontextlost', (e) => {
      e.preventDefault();
      if (open === mine) leave('The 3D view stopped: this device ran out of room for it. Press 3D to try again.');
    });
    Object.assign(mine, { canvas, map3d, view: { x: 0, y: 6, z: 0, yaw: 0, pitch: 0 }, doors: new Map(), pixels: Math.min(devicePixelRatio || 1, mine.small ? 1.25 : 1.5), slow: 0 });
    mine.fog = createFog(map3d, mine.draw);
    mine.tokens = createTokens(mine.draw, { pictureOf: tokenPicture, onChange: () => { mine.arrived = true; } });
    mine.look = createLook(canvas, mine.view, { flies: () => state.canEdit, active: () => open === mine && !panel.hidden, onChange: () => { mine.dirty = true; } });
    await load(mine);
    if (open !== mine) return;
    note('');
    mine.frame = requestAnimationFrame(loop);
  } catch (err) {
    if (open === mine) leave(`The 3D view didn't open: ${err.message}`);
  }
}

/** Back to the 2D map; `why` when something made it close. */
export function leave(why = '') {
  if (!open) return;
  const was = open;
  open = null;
  cancelAnimationFrame(was.frame);
  was.look?.stop();
  was.tokens?.dispose();
  was.draw?.dispose();
  if (was.floorUrl) URL.revokeObjectURL(was.floorUrl);
  $('#tab-map').classList.remove('in-3d', 'map-big');
  $('#map-3d').hidden = true;
  $('#map-3d-mini').hidden = true;
  note('');
  renderOpen3d();
  restoreMap();
  if (why) say(why);
}

/** Everything about the map on screen, from nothing: its scene, shapes, pictures, fog and where to stand. */
async function load(mine) {
  const map = state.current;
  mine.loading = true;
  Object.assign(mine, { id: map.id, who: viewer(), dm: state.canEdit });
  $('#map-3d-pad').hidden = !mine.dm;
  mine.doors.clear();
  try {
    await shapes(mine, map);
  } finally {
    mine.loading = false;
  }
  if (open !== mine || state.current?.id !== mine.id) return;
  const now = state.current; // it may have changed meanwhile
  if (!canOpen3d(now)) return leave();
  follows(mine, now);
  stand(mine, now);
  const wrong = mine.dm ? null : mine.fog.problem(eyesOf(now, mine.who, state.selected));
  if (wrong) leave(wrong);
}

/** The scene list for this map as it is now, its shapes, and (when it changed) its ground and what stands on it. */
async function shapes(mine, map) {
  mine.key = shapesKey(map);
  const as = state.viewAs ? `?as=${state.viewAs.id}` : '';
  const scene = await api('GET', `${base()}/${map.id}/scene${as}`);
  if (open !== mine || state.current?.id !== map.id) return;
  mine.scene = scene;
  build(mine, map);
  const k = feetPerPx(map);
  mine.draw.setSize(map.image.width * k, map.image.height * k);
  mine.draw.setSky(map, scene.mood, { dm: mine.dm });
  mine.fog.updatePits(map);
  const thingsKey = JSON.stringify([map.id, scene.things, map.raised, map.scale, map.image_key]);
  if (mine.thingsKey !== thingsKey) {
    mine.thingsKey = thingsKey;
    mine.draw.setThings(map, scene.things, $('#map-image'));
  }
  const floorKey = [map.id, scene.floor ?? map.image_key].join();
  if (mine.floorKey !== floorKey) {
    mine.floorKey = floorKey;
    const path = scene.floor ? `floor?v=${scene.floor}&size=${mine.small ? 2048 : 4096}` : `image?v=${encodeURIComponent(map.image_key)}`;
    // The room is there at once; its floor's picture comes when it's drawn.
    fileUrl(`${base()}/${map.id}/${path}`).then((url) => {
      if (open !== mine || mine.floorKey !== floorKey) return URL.revokeObjectURL(url);
      if (mine.floorUrl) URL.revokeObjectURL(mine.floorUrl);
      mine.floorUrl = url;
      mine.draw.setFloor(url);
      return null;
    }).catch((err) => say(`The floor's picture didn't load: ${err.message}`));
  }
}

/** The triangles, with a way through every door this viewer knows of. */
function build(mine, map) {
  const { numbers, doors } = sceneNumbers(map, mine.scene, { found: knownDoors(map) });
  mine.draw.setShapes(mine.map3d.buildShapes(numbers), doors);
  mine.dirty = true;
}

/** What changes as people play: the fog, the lights, the doors and the tokens. */
function follows(mine, map) {
  mine.map = map;
  // An ordinary door out of sight stays as it was last seen (shut, if never).
  for (const d of knownDoors(map)) mine.doors.set(doorKey(d), !!d.open);
  mine.fog.update(map, mine.dm ? null : mine.who);
  standing(mine, map);
  mine.dirty = true;
}

function standing(mine, map) {
  const me = mine.dm ? null : eyesOf(map, mine.who, state.selected);
  const dark = isDark(map);
  mine.tokens.update(map, { me: me?.id, seen: mine.fog.at, light: () => (dark && !mine.dm ? 0.7 : 0.95), through: !mine.dm });
  mine.pictures = [...state.tokenPictures.values()].filter(Boolean).length;
}

/** Where the viewer's eyes are now, in feet. */
function eyes(mine, map) {
  const t = eyesOf(map, mine.who, state.selected);
  if (!t) return null;
  const k = feetPerPx(map);
  const e = eyeOf(map, t);
  return { x: e.x * k, y: e.z, z: e.y * k };
}

/** Arrive: a player in their token, looking the way they can see furthest; the DM at the token they picked, or over the map. */
function stand(mine, map) {
  const k = feetPerPx(map);
  const { view } = mine;
  const at = mine.dm ? map.tokens.find((t) => t.id === state.selected) : eyesOf(map, mine.who, state.selected);
  if (!at) {
    const deep = map.image.height * k;
    Object.assign(view, { x: (map.image.width * k) / 2, z: deep * 0.95, y: Math.min(map.ceiling ? map.ceiling - 1 : Infinity, Math.max(20, deep * 0.35)), yaw: 0, pitch: map.ceiling ? -0.1 : -0.55 });
    return;
  }
  const e = eyeOf(map, at);
  const far = sightPolygon(map, at).reduce((best, [x, y]) => {
    const d = Math.hypot(x - at.x, y - at.y);
    return d > best.d ? { d, x, y } : best;
  }, { d: 0, x: at.x, y: at.y - 1 });
  Object.assign(view, { x: e.x * k, y: e.z, z: e.y * k, yaw: Math.atan2(far.x - at.x, at.y - far.y), pitch: -0.08 });
}

/** Go along with the 2D map: another map, another viewer, or something on it changed. False when the view closed. */
function keepUp(mine) {
  const map = state.current;
  if (mine.loading) return true;
  if (!map || 'browse' in document.documentElement.dataset || state.editing || !canOpen3d(map)) {
    leave();
    return false;
  }
  if (map.id !== mine.id || viewer() !== mine.who || state.canEdit !== mine.dm) {
    note('Building the 3D view…');
    load(mine).then(() => { if (open === mine) note(''); }, (err) => { if (open === mine) leave(`The 3D view didn't open: ${err.message}`); });
    return true;
  }
  if (map === mine.map) return true;
  if (shapesKey(map) !== mine.key) {
    // Built at once from what's known (a door opened, a secret one was found), and again if the server's list is different.
    build(mine, map);
    shapes(mine, map).catch((err) => say(err.message));
  }
  follows(mine, map);
  mine.draw.setSky(map, mine.scene.mood, { dm: mine.dm });
  return true;
}

/** Step the picture's sharpness down when frames stay slow, so an old phone keeps up. */
function pace(mine, ms) {
  if (ms > 250) return; // the tab was away
  mine.slow = Math.max(0, mine.slow + (ms > SLOW_MS ? 1 : -1));
  if (mine.slow < 20 || mine.pixels <= 0.5) return;
  mine.pixels = Math.max(0.5, mine.pixels * 0.8);
  mine.slow = 0;
  mine.width = 0; // resize
}

function loop(now) {
  const mine = open;
  if (!mine) return;
  mine.frame = requestAnimationFrame(loop);
  const ms = now - (mine.last ?? now);
  mine.last = now;
  if ($('#tab-map').hidden || !keepUp(mine) || mine.loading || !mine.map) return;
  const seconds = Math.min(0.1, ms / 1000);
  const { draw, view, canvas, map } = mine;
  let moving = mine.look.step(seconds);
  if (mine.dm) {
    const k = feetPerPx(map);
    const floor = groundAt(map, view.x / k, view.z / k) + 1;
    const [w, d] = [map.image.width * k, map.image.height * k];
    view.x = Math.min(w * 1.5, Math.max(-w * 0.5, view.x));
    view.z = Math.min(d * 1.5, Math.max(-d * 0.5, view.z));
    view.y = Math.min(500, Math.max(floor, view.y));
  } else {
    // The token moved: glide there, or be there at once when it's far (a stair, a teleport).
    const to = eyes(mine, map);
    const far = Math.hypot(to.x - view.x, to.y - view.y, to.z - view.z);
    if (far > 0.01) {
      const part = far > 60 ? 1 : 1 - Math.exp(-6 * seconds);
      for (const c of ['x', 'y', 'z']) view[c] = far < 0.05 ? to[c] : view[c] + (to[c] - view[c]) * part;
      moving = true;
    }
  }
  if (draw.swing((key) => !!mine.doors.get(key), mine.swung ? seconds : Infinity)) moving = true;
  mine.swung = true;
  if (now - (mine.looked ?? 0) > PICTURES_EVERY) {
    mine.looked = now;
    if ([...state.tokenPictures.values()].filter(Boolean).length !== mine.pictures || state.selected !== mine.picked || mine.arrived) {
      mine.arrived = false;
      mine.picked = state.selected;
      standing(mine, map);
      mine.dirty = true;
    }
  }
  const [width, height] = [canvas.clientWidth, canvas.clientHeight];
  if (width && height && (width !== mine.width || height !== mine.height)) {
    Object.assign(mine, { width, height });
    draw.resize(width, height, mine.pixels);
    mine.dirty = true;
  }
  if (moving || mine.dirty) {
    mine.dirty = false;
    draw.camera.position.set(view.x, view.y, view.z);
    draw.camera.rotation.set(view.pitch, -view.yaw, 0);
    mine.tokens.face(draw.camera);
    draw.render();
    if (mine.drew) pace(mine, ms);
    mine.drew = true;
  } else mine.drew = false; // a still view isn't drawn again
  const k = feetPerPx(map);
  follow(map, { x: view.x / k, y: view.z / k }, view.yaw, now);
}

/** What's open, for tests and for looking into problems from the browser's console. */
export const inside = () => open;
export { isMapBig };
