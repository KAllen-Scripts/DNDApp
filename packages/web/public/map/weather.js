/**
 * Weather and water in play (gaps list, 2026-12-01): rain, snow or mist over the whole map (the DM's
 * Weather in Fog & sight, `map.weather`), and ripples on water (difficult terrain marked as water).
 * One canvas under the fog, so players only see it where they see the map. Looks only: Look's
 * "Lights and shadows" set to still draws one frame, plain draws none; it moves only while the
 * Map tab is on screen.
 */
import { $ } from '../page/dom.js';
import { state } from './state.js';
import { fitCanvas, lightsStyle } from './lighting.js';
import { isPinMap } from '/shared/map.js';

const FRAME_MS = 50;
let timer = 0;
let drawn = null; // { map, key }
let drops = [];

/** How many particles for a map this size (fewer on a small one). */
const countFor = (map, per) => Math.min(900, Math.max(60, Math.round((map.image.width * map.image.height) / per)));

/** Seeded so the same map looks the same each time it's drawn still. */
function seeded(n) {
  let s = n;
  return () => ((s = (s * 16807) % 2147483647) / 2147483647);
}

const polygonPath = (points) => {
  const p = new Path2D();
  points.forEach(([x, y], i) => (i ? p.lineTo(x, y) : p.moveTo(x, y)));
  p.closePath();
  return p;
};

/** Draw the weather and water for the map on screen (called on every map render). */
export function renderWeather() {
  const map = state.current;
  const canvas = $('#map-weather-canvas');
  if (!canvas) return;
  const style = lightsStyle();
  const weather = map?.weather ?? 'none';
  const water = (map?.terrain ?? []).filter((a) => a.water);
  const off = !map || style === 'plain' || state.editing || isPinMap(map) || (weather === 'none' && !water.length);
  if (off) {
    canvas.hidden = true;
    stop();
    drawn = null;
    return;
  }
  canvas.hidden = false;
  const key = [style, weather, water.map((a) => a.id).join(',')].join('|');
  if (drawn?.map === map && drawn.key === key) return;
  drawn = { map, key };
  const rnd = seeded(7);
  const n = weather === 'snow' ? countFor(map, 2500) : weather === 'rain' ? countFor(map, 1800) : weather === 'mist' ? 14 : 0;
  drops = Array.from({ length: n }, () => ({ x: rnd() * map.image.width, y: rnd() * map.image.height, s: 0.6 + rnd() * 0.8, p: rnd() * 6.28 }));
  stop();
  paint(map, weather, water, style === 'moving' ? performance.now() / 1000 : 0);
  if (style === 'moving') {
    const tick = () => {
      timer = 0;
      if (state.current !== map || canvas.hidden) return;
      if (!document.hidden && !$('#tab-map').hidden) paint(map, weather, water, performance.now() / 1000);
      timer = setTimeout(() => (typeof requestAnimationFrame === 'function' ? requestAnimationFrame(tick) : tick()), FRAME_MS);
    };
    timer = setTimeout(tick, FRAME_MS);
  }
}

function stop() {
  if (timer) clearTimeout(timer);
  timer = 0;
}

/** One frame at time `t` (seconds; 0 for a still picture). */
function paint(map, weather, water, t) {
  const g = fitCanvas($('#map-weather-canvas'), map.image);
  if (!g) return;
  const { width: W, height: H } = map.image;
  const sq = map.grid?.size || 70;
  // Water: soft light lines drifting across it.
  for (const a of water) {
    g.save();
    g.clip(polygonPath(a.points));
    g.strokeStyle = 'rgba(220,240,255,0.22)';
    g.lineWidth = Math.max(1, sq / 25);
    const ys = a.points.map((p) => p[1]);
    const xs = a.points.map((p) => p[0]);
    const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
    for (let y = y0 + ((t * sq * 0.15) % (sq / 2)); y < y1; y += sq / 2) {
      g.beginPath();
      for (let x = x0; x <= x1; x += sq / 6) {
        const wave = Math.sin(x / sq * 2.4 + t * 1.3 + y / sq) * sq * 0.06;
        if (x === x0) g.moveTo(x, y + wave);
        else g.lineTo(x, y + wave);
      }
      g.stroke();
    }
    g.restore();
  }
  if (weather === 'rain') {
    g.strokeStyle = 'rgba(200,215,235,0.45)';
    g.lineWidth = Math.max(1, sq / 40);
    g.beginPath();
    for (const d of drops) {
      const y = (d.y + t * sq * 9 * d.s) % H;
      const x = (d.x + t * sq * 1.5 * d.s) % W;
      g.moveTo(x, y);
      g.lineTo(x - sq * 0.08 * d.s, y - sq * 0.45 * d.s);
    }
    g.stroke();
    g.fillStyle = 'rgba(40,50,70,0.12)';
    g.fillRect(0, 0, W, H);
  } else if (weather === 'snow') {
    g.fillStyle = 'rgba(255,255,255,0.8)';
    for (const d of drops) {
      const y = (d.y + t * sq * 0.9 * d.s) % H;
      const x = (d.x + Math.sin(t * 0.8 + d.p) * sq * 0.4 + W) % W;
      g.beginPath();
      g.arc(x, y, sq * 0.05 * d.s, 0, Math.PI * 2);
      g.fill();
    }
  } else if (weather === 'mist') {
    for (const d of drops) {
      const x = (d.x + t * sq * 0.25 * d.s) % (W + sq * 8) - sq * 4;
      const r = sq * (3 + d.s * 4);
      const gr = g.createRadialGradient(x, d.y, 0, x, d.y, r);
      gr.addColorStop(0, 'rgba(225,230,235,0.32)');
      gr.addColorStop(1, 'rgba(225,230,235,0)');
      g.fillStyle = gr;
      g.fillRect(x - r, d.y - r, r * 2, r * 2);
    }
  }
}
