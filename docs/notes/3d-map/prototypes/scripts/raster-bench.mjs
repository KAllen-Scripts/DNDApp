// The same fog rasteriser in WASM (map3d.wasm) and in plain JavaScript, on the player's real fog
// shapes (playerFogMask from the repo's shared rules) for a generated dungeon in the dark, from 20
// places. Checks the two give the same texture and times them.  node scripts/raster-bench.mjs
import fs from 'node:fs';
import { generateDesign } from '../../../../../packages/shared/src/map-generate.js';
import { normalizeDesign, designToMap, designCell } from '../../../../../packages/shared/src/map-design.js';
import { playerFogMask } from '../../../../../packages/shared/src/map.js';

const FILL = { cover: 0, dim: 96, glimpse: 160, clear: 255 };
function flatten_mask(mask) {
  const out = [mask.length];
  for (const s of mask) {
    const v = FILL[s.fill] ?? 0;
    if (s.rings) { out.push(2, v, s.rings.length); for (const r of s.rings) out.push(r.length, ...r.flat()); }
    else if (s.points && s.clip) out.push(3, v, s.points.length, ...s.points.flat(), s.clip.length, ...s.clip.flat());
    else if (s.points) out.push(1, v, s.points.length, ...s.points.flat());
    else out.push(0, v, s.x, s.y, s.w, s.h);
  }
  return new Float32Array(out);
}

// ---- the JavaScript version, line for line the same method as lib.rs fog() ----
function bounds(rings, w, h) {
  let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
  for (const ring of rings) for (const [x, y] of ring) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
  if (x0 > x1) return [0, 0, 0, 0];
  const c = (v, m) => Math.min(Math.max(v, 0) | 0, m);
  return [c(Math.floor(x0), w), c(Math.ceil(x1) + 1, w), c(Math.floor(y0), h), c(Math.ceil(y1) + 1, h)];
}
function fill_rings(buf, w, h, rings) {
  let ymin = Infinity, ymax = -Infinity;
  for (const ring of rings) for (const p of ring) { ymin = Math.min(ymin, p[1]); ymax = Math.max(ymax, p[1]); }
  if (ymin > ymax) return;
  const r0 = Math.min(Math.max(Math.floor(ymin), 0), h), r1 = Math.min(Math.max(Math.ceil(ymax), 0), h);
  const xs = [];
  for (let row = r0; row < r1; row++) {
    const y = row + 0.5;
    xs.length = 0;
    for (const ring of rings) {
      const n = ring.length;
      for (let i = 0; i < n; i++) {
        const a = ring[i], b = ring[(i + 1) % n];
        if ((a[1] > y) !== (b[1] > y)) xs.push(a[0] + (y - a[1]) * (b[0] - a[0]) / (b[1] - a[1]));
      }
    }
    xs.sort((p, q) => p - q);
    for (let k = 0; k + 1 < xs.length; k += 2) {
      const x0 = Math.min(Math.max(Math.ceil(xs[k] - 0.5), 0), w), x1 = Math.min(Math.max(Math.ceil(xs[k + 1] - 0.5), 0), w);
      if (x1 > x0) buf.fill(1, row * w + x0, row * w + x1);
    }
  }
}
function fog_js(d, w, h, sx, sy) {
  let i = 0;
  const f = () => d[i++];
  const tex = new Uint8Array(w * h), cover = new Uint8Array(w * h), clipm = new Uint8Array(w * h);
  const pts = (c) => Array.from({ length: c }, () => [f() * sx, f() * sy]);
  const clear = (buf, b) => { for (let row = b[2]; row < b[3]; row++) buf.fill(0, row * w + b[0], row * w + b[1]); };
  const apply = (b, value) => { for (let row = b[2]; row < b[3]; row++) for (let k = row * w + b[0]; k < row * w + b[1]; k++) if (cover[k]) tex[k] = value; };
  const n = f();
  for (let s = 0; s < n; s++) {
    const kind = f(), value = Math.min(Math.max(f(), 0), 255);
    if (kind === 0) {
      const x = f() * sx, y = f() * sy, rw = f() * sx, rh = f() * sy;
      const x0 = Math.min(Math.max(Math.floor(x), 0), w), x1 = Math.min(Math.max(Math.ceil(x + rw), 0), w);
      const y0 = Math.min(Math.max(Math.floor(y), 0), h), y1 = Math.min(Math.max(Math.ceil(y + rh), 0), h);
      for (let row = y0; row < y1; row++) tex.fill(value, row * w + x0, row * w + x1);
    } else if (kind === 1 || kind === 3) {
      const p = pts(f());
      const b = bounds([p], w, h);
      clear(cover, b);
      fill_rings(cover, w, h, [p]);
      if (kind === 3) {
        const q = pts(f());
        clear(clipm, b);
        fill_rings(clipm, w, h, [q]);
        for (let row = b[2]; row < b[3]; row++) for (let k = row * w + b[0]; k < row * w + b[1]; k++) cover[k] &= clipm[k];
      }
      apply(b, value);
    } else if (kind === 2) {
      const rings = Array.from({ length: f() }, () => pts(f()));
      const b = bounds(rings, w, h);
      clear(cover, b);
      fill_rings(cover, w, h, rings);
      apply(b, value);
    } else break;
  }
  return tex;
}

// ---- the WASM version ----
const { instance } = await WebAssembly.instantiate(fs.readFileSync(new URL('../map3d/map3d.wasm', import.meta.url)));
const x = instance.exports;
function fog_wasm(d, w, h, sx, sy) {
  const p = x.alloc(d.length * 4 + 4);
  new Float32Array(x.memory.buffer, p, d.length).set(d);
  const t = x.fog(p, d.length, w, h, sx, sy);
  const copy = new Uint8Array(x.memory.buffer, t, w * h).slice();
  x.dealloc(p, d.length * 4 + 4);
  return copy;
}

const design = normalizeDesign(generateDesign('dungeon', { seed: 7 }));
const cell = designCell(design);
const m = designToMap(design, cell);
const spots = [];
for (const w of design.walls.filter((q) => q.type === 'door')) {
  const mx = (w.x1 + w.x2) / 2, my = (w.y1 + w.y2) / 2, len = Math.hypot(w.x2 - w.x1, w.y2 - w.y1) || 1;
  const nx = -(w.y2 - w.y1) / len, ny = (w.x2 - w.x1) / len;
  spots.push([(mx + nx * 1.6) * cell, (my + ny * 1.6) * cell], [(mx - nx * 1.6) * cell, (my - ny * 1.6) * cell]);
}
const texW = 1024, texH = Math.round(texW * m.height / m.width), s = texW / m.width;
for (const dark of [false, true]) {
  const inputs = spots.slice(0, 20).map(([tx, ty]) => flatten_mask(playerFogMask({
    image: { width: m.width, height: m.height }, grid: m.grid, scale: m.scale,
    walls: m.walls.map((w) => ({ ...w, kind: w.kind ?? 'wall' })), lights: m.lights, raised: [], roofs: [], climbs: m.climbs, terrain: [],
    tokens: [{ id: 'me', kind: 'pc', user_id: 1, size: 1, x: tx, y: ty, darkvision: dark ? 60 : 0, conditions: [] }],
    fog: { enabled: true, sight: true, map: 'dark', dark, memory: true, shapes: [], explored: [] },
  }, 1)));
  let same = true;
  for (const d of inputs) { const a = fog_js(d, texW, texH, s, s), b = fog_wasm(d, texW, texH, s, s); if (a.some((v, k) => v !== b[k])) same = false; }
  const time = (fn) => { for (const d of inputs) fn(d, texW, texH, s, s); const t0 = performance.now(); for (let r = 0; r < 5; r++) for (const d of inputs) fn(d, texW, texH, s, s); return (performance.now() - t0) / (5 * inputs.length); };
  console.log(`${dark ? 'dark' : 'day '}: ${inputs.length} places, ${texW}x${texH} texture, same result: ${same}, JS ${time(fog_js).toFixed(2)} ms, WASM ${time(fog_wasm).toFixed(2)} ms a fog update`);
}
