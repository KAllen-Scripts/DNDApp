/**
 * How the map looks in play: lights drawn as light instead of rings
 * (owner, 2026-11-28: "Showing these things in a natural way"). Under the
 * fog, over the picture, three canvases the size of the map, each blended
 * with what's under it:
 *
 * - darkness (multiply): with Darkness on, the map is night-dark; each light
 *   lifts it, fully in its bright light, partly in its dim light (as 5e
 *   has it), fading out at its edge, cut off by walls; a player's darkvision
 *   lifts it part way.
 * - grey (saturation): what only darkvision shows is seen in shades of grey.
 * - glow (screen): each light's warm glow, stronger at night; fires flicker.
 *
 * Height shadows and roofs are drawn here too (shadows.js). Only the page's
 * picture of the map changes: who sees what is still the server's and the
 * fog's business. How much of it shows is the Look dialog's "Lights and
 * shadows" (`data-map-lights`: moving, still or plain), kept per browser.
 */
import { $ } from '../page/dom.js';
import { isPinMap, lightPolygons, ownToken, pxPerUnit, sightPolygon } from '/shared/map.js';
import { state } from './state.js';
import { viewer } from './view-as.js';
import { drawShadows } from './shadows.js';

// The canvases are at most this many pixels along their long side (phones refuse much bigger canvases).
const MAX_PX = 2048;
const NIGHT = [30, 36, 64]; // what the dark multiplies the map by: a deep blue night
const NIGHT_DM = [118, 126, 158]; // the DM sees the night, but can still see the whole map
const DIM = [204, 192, 172]; // dim light: about three quarters as bright, a little warm
const DARKVISION = [196, 198, 210]; // darkvision sees darkness as dim light (in grey: the grey canvas)
const GLOW = { night: 0.55, day: 0.16 };
const FLICKER_MS = 90;

/** moving, still or plain (the Look dialog); moving is still when the device asks for less motion. */
export function lightsStyle() {
  const chosen = document.documentElement.dataset.mapLights || 'moving';
  if (chosen === 'moving' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return 'still';
  return chosen;
}

/** Size a canvas to the map (scaled down to MAX_PX) and give back its context, drawing in the map's pixels. */
export function fitCanvas(canvas, image, pad = 0) {
  const k = Math.min(1, MAX_PX / (Math.max(image.width, image.height) + 2 * pad));
  const w = Math.max(1, Math.round((image.width + 2 * pad) * k));
  const h = Math.max(1, Math.round((image.height + 2 * pad) * k));
  if (canvas.width !== w) canvas.width = w;
  if (canvas.height !== h) canvas.height = h;
  const g = canvas.getContext('2d');
  if (!g) return null;
  g.setTransform(1, 0, 0, 1, 0, 0);
  g.globalCompositeOperation = 'source-over';
  g.globalAlpha = 1;
  g.clearRect(0, 0, w, h);
  g.setTransform(k, 0, 0, k, pad * k, pad * k);
  return g;
}

const rgb = ([r, g, b], a = 1) => `rgba(${r},${g},${b},${a})`;
const mix = (a, b, t) => a.map((v, i) => Math.round(v + (b[i] - v) * t));
const polygonPath = (points) => {
  const p = new Path2D();
  points.forEach(([x, y], i) => (i ? p.lineTo(x, y) : p.moveTo(x, y)));
  p.closePath();
  return p;
};

/** The player's own tokens with darkvision, and what it reaches. */
function darkvisionAreas(map) {
  if (state.canEdit) return [];
  const k = pxPerUnit(map);
  return map.tokens
    .filter((t) => ownToken(t, viewer()) && t.darkvision > 0)
    .map((t) => ({ x: t.x, y: t.y, r: t.darkvision * k, points: sightPolygon(map, t, t.darkvision * k) }))
    .filter((a) => a.points.length >= 3);
}

let last = null; // what was drawn last time, to skip drawing the same again
let glows = []; // each light's glow, drawn once, for the flicker to redraw cheaply
let flickerTimer = 0;

/**
 * Draw the map's lighting for this screen. `view` is the map as the fog
 * sees it (a player's token where it's being dragged), so darkvision
 * follows the drag.
 */
export function renderLighting(view = state.current) {
  const map = state.current;
  const canvases = ['#map-dark', '#map-grey', '#map-glow', '#map-shade'].map((s) => $(s));
  const style = lightsStyle();
  const off = !map || style === 'plain' || state.editing || isPinMap(map);
  if (off) {
    for (const c of canvases) c.hidden = true;
    stopFlicker();
    last = null;
    return;
  }
  const dark = !!(map.fog?.enabled && map.fog.sight && map.fog.dark);
  const sight = !state.canEdit && map.fog?.enabled && map.fog.sight;
  const vision = dark && sight ? darkvisionAreas(view) : [];
  // Lights only change with the map; darkvision follows a dragged token.
  const key = [style, dark, vision.map((v) => `${v.x},${v.y},${v.r}`).join(';')].join('|');
  if (last && last.map === map && last.key === key) return;
  last = { map, key };
  const lights = lightPolygons(map);
  const k = pxPerUnit(map);
  drawDark($('#map-dark'), map, lights, vision, dark, k);
  drawGrey($('#map-grey'), map, lights, vision, k);
  drawGlows($('#map-glow'), map, lights, dark, k, style);
  drawShadows($('#map-shade'), map);
}

/** Night: the map darkened, lifted where light falls and where darkvision reaches. */
function drawDark(canvas, map, lights, vision, dark, k) {
  canvas.hidden = !dark;
  if (!dark) return;
  const g = fitCanvas(canvas, map.image);
  if (!g) return;
  const night = state.canEdit ? NIGHT_DM : NIGHT;
  g.fillStyle = rgb(night);
  g.fillRect(0, 0, map.image.width, map.image.height);
  // Each light (or darkvision) only ever lifts the dark: where two overlap, the brighter wins.
  g.globalCompositeOperation = 'lighten';
  for (const v of vision) {
    const gr = g.createRadialGradient(v.x, v.y, 0, v.x, v.y, v.r);
    gr.addColorStop(0, rgb(DARKVISION));
    gr.addColorStop(0.85, rgb(DARKVISION));
    gr.addColorStop(1, rgb(night));
    g.save();
    g.clip(polygonPath(v.points));
    g.fillStyle = gr;
    g.fillRect(v.x - v.r, v.y - v.r, v.r * 2, v.r * 2);
    g.restore();
  }
  for (const l of lights) {
    const r = (l.bright + l.dim) * k;
    if (!(r > 0)) continue;
    // Light bleeds a little round corners and past walls (soft, a third of its reach, faint), so a lit
    // room's doorway glows instead of stopping dead. Only the look: who sees what is still the fog's.
    const bleed = g.createRadialGradient(l.x, l.y, 0, l.x, l.y, r * 0.6);
    bleed.addColorStop(0, rgb(mix(night, DIM, 0.45)));
    bleed.addColorStop(1, rgb(night));
    g.fillStyle = bleed;
    g.fillRect(l.x - r, l.y - r, r * 2, r * 2);
    const b = l.bright / (l.bright + l.dim);
    const gr = g.createRadialGradient(l.x, l.y, 0, l.x, l.y, r);
    gr.addColorStop(0, 'rgb(255,255,255)');
    if (b > 0) gr.addColorStop(Math.min(0.97, b * 0.85), 'rgb(255,255,255)');
    gr.addColorStop(Math.min(0.98, Math.max(b, 0.02)), rgb(DIM));
    gr.addColorStop(1, rgb(night));
    g.save();
    g.clip(polygonPath(l.points));
    g.fillStyle = gr;
    g.fillRect(l.x - r, l.y - r, r * 2, r * 2);
    g.restore();
  }
}

/** Darkvision sees in shades of grey: grey where only darkvision reaches, colour back where light falls. */
function drawGrey(canvas, map, lights, vision, k) {
  canvas.hidden = !vision.length;
  if (!vision.length) return;
  const g = fitCanvas(canvas, map.image);
  if (!g) return;
  for (const v of vision) {
    const gr = g.createRadialGradient(v.x, v.y, 0, v.x, v.y, v.r);
    gr.addColorStop(0, 'rgba(128,128,128,1)');
    gr.addColorStop(0.85, 'rgba(128,128,128,0.9)');
    gr.addColorStop(1, 'rgba(128,128,128,0)');
    g.save();
    g.clip(polygonPath(v.points));
    g.fillStyle = gr;
    g.fillRect(v.x - v.r, v.y - v.r, v.r * 2, v.r * 2);
    g.restore();
  }
  g.globalCompositeOperation = 'destination-out';
  for (const l of lights) {
    const r = (l.bright + l.dim) * k;
    if (!(r > 0)) continue;
    const gr = g.createRadialGradient(l.x, l.y, 0, l.x, l.y, r);
    gr.addColorStop(0, 'rgba(0,0,0,1)');
    gr.addColorStop(Math.max(0.05, l.bright / (l.bright + l.dim)), 'rgba(0,0,0,0.9)');
    gr.addColorStop(1, 'rgba(0,0,0,0)');
    g.save();
    g.clip(polygonPath(l.points));
    g.fillStyle = gr;
    g.fillRect(l.x - r, l.y - r, r * 2, r * 2);
    g.restore();
  }
}

/**
 * Each light's glow, warm and fading out, cut off by walls: drawn once into
 * its own small canvas, then put on the map (again and again, a little
 * brighter or dimmer each time, when fires flicker).
 */
function drawGlows(canvas, map, lights, dark, k, style) {
  stopFlicker();
  canvas.hidden = !lights.length;
  if (!lights.length) return;
  const strength = dark ? GLOW.night : GLOW.day;
  const scale = Math.min(1, MAX_PX / Math.max(map.image.width, map.image.height));
  glows = lights.map((l, i) => {
    const r = (l.bright + l.dim) * k;
    const size = Math.max(1, Math.ceil(r * 2 * scale));
    const sprite = document.createElement('canvas');
    sprite.width = size;
    sprite.height = size;
    const s = sprite.getContext('2d');
    if (s && r > 0) {
      s.setTransform(scale, 0, 0, scale, (r - l.x) * scale, (r - l.y) * scale);
      s.clip(polygonPath(l.points));
      const gr = s.createRadialGradient(l.x, l.y, 0, l.x, l.y, r);
      gr.addColorStop(0, `rgba(255,214,140,${strength})`);
      gr.addColorStop(0.3, `rgba(255,180,80,${strength * 0.6})`);
      gr.addColorStop(0.7, `rgba(255,150,50,${strength * 0.18})`);
      gr.addColorStop(1, 'rgba(255,140,40,0)');
      s.fillStyle = gr;
      s.fillRect(l.x - r, l.y - r, r * 2, r * 2);
    }
    // Each light flickers to its own rhythm.
    return { x: l.x - r, y: l.y - r, size: r * 2, sprite, phase: i * 1.7 + (l.x % 13), speed: 0.8 + ((l.y * 7) % 5) / 10 };
  });
  const g = fitCanvas(canvas, map.image);
  if (!g) return;
  paintGlows(g, map, 0);
  if (style === 'moving') startFlicker(canvas, map);
}

/** Put the glows on the map; `t` (seconds) moves the flicker on. */
function paintGlows(g, map, t) {
  for (const l of glows) {
    // Two slow waves and a quick one: a fire, not a strobe.
    const flicker = t ? 0.86 + 0.08 * Math.sin(t * 2.1 * l.speed + l.phase) + 0.05 * Math.sin(t * 5.3 * l.speed + l.phase * 2) + 0.03 * Math.sin(t * 13 + l.phase * 3) : 1;
    const grow = t ? 1 + 0.015 * Math.sin(t * 3.7 * l.speed + l.phase) : 1;
    g.globalAlpha = Math.max(0, Math.min(1, flicker));
    const size = l.size * grow;
    g.drawImage(l.sprite, l.x - (size - l.size) / 2, l.y - (size - l.size) / 2, size, size);
  }
  g.globalAlpha = 1;
}

function startFlicker(canvas, map) {
  const tick = () => {
    flickerTimer = 0;
    if (state.current !== map || canvas.hidden) return;
    // Nothing to see: the Map tab hidden or the page in the background. Look again in a while.
    if (!document.hidden && !$('#tab-map').hidden) {
      const g = fitCanvas(canvas, map.image);
      if (g) paintGlows(g, map, performance.now() / 1000);
    }
    flickerTimer = setTimeout(() => (typeof requestAnimationFrame === 'function' ? requestAnimationFrame(tick) : tick()), FLICKER_MS);
  };
  flickerTimer = setTimeout(tick, FLICKER_MS);
}

function stopFlicker() {
  if (flickerTimer) clearTimeout(flickerTimer);
  flickerTimer = 0;
}

/** Draw it all again (the Look dialog changed, or a map came back). */
export function redrawLighting() {
  last = null;
  renderLighting();
}

export function initLighting() {
  window.addEventListener('dndlook', () => {
    if (state.current) {
      redrawLighting();
      import('./roofs.js').then(({ redrawRoofs }) => state.current && redrawRoofs());
      import('./weather.js').then(({ renderWeather }) => state.current && renderWeather());
      import('./fog.js').then(({ renderFog }) => state.current && renderFog());
    }
  });
}
