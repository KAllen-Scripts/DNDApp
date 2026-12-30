// Turn a creator design (and the map it saves as) into the flat input the map3d WASM module reads.
// The rules (ground heights, how tall a wall is, where roofs are) come from the shared JS
// (packages/shared/src), so the WASM only builds geometry.
import { ASSETS, designToMap, designCell, wallPoints } from '../../../../../packages/shared/src/map-design.js';
import { groundAt, wallTopAt, WALL_HEIGHT_FT } from '../../../../../packages/shared/src/map-height.js';

export const STYLE_INDEX = { stone: 0, brick: 1, wood: 2, cave: 3, palisade: 4, hedge: 5, iron: 6, ruin: 7 };
export const ROOF_INDEX = { thatch: 0, shingle: 1, slate: 2, tile: 3, stone: 4 };

/**
 * A rough height in feet for each built-in asset, by its group and layer (the design has none yet:
 * "per-asset heights" is on the wish list). Good enough to count triangles and draw boxes.
 */
export function assetHeight(key) {
  const a = ASSETS[key];
  if (!a) return 3;
  if (a.layer === 0) return 0.1;
  if (a.layer === 2) return /tree|pine|willow|palm|birch|oak|blossom|jungle|giant_mushroom/.test(key) ? 25 : 12;
  if (/shelf|wardrobe|statue|pillar|organ|bell|cabinet|tent|wagon|stall|forge|windmill|tower|portcullis|cage/.test(key)) return 7;
  if (/table|bench|chest|crate|barrel|bed|desk|counter|altar|coffin|sarcophagus|tomb|well|fountain/.test(key)) return 3;
  return 2.5;
}

/** The scene input as numbers (see build() in map3d/src/lib.rs). */
export function sceneInput(design, { raisedExtra = [], roofsExtra = [], openDoors = false } = {}) {
  const cell = designCell(design);
  const m = designToMap(design, cell);
  const map = { image: { width: m.width, height: m.height }, grid: m.grid, scale: m.scale, raised: [...m.raised, ...raisedExtra], roofs: [...m.roofs, ...roofsExtra], wall_height: WALL_HEIGHT_FT };
  const pxPerFt = cell / 5;
  const out = [pxPerFt, m.width, m.height, -1];
  // Walls from the design itself (it knows windows, arches and styles; players would get these from a
  // player-safe scene the server makes, with secret doors as plain wall).
  const walls = [];
  const doors = [];
  for (const w of design.walls) {
    const pts = wallPoints(w);
    for (let i = 1; i < pts.length; i++) {
      const [x1, y1] = [pts[i - 1][0] * cell, pts[i - 1][1] * cell];
      const [x2, y2] = [pts[i][0] * cell, pts[i][1] * cell];
      const mid = { x: (x1 + x2) / 2, y: (y1 + y2) / 2 };
      const wall = { x1, y1, x2, y2, kind: w.type === 'low' ? 'low' : 'wall' };
      const { top } = wallTopAt(map, wall, mid);
      const bottom = Math.min(groundAt(map, mid.x + 1, mid.y + 1), groundAt(map, mid.x - 1, mid.y - 1));
      if (w.type === 'door' || w.type === 'secret') doors.push([x1, y1, x2, y2, openDoors && w.type === 'door' ? 1 : 0, 0, bottom, top]);
      else walls.push([x1, y1, x2, y2, { wall: 0, low: 1, window: 2, arch: 3 }[w.type] ?? 0, STYLE_INDEX[w.style] ?? 0, bottom, top]);
    }
  }
  out.push(walls.length, ...walls.flat());
  out.push(doors.length, ...doors.flat());
  out.push(map.raised.length);
  for (const a of map.raised) out.push(a.points.length, a.height, a.bridge ? 1 : 0, 0, ...a.points.flat());
  out.push(map.roofs.length);
  for (const r of map.roofs) out.push(r.points.length, r.height, ROOF_INDEX[r.material] ?? 0, ...r.points.flat());
  out.push(m.climbs.length);
  for (const c of m.climbs) out.push(ASSETS && c.kind === 'ladder' ? 1 : 0, c.x1, c.y1, groundAt(map, c.x1, c.y1), c.x2, c.y2, groundAt(map, c.x2, c.y2) + 10);
  const props = design.assets.filter((a) => (a.layer ?? ASSETS[a.a]?.layer ?? 1) > 0);
  out.push(props.length);
  const keys = Object.keys(ASSETS);
  for (const a of props) out.push(keys.indexOf(a.a), a.x * cell, a.y * cell, a.w * cell, a.h * cell, a.rot, groundAt(map, a.x * cell, a.y * cell), assetHeight(a.a));
  return { input: new Float32Array(out), map, m, cell, props };
}
