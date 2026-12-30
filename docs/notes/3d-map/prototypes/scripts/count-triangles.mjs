// Load the map3d WASM in Node (as tests would), build every generated map's scene, count triangles,
// draw calls and time, and write the stats.
import fs from 'node:fs';
import { sceneInput } from './scene-input.mjs';
import { ASSETS } from '../../../../../packages/shared/src/map-design.js';

const wasm = fs.readFileSync(process.argv[2] ?? new URL('../map3d/map3d.wasm', import.meta.url));
const t0 = performance.now();
const { instance } = await WebAssembly.instantiate(wasm, {});
const loadMs = performance.now() - t0;
const x = instance.exports;
const designs = JSON.parse(fs.readFileSync(new URL('../out/designs.json', import.meta.url).pathname.replace(/^\/(\w:)/, '$1'), 'utf8'));

export function runBuild(input) {
  const bytes = input.length * 4;
  const p = x.alloc(bytes);
  new Float32Array(x.memory.buffer, p, input.length).set(input);
  const groups = x.build(p, input.length);
  x.dealloc(p, bytes);
  let tris = 0, verts = 0, calls = 0;
  const per = [];
  for (let g = 0; g < groups; g++) {
    const n = x.group_count(g, 3);
    if (!n) continue;
    calls++;
    tris += n / 3;
    verts += x.group_count(g, 0) / 3;
    per.push([g, n / 3]);
  }
  return { tris, verts, calls, per, props: x.props_len() / 8, doors: x.doors_len() / 8 };
}

console.log(['map', 'size', 'build_ms', 'static_tris', 'verts', 'static_draws', 'props', 'prop_kinds', 'doors', 'vertex_kb'].join('\t'));
for (const [name, design] of Object.entries(designs)) {
  // Worst case extras: a raised wall-walk and roofs over part of the map.
  const extra = name.endsWith('-max') ? synthetic(design) : {};
  const { input, props } = sceneInput(design, extra);
  const t1 = performance.now();
  const r = runBuild(input);
  const ms = performance.now() - t1;
  const kinds = new Set(props.map((a) => a.a)).size;
  console.log([name, `${design.cols}x${design.rows}`, ms.toFixed(1), r.tris, r.verts, r.calls, r.props, kinds, r.doors, Math.round((r.verts * 32 + r.tris * 3 * 4) / 1024)].join('\t'));
}
console.error(`wasm instantiate: ${loadMs.toFixed(1)} ms, size ${wasm.length} bytes`);

function synthetic(design) {
  const cell = 70;
  const raisedExtra = [];
  const roofsExtra = [];
  // 150 raised areas and 150 roofs, 2 x 2 squares each, spread over the map.
  for (let i = 0; i < 150; i++) {
    const x = ((i * 7) % (design.cols - 3)) * cell;
    const y = ((i * 11) % (design.rows - 3)) * cell;
    raisedExtra.push({ points: [[x, y], [x + 2 * cell, y], [x + 2 * cell, y + 2 * cell], [x, y + 2 * cell]], height: 10 });
    roofsExtra.push({ points: [[x, y], [x + 2 * cell, y], [x + 2 * cell, y + 2 * cell], [x, y + 2 * cell]], height: 12, material: 'shingle' });
  }
  return { raisedExtra, roofsExtra };
}
