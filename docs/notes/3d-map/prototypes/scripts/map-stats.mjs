// Generate creator maps from seeds (the repo's own generators) and count what's in them.
import { GENERATORS, generateDesign } from '../../../../../packages/shared/src/map-generate.js';
import { ASSETS, designToMap, designCell, normalizeDesign, wallPoints } from '../../../../../packages/shared/src/map-design.js';
import fs from 'node:fs';

const kinds = Object.keys(GENERATORS);
const rows = [];
const assetUse = {};
const out = {};
for (const kind of kinds) {
  for (const size of ['default', 'max']) {
    const opts = size === 'max' ? { cols: 60, rows: 60, seed: 7 } : { seed: 7 };
    const t0 = performance.now();
    const d = normalizeDesign(generateDesign(kind, opts));
    const genMs = performance.now() - t0;
    const cell = designCell(d);
    const m = designToMap(d, cell);
    const byType = {};
    let len = 0, arcs = 0, pieces = 0;
    for (const w of d.walls) {
      byType[w.type] = (byType[w.type] ?? 0) + 1;
      const pts = wallPoints(w);
      pieces += pts.length - 1;
      if (w.arc) arcs++;
      for (let i = 1; i < pts.length; i++) len += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
    }
    const layers = [0, 0, 0];
    for (const a of d.assets) {
      const def = ASSETS[a.a];
      layers[a.layer ?? def?.layer ?? 1]++;
      assetUse[a.a] = (assetUse[a.a] ?? 0) + 1;
    }
    const heights = new Set(d.heights.flat());
    const blockingAssets = d.assets.filter((a) => a.blocks !== 'none').length;
    const row = {
      kind, size: `${d.cols}x${d.rows}`, cell, walls: d.walls.length, wall_pieces: pieces, wall_len_sq: Math.round(len), arcs,
      ...Object.fromEntries(['wall', 'low', 'door', 'secret', 'window', 'arch'].map((t) => [t, byType[t] ?? 0])),
      assets: d.assets.length, layer0: layers[0], layer1: layers[1], layer2: layers[2], blocking_assets: blockingAssets,
      map_walls: m.walls.length, lights: m.lights.length, raised: m.raised.length, roofs: m.roofs.length, climbs: m.climbs.length, links: m.links.length,
      heights: [...heights].sort((a, b) => a - b).join('/'), paths: d.paths.length, gen_ms: Math.round(genMs),
      json_kb: Math.round(JSON.stringify(d).length / 1024), map_json_kb: Math.round(JSON.stringify(m).length / 1024),
    };
    rows.push(row);
    out[`${kind}-${size}`] = d;
  }
}
fs.mkdirSync(new URL('../out/', import.meta.url), { recursive: true });
fs.writeFileSync(new URL('../out/designs.json', import.meta.url).pathname.replace(/^\/(\w:)/, '$1'), JSON.stringify(out));
const cols = Object.keys(rows[0]);
console.log(cols.join('\t'));
for (const r of rows) console.log(cols.map((c) => r[c]).join('\t'));
const used = Object.entries(assetUse).sort((a, b) => b[1] - a[1]);
console.log('\ndistinct asset keys used across all generated maps:', used.length, 'of', Object.keys(ASSETS).length);
console.log(used.slice(0, 60).map(([k, n]) => `${k}:${n}`).join(' '));
